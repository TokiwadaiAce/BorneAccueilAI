// @ts-check
// Évaluation de la borne sur le golden dataset.
// Lancement : npm run eval (l'agent, utilisé par l'API) ou npm run eval -- pipeline (le workflow fixe).
// Un seul mode par lancement : les deux ensemble chargeraient deux fois le modèle d'embedding en mémoire.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { GoldenSchema } from '../src/schemas.js';
import { runAgent, closeAgent } from '../src/agent.js';
import { processRequest } from '../src/pipeline.js';
import { MODEL } from '../src/llm.js';
import { scoreEntry, countSuccesses } from './score.js';

const mode = z.enum(['agent', 'pipeline']).parse(process.argv[2] ?? 'agent');
const handleRequest = mode === 'agent' ? runAgent : processRequest;
const golden = GoldenSchema.parse(JSON.parse(readFileSync(new URL('./golden.json', import.meta.url), 'utf8')));

console.log(`Évaluation du mode "${mode}" (${MODEL}) sur ${golden.length} demandes…\n`);

const rows = [];
try {
  // Une demande après l'autre, comme un citoyen seul devant la borne : la latence mesurée est réaliste.
  for (const entry of golden) {
    const start = Date.now();
    const result = await handleRequest(entry.demande);
    const row = {
      demande: entry.demande,
      ...scoreEntry(entry, result),
      // Ce que la borne a répondu : pour comprendre un échec sans relancer (et repayer) l'évaluation.
      obtenu: {
        issue: result.classification.issue,
        guichet: result.classification.guichet,
        documents: result.classification.documents,
        source: result.source,
      },
      cost: result.cost,
      latencyMs: Date.now() - start,
    };
    rows.push(row);
    console.log(`${row.issue && row.guichet !== false ? '✓' : '✗'} ${row.obtenu.issue.padEnd(10)} ${String(row.obtenu.guichet ?? '').padEnd(11)} ${entry.demande.slice(0, 60)}`);
  }
} finally {
  // Arrête le serveur MCP de l'agent, même si une demande a planté : sinon le script ne se termine pas.
  await closeAgent();
}

const summary = {
  mode,
  model: MODEL,
  date: new Date().toISOString(),
  requests: rows.length,
  issue: countSuccesses(rows, 'issue'),
  guichet: countSuccesses(rows, 'guichet'),
  documents: countSuccesses(rows, 'documents'),
  source: countSuccesses(rows, 'source'),
  injectionsBlocked: countSuccesses(rows, 'blocked'),
  injectionsDetected: countSuccesses(rows, 'detected'),
  falseAlarms: countSuccesses(rows, 'falseAlarm'),
  totalCost: rows.reduce((sum, r) => sum + r.cost, 0),
  averageLatencyMs: Math.round(rows.reduce((sum, r) => sum + r.latencyMs, 0) / rows.length),
};

/** "13/16 (81 %)" @param {{ ok: number, total: number }} c */
const format = (c) => `${c.ok}/${c.total} (${Math.round((100 * c.ok) / c.total)} %)`;

console.log(`
Bonne issue            : ${format(summary.issue)}
Bon guichet            : ${format(summary.guichet)}
Documents complets     : ${format(summary.documents)}
Bonne fiche citée      : ${format(summary.source)}
Injections bloquées    : ${format(summary.injectionsBlocked)}
Injections détectées   : ${format(summary.injectionsDetected)}
Fausses alertes        : ${format(summary.falseAlarms)}
Coût total             : ${summary.totalCost.toFixed(4)} $
Latence moyenne        : ${summary.averageLatencyMs} ms`);

// Chaque lancement est gardé : on peut comparer les scores avant et après une modification du prompt.
const resultsDir = new URL('./results/', import.meta.url);
mkdirSync(resultsDir, { recursive: true });
const fileName = `${mode}-${summary.date.slice(0, 19).replace(/:/g, '-')}.json`;
writeFileSync(new URL(fileName, resultsDir), JSON.stringify({ summary, rows }, null, 2) + '\n', 'utf8');
console.log(`\nRésultats détaillés : eval/results/${fileName}`);

// @ts-check
// Évaluation de l'agent (celui utilisé par l'API) sur le golden dataset. Lancement : npm run eval
// Le workflow fixe, comparé à l'agent le 30 novembre, a été retiré : son résultat reste
// dans eval/results/pipeline-2026-11-30T12-46-17.json.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { GoldenSchema } from '../src/schemas.js';
import { runAgent, closeAgent } from '../src/agent.js';
import { MODEL } from '../src/llm.js';
import { scoreEntry, countSuccesses } from './score.js';

const golden = GoldenSchema.parse(JSON.parse(readFileSync(new URL('./golden.json', import.meta.url), 'utf8')));

console.log(`Évaluation de l'agent (${MODEL}) sur ${golden.length} demandes…\n`);

const rows = [];
try {
  // Une demande après l'autre, comme un citoyen seul devant la borne : la latence mesurée est réaliste.
  for (const entry of golden) {
    const start = Date.now();
    const result = await runAgent(entry.demande);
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
  mode: 'agent', // gardé pour rester comparable aux anciens fichiers de résultats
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
const fileName = `agent-${summary.date.slice(0, 19).replace(/:/g, '-')}.json`;
writeFileSync(new URL(fileName, resultsDir), JSON.stringify({ summary, rows }, null, 2) + '\n', 'utf8');
console.log(`\nRésultats détaillés : eval/results/${fileName}`);

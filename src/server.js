// @ts-check
// API de la borne. Lancement : npm start
// Ce fichier ne gère que le HTTP (validation, réponse, logs) ; le traitement est fait par l'agent (agent.js).
// pipeline.js (workflow fixe) n'est plus appelé ici : il ne sert que de point de comparaison pour l'évaluation.
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DemandeSchema } from './schemas.js';
import { runAgent } from './agent.js';
import { MODEL } from './llm.js';
import { logRequest } from './logger.js';

const PORT = Number(process.env.PORT ?? 3000);

const app = express();

// Limite de taille : une demande fait au plus 500 caractères, inutile d'accepter plus.
app.use(express.json({ limit: '10kb' }));
// Page de test de la borne (public/index.html), servie à l'adresse http://localhost:3000/
// (chemin calculé depuis ce fichier, comme dans data.js, pour ne pas dépendre du dossier de lancement)
app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

// Permet de vérifier que le serveur tourne (utile plus tard pour Docker).
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/demande', async (req, res) => {
  const parsed = DemandeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }

  const start = Date.now();
  try {
    const result = await runAgent(parsed.data.demande);
    const latencyMs = Date.now() - start;

    await logRequest({
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cost: result.cost,
      latencyMs,
      attempts: result.attempts,
      claudeCalls: result.claudeCalls,
      issue: result.classification.issue,
      guichet: result.classification.guichet,
      source: result.source,
      ticket: result.ticket,
      alerts: result.alerts,
      ...(result.failed ? { error: 'Réponse de Claude invalide' } : {}),
    });

    res.json({
      classification: result.classification,
      reponse: result.reponse,
      source: result.source,
      ticket: result.ticket,
      cost: result.cost,
      latencyMs,
    });
  } catch (error) {
    // Claude, Chroma ou le serveur MCP n'a pas répondu (panne, clé invalide…), même après les relances du SDK.
    await logRequest({
      model: MODEL,
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(503).json({ error: "La borne est indisponible, merci de vous adresser à l'accueil." });
  }
});

// Gestionnaire d'erreurs d'Express (4 paramètres obligatoires) : attrape par exemple
// un corps JSON mal formé, pour renvoyer un message clair au lieu d'une page d'erreur HTML.
app.use(
  /** @type {import('express').ErrorRequestHandler} */
  (error, req, res, next) => {
    const status = error.status ?? 500;
    res.status(status).json({ error: status === 400 ? 'Requête invalide' : 'Erreur interne' });
  }
);

app.listen(PORT, () => {
  console.log(`Borne disponible sur http://localhost:${PORT}`);
});

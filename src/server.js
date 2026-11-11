// @ts-check
// API de la borne. Lancement : npm start
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DemandeSchema } from './schemas.js';
import { maskPersonalData } from './pii.js';
import { buildSystemPrompt, wrapCitizenRequest } from './prompt.js';
import { loadServices } from './data.js';
import { classifyRequest, MODEL } from './llm.js';
import { logRequest } from './logger.js';

const PORT = Number(process.env.PORT ?? 3000);

// Construit une seule fois au démarrage : le prompt est identique pour toutes les demandes.
// Si services.json est invalide, le serveur refuse de démarrer (Zod lève une erreur).
const SYSTEM_PROMPT = buildSystemPrompt(loadServices());

// Réponse de repli quand Claude ne donne pas de classification valide :
// la règle de la borne est "en cas de doute, l'accueil humain".
/** @type {import('./schemas.js').Classification} */
const FALLBACK_CLASSIFICATION = {
  issue: 'accueil',
  guichet: null,
  motif: "La borne n'a pas pu classer la demande",
  documents: [],
  confiance: 0,
};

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

  // Ordre important : on masque AVANT d'envoyer quoi que ce soit à Claude.
  const masked = maskPersonalData(parsed.data.demande);
  const start = Date.now();

  try {
    const result = await classifyRequest(SYSTEM_PROMPT, wrapCitizenRequest(masked));
    const classification = result.classification ?? FALLBACK_CLASSIFICATION;

    await logRequest({
      model: result.model,
      inputTokens: result.usage.input_tokens,
      outputTokens: result.usage.output_tokens,
      cost: result.cost,
      latencyMs: result.latencyMs,
      attempts: result.attempts,
      issue: classification.issue,
      guichet: classification.guichet,
      ...(result.classification ? {} : { error: 'Réponse de Claude invalide' }),
    });

    res.json({ classification, cost: result.cost, latencyMs: result.latencyMs });
  } catch (error) {
    // L'API Claude n'a pas répondu (panne, clé invalide...), même après les relances du SDK.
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

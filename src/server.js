// @ts-check
// API de la borne. Lancement : npm start
// Ce fichier ne gère que le HTTP (validation, réponse, logs) ; le traitement est fait par l'agent (agent.js).
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DemandeSchema, SpeakSchema, TicketRequestSchema } from './schemas.js';
import { synthesize } from './speech.js';
import { AgentError, runAgent, requestTicket } from './agent.js';
import { loadServices } from './data.js';
import { MODEL } from './llm.js';
import { logRequest } from './logger.js';
import { accessGuard, isUsableKey } from './access.js';

const PORT = Number(process.env.PORT ?? 3000);

// Clé d'accès portée par le QR code (voir access.js). Vide ou absente : borne sans protection,
// pour le développement local. La ligne "ACCESS_KEY=" de .env.example donne une chaîne vide.
const ACCESS_KEY = process.env.ACCESS_KEY ?? '';
// Vérifiée dès le démarrage, comme le modèle dans llm.js : avec une clé mal formée, le cookie
// serait illisible et personne n'entrerait. Mieux vaut le découvrir ici que devant le jury.
if (ACCESS_KEY && !isUsableKey(ACCESS_KEY)) {
  throw new Error('ACCESS_KEY invalide : au moins 16 caractères, seulement lettres, chiffres, "-" et "_"');
}

const app = express();

// Permet de vérifier que le serveur tourne (utile plus tard pour Docker).
// Déclarée AVANT le contrôle d'accès : elle reste ouverte, car elle ne révèle rien et ne coûte rien.
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Contrôle d'accès : tout ce qui est déclaré SOUS cette ligne exige la clé ou le cookie.
// Il passe donc avant express.static, sinon la page de la borne resterait publique.
app.use(accessGuard(ACCESS_KEY));

// Limite de taille : une demande fait au plus 500 caractères, inutile d'accepter plus.
app.use(express.json({ limit: '10kb' }));
// Page de test de la borne (public/index.html), servie à l'adresse http://localhost:3000/
// (chemin calculé depuis ce fichier, comme dans data.js, pour ne pas dépendre du dossier de lancement)
app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

// Nom, lieu et horaires des guichets, pour que l'écran affiche "Population, Espace Citoyens, guichet 1"
// et pas seulement l'identifiant "population". Informations publiques, lues dans services.json :
// une seule source, pas de copie dans la page.
const SERVICES = loadServices();
app.get('/services', (req, res) => {
  res.json(SERVICES);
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
      claudeCalls: result.claudeCalls,
      issue: result.classification.issue,
      guichet: result.classification.guichet,
      // La confiance annoncée par Claude ne décide de rien : on la mesure d'abord, pour voir
      // si elle distingue vraiment les bonnes réponses des mauvaises avant de fixer un seuil.
      confiance: result.classification.confiance,
      source: result.source,
      alerts: result.alerts,
      ...(result.failed ? { error: 'Réponse de Claude invalide' } : {}),
    });

    res.json({
      classification: result.classification,
      reponse: result.reponse,
      source: result.source,
      // Attente du guichet (démarche seulement), pour que le citoyen la connaisse AVANT de prendre son ticket.
      // null si Claude n'a pas consulté la file : l'écran n'affiche alors rien.
      attenteEstimeeMinutes: result.waitMinutes,
      // Seulement les TYPES masqués (ex : ["REGISTRE_NATIONAL"]) : l'écran prévient le citoyen
      // de ne pas donner ce genre d'information. Les données elles-mêmes ne quittent jamais pii.js.
      donneesMasquees: result.maskedTypes,
      cost: result.cost,
      latencyMs,
    });
  } catch (error) {
    // Claude ou le serveur MCP n'a pas répondu (panne, clé invalide, délai dépassé…), même après les relances du SDK.
    // Chroma arrêté ne passe pas par ici : l'outil search_faq renvoie une erreur à Claude, qui oriente vers l'accueil.
    await logRequest({
      model: MODEL,
      // Suivi des coûts : une panne en cours de route a déjà consommé des tokens. AgentError
      // les apporte (tokens, coût, tours) ; une autre erreur (serveur MCP injoignable) n'a rien coûté.
      ...(error instanceof AgentError ? error.measures : {}),
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(503).json({ error: "La borne est indisponible, merci de vous adresser à l'accueil." });
  }
});

// Deuxième étape d'une démarche : le citoyen a vu la liste des documents et confirme les avoir.
// Le ticket est délivré par le code (outil assign_counter du serveur MCP), sans appel à Claude.
// Limite connue : rien ne relie ce ticket à une demande précédente ; le guichet est seulement
// validé par Zod. Acceptable pour une borne physique, à revoir pour une API ouverte sur Internet.
app.post('/ticket', async (req, res) => {
  const parsed = TicketRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Requête invalide' });
    return;
  }

  const start = Date.now();
  try {
    const ticket = await requestTicket(parsed.data.guichet, parsed.data.motif);
    // RGPD : le motif (une phrase sur la demande) n'est pas enregistré, seulement le guichet et le numéro.
    await logRequest({ event: 'ticket', guichet: ticket.guichet, ticket: ticket.ticket, latencyMs: Date.now() - start });
    res.json({ ticket: ticket.ticket, guichet: ticket.guichet, attenteEstimeeMinutes: ticket.attenteEstimeeMinutes });
  } catch (error) {
    await logRequest({
      event: 'ticket',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(503).json({ error: "Impossible de délivrer le ticket, merci de vous adresser à l'accueil." });
  }
});

// Lecture à voix haute : l'écran envoie le texte affiché, reçoit un fichier audio (voir speech.js).
// En cas d'échec (503), l'écran se rabat sur la voix du navigateur.
app.post('/speak', async (req, res) => {
  const parsed = SpeakSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }

  try {
    const audio = await synthesize(parsed.data.texte);
    res.type('audio/wav').send(audio);
  } catch (error) {
    console.error('Synthèse vocale impossible :', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'Synthèse vocale indisponible' });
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
  if (ACCESS_KEY) {
    // La clé elle-même n'est jamais affichée : les sorties du terminal peuvent être partagées ou filmées.
    console.log('Accès protégé : ouvrir la borne avec ?cle=<ACCESS_KEY> (adresse du QR code).');
  } else {
    console.warn('ATTENTION : ACCESS_KEY absente, la borne tourne SANS protection. Ne pas l\'exposer sur Internet.');
  }
});

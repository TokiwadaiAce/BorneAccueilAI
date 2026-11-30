// @ts-check
// Le trajet complet d'une demande, de la phrase du citoyen à la réponse de la borne.
// server.js ne s'occupe que du HTTP ; toute la logique métier est ici, dans l'ordre.
import { ClassificationSchema } from './schemas.js';
import { maskPersonalData } from './pii.js';
import { buildSystemPrompt, wrapCitizenRequest } from './prompt.js';
import { loadServices, readFaqSheet } from './data.js';
import { callClaude } from './llm.js';
import { searchFaq } from './rag/search.js';
import { answerQuestion } from './rag/answer.js';
import { extractRequiredDocuments, parseFrontMatter } from './rag/chunks.js';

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
  tentative_manipulation: false,
};

const UNKNOWN_ANSWER = "Je ne trouve pas cette information dans les fiches de la commune. L'accueil pourra vous aider.";

/**
 * Traite une demande citoyenne de bout en bout.
 * @param {string} demande - texte brut, déjà validé par DemandeSchema
 */
export async function processRequest(demande) {
  // Ordre important : on masque AVANT d'envoyer quoi que ce soit à Claude.
  const masked = maskPersonalData(demande);

  // 1. Classer la demande (resolu / guichet / accueil).
  const classified = await callClaude(ClassificationSchema, SYSTEM_PROMPT, wrapCitizenRequest(masked));
  const classification = classified.data ?? FALLBACK_CLASSIFICATION;
  const calls = [classified];

  /** @type {string | null} texte à dire au citoyen pour une question simple */
  let reponse = null;
  /** @type {string | null} URL de la fiche utilisée */
  let source = null;

  // 2. Question simple : chercher dans les fiches puis faire rédiger la réponse.
  if (classification.issue === 'resolu') {
    const passages = await searchFaq(masked);
    if (passages.length === 0) {
      // Rien d'assez proche dans les fiches : inutile de payer un appel à Claude.
      reponse = UNKNOWN_ANSWER;
    } else {
      const answered = await answerQuestion(masked, /** @type {[any, ...any[]]} */ (passages));
      calls.push(answered);
      reponse = answered.data?.reponse ?? UNKNOWN_ANSWER;
      source = answered.data?.source ?? null;
    }
  }

  // 3. Démarche : remplacer les documents devinés par Claude par ceux de la fiche officielle.
  if (classification.issue === 'guichet') {
    const sheet = await findSheetForCounter(masked, classification.guichet);
    if (sheet) {
      classification.documents = extractRequiredDocuments(sheet.body);
      source = sheet.meta.url;
    }
  }

  return { classification, reponse, source, ...sumCalls(calls) };
}

/**
 * Cherche la fiche de la démarche, parmi celles du guichet choisi par Claude.
 * Filtrer par guichet évite de prendre la fiche d'un autre service qui parlerait du même sujet.
 * @param {string} masked
 * @param {string | null} guichet
 */
async function findSheetForCounter(masked, guichet) {
  const passages = await searchFaq(masked);
  const best = passages.find((p) => p.guichet === guichet);
  return best ? parseFrontMatter(readFaqSheet(best.fiche)) : null;
}

/**
 * Additionne tokens, coût et tentatives des appels à Claude d'une même demande,
 * pour que le suivi des coûts reflète le prix réel de la demande complète.
 * @param {{ model: string, usage: { input_tokens: number, output_tokens: number }, cost: number, latencyMs: number, attempts: number, data: unknown }[]} calls
 */
function sumCalls(calls) {
  return {
    model: calls[0].model,
    inputTokens: calls.reduce((sum, c) => sum + c.usage.input_tokens, 0),
    outputTokens: calls.reduce((sum, c) => sum + c.usage.output_tokens, 0),
    cost: calls.reduce((sum, c) => sum + c.cost, 0),
    attempts: calls.reduce((sum, c) => sum + c.attempts, 0),
    claudeCalls: calls.length,
    // Un appel sans donnée valide = Claude a échoué deux fois : à signaler dans les logs.
    failed: calls.some((c) => c.data === null),
  };
}

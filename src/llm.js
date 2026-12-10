// @ts-check
// Ce qui est commun à tous les appels à Claude : le modèle (vérifié au démarrage), le client
// de l'API, et la validation de chaque réponse par Zod. Les appels eux-mêmes sont faits par l'agent.
import Anthropic from '@anthropic-ai/sdk';
import { hasPrice } from './cost.js';

export const MODEL = process.env.MODEL ?? 'claude-haiku-5-5';

// Vérifié dès le démarrage : avec un nom inconnu (faute de frappe dans .env), chaque demande
// paierait Claude puis planterait au calcul du coût. Mieux vaut que le serveur refuse de démarrer.
if (!hasPrice(MODEL)) {
  throw new Error(`Modèle "${MODEL}" inconnu : corriger MODEL dans .env, ou ajouter son prix dans src/cost.js`);
}

// La clé ANTHROPIC_API_KEY est lue dans l'environnement. Le SDK relance déjà
// lui-même les erreurs réseau et les surcharges (2 fois) : on n'a pas à le refaire.
// Le temps maximum d'une demande est fixé par l'agent (AGENT_TIMEOUT_MS dans agent.js).
export const anthropic = new Anthropic();

/**
 * Extrait le JSON de la réponse et le valide avec Zod, y compris les règles .refine()
 * que le JSON Schema envoyé à Claude ne peut pas exprimer.
 * Renvoie null si la réponse est inutilisable : l'agent renvoie alors vers l'accueil humain.
 * @template {import('zod').ZodType} S
 * @param {S} schema
 * @param {Anthropic.Message} response
 * @returns {import('zod').infer<S> | null}
 */
export function parseResponse(schema, response) {
  // Réponse coupée (max_tokens) ou refusée : le JSON est incomplet ou absent.
  if (response.stop_reason !== 'end_turn') {
    return null;
  }
  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    // JSON.parse a échoué : texte qui n'est pas du JSON.
    return null;
  }
}

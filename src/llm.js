// @ts-check
// Point de passage unique de TOUS les appels à Claude (classification, réponse aux questions…) :
// chaque réponse est validée par Zod, et chaque appel compte ses tokens et son coût.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { calculateCost, hasPrice } from './cost.js';

export const MODEL = process.env.MODEL ?? 'claude-haiku-5-5';

// Vérifié dès le démarrage : avec un nom inconnu (faute de frappe dans .env), chaque demande
// paierait Claude puis planterait au calcul du coût. Mieux vaut que le serveur refuse de démarrer.
if (!hasPrice(MODEL)) {
  throw new Error(`Modèle "${MODEL}" inconnu : corriger MODEL dans .env, ou ajouter son prix dans src/cost.js`);
}

// Une seule nouvelle tentative : si Claude se trompe deux fois de suite,
// insister coûte de l'argent pour rien, mieux vaut renvoyer vers l'accueil humain.
const MAX_ATTEMPTS = 2;

// La clé ANTHROPIC_API_KEY est lue dans l'environnement. Le SDK relance déjà
// lui-même les erreurs réseau et les surcharges (2 fois) : on n'a pas à le refaire.
// Exporté : l'agent (agent.js) fait ses propres appels, en plusieurs tours, avec le même client.
export const anthropic = new Anthropic();

/**
 * Appelle Claude en lui imposant le format d'un schéma Zod, puis valide sa réponse avec ce schéma.
 * @template {import('zod').ZodType} S
 * @param {S} schema - format attendu (converti en JSON Schema et imposé à Claude par l'API)
 * @param {string} systemPrompt
 * @param {string} userMessage - déjà masqué (pii.js) et placé entre balises
 */
export async function callClaude(schema, systemPrompt, userMessage) {
  const start = Date.now();
  // Les tokens de toutes les tentatives sont additionnés : une tentative ratée est facturée aussi.
  const usage = { input_tokens: 0, output_tokens: 0 };

  /** @type {import('zod').infer<S> | null} */
  let data = null;
  let attempts = 0;

  while (!data && attempts < MAX_ATTEMPTS) {
    attempts++;
    const response = await anthropic.messages.create({
      model: MODEL,
      // Large marge : la réflexion de Claude compte dans les tokens de sortie,
      // et une réponse coupée serait un JSON invalide.
      max_tokens: 2048,
      // Nos tâches sont simples (classer, reformuler une fiche) : effort bas = plus rapide et moins cher.
      output_config: { effort: 'low', format: zodOutputFormat(schema) },
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    usage.input_tokens += response.usage.input_tokens;
    usage.output_tokens += response.usage.output_tokens;
    data = parseResponse(schema, response);
  }

  // Pas d'exception si les deux tentatives échouent : on renvoie quand même les tokens
  // consommés, pour que le coût de l'échec apparaisse dans les logs.
  return {
    data, // null si Claude n'a pas donné de réponse valide
    model: MODEL,
    usage,
    cost: calculateCost(MODEL, usage),
    latencyMs: Date.now() - start,
    attempts,
  };
}

/**
 * Extrait le JSON de la réponse et le valide avec Zod, y compris les règles .refine()
 * que le JSON Schema envoyé à Claude ne peut pas exprimer.
 * Renvoie null si la réponse est inutilisable, pour déclencher une nouvelle tentative.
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

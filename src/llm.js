// @ts-check
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { ClassificationSchema } from './schemas.js';
import { calculateCost } from './cost.js';

export const MODEL = process.env.MODEL ?? 'claude-haiku-5-5';

// Une seule nouvelle tentative : si Claude se trompe deux fois de suite,
// insister coûte de l'argent pour rien, mieux vaut renvoyer vers l'accueil humain.
const MAX_ATTEMPTS = 2;

// La clé ANTHROPIC_API_KEY est lue dans l'environnement. Le SDK relance déjà
// lui-même les erreurs réseau et les surcharges (2 fois) : on n'a pas à le refaire.
const client = new Anthropic();

// Le schéma Zod converti en JSON Schema : l'API oblige Claude à respecter ce format.
const OUTPUT_FORMAT = zodOutputFormat(ClassificationSchema);

/**
 * Demande à Claude de classer une demande citoyenne, puis valide sa réponse avec Zod.
 * Le message doit être déjà masqué (pii.js) et déjà placé entre balises.
 * @param {string} systemPrompt
 * @param {string} userMessage
 */
export async function classifyRequest(systemPrompt, userMessage) {
  const start = Date.now();
  // Les tokens de toutes les tentatives sont additionnés : une tentative ratée est facturée aussi.
  const usage = { input_tokens: 0, output_tokens: 0 };

  /** @type {import('./schemas.js').Classification | null} */
  let classification = null;
  let attempts = 0;

  while (!classification && attempts < MAX_ATTEMPTS) {
    attempts++;
    const response = await client.messages.create({
      model: MODEL,
      // Large marge : la réflexion de Claude compte dans les tokens de sortie,
      // et une réponse coupée serait un JSON invalide.
      max_tokens: 2048,
      // Classer une demande est une tâche simple : effort bas = plus rapide et moins cher.
      output_config: { effort: 'low', format: OUTPUT_FORMAT },
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    usage.input_tokens += response.usage.input_tokens;
    usage.output_tokens += response.usage.output_tokens;

    classification = parseClassification(response);
  }

  // Pas d'exception si les deux tentatives échouent : on renvoie quand même les tokens
  // consommés, pour que le coût de l'échec apparaisse dans les logs.
  return {
    classification, // null si Claude n'a pas donné de réponse valide
    model: MODEL,
    usage,
    cost: calculateCost(MODEL, usage),
    latencyMs: Date.now() - start,
    attempts,
  };
}

/**
 * Extrait le JSON de la réponse et le valide avec Zod, y compris la règle .refine()
 * que le JSON Schema envoyé à Claude ne peut pas exprimer.
 * Renvoie null si la réponse est inutilisable, pour déclencher une nouvelle tentative.
 * @param {Anthropic.Message} response
 */
function parseClassification(response) {
  // Réponse coupée (max_tokens) ou refusée : le JSON est incomplet ou absent.
  if (response.stop_reason !== 'end_turn') {
    return null;
  }
  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
  try {
    const result = ClassificationSchema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    // JSON.parse a échoué : texte qui n'est pas du JSON.
    return null;
  }
}

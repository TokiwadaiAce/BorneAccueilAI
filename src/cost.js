// @ts-check

// Prix en dollars par million de tokens, tarifs publics d'Anthropic (novembre 2026).
// À revérifier sur la page tarifs avant la démo : un prix faux fausse tout le suivi des coûts.
// Haiku : tarif des prompts de moins de 100 000 tokens (nos demandes sont bien plus courtes).
const PRICE_PER_MILLION = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
};

/**
 * Vrai si on connaît le prix de ce modèle (et donc si on peut suivre son coût).
 * @param {string} model
 */
export function hasPrice(model) {
  return model in PRICE_PER_MILLION;
}

/**
 * Calcule le coût en dollars d'un appel à Claude à partir des tokens consommés.
 * Lève une erreur pour un modèle inconnu : mieux vaut planter que journaliser un coût de 0 $.
 * @param {string} model
 * @param {{ input_tokens: number, output_tokens: number }} usage
 * @returns {number}
 */
export function calculateCost(model, usage) {
  const price = PRICE_PER_MILLION[/** @type {keyof typeof PRICE_PER_MILLION} */ (model)];
  if (!price) {
    throw new Error(`Prix inconnu pour le modèle "${model}" : l'ajouter dans src/cost.js`);
  }
  return (usage.input_tokens * price.input + usage.output_tokens * price.output) / 1_000_000;
}

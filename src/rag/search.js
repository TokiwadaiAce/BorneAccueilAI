// @ts-check
import { getFaqCollection } from './chroma.js';

// Au-delà de cette distance, un passage est jugé sans rapport avec la question.
// Valeur mesurée (presentation/comparaison-embeddings.md) : à 0,70, toutes les vraies questions
// testées passent. C'est un filet permissif : l'agent écarte déjà le hors sujet sans chercher,
// et son prompt lui interdit d'inventer : sans réponse dans les fiches, il renvoie à l'accueil.
export const MAX_DISTANCE = 0.7;

/**
 * @typedef {object} Passage
 * @property {string} id - ex : "passeport#tarif"
 * @property {string} fiche - nom du fichier de la fiche, sans ".md" (ex : "passeport")
 * @property {string} text - texte du passage (titre de la fiche + section)
 * @property {string} titre - titre de la fiche, pour la citation
 * @property {string} url - URL de la fiche, pour la citation
 * @property {string} guichet
 * @property {string} section
 * @property {number} distance - 0 = sens identique ; plus c'est grand, moins c'est pertinent
 */

/**
 * Cherche dans les fiches les passages dont le sens est le plus proche de la question.
 * Les passages trop éloignés (distance > MAX_DISTANCE) sont écartés :
 * un tableau vide veut dire "la réponse n'est pas dans les fiches".
 * @param {string} question - texte déjà masqué par pii.js
 * @param {number} [count] - nombre maximum de passages renvoyés
 * @returns {Promise<Passage[]>} du plus proche au moins proche
 */
export async function searchFaq(question, count = 3) {
  const collection = await getFaqCollection();
  const result = await collection.query({ queryTexts: [question], nResults: count });

  // Chroma accepte plusieurs questions à la fois et renvoie donc des tableaux de tableaux :
  // on n'en envoie qu'une, d'où les [0].
  const passages = result.ids[0].map((id, i) => {
    const metadata = /** @type {Record<string, string>} */ (result.metadatas[0][i]);
    return {
      id,
      fiche: metadata.fiche,
      text: result.documents[0][i] ?? '',
      titre: metadata.titre,
      url: metadata.url,
      guichet: metadata.guichet,
      section: metadata.section,
      distance: result.distances[0][i] ?? Infinity,
    };
  });
  return passages.filter((p) => p.distance <= MAX_DISTANCE);
}

// @ts-check
// Transforme un texte en vecteur (embedding), en local et sans appel payant.
// Remplace la fonction fournie par Chroma, qui rechargeait le modèle à chaque question
// (~1,1 s perdue par demande) : ici le modèle est chargé une seule fois (~5 ms ensuite).
import { pipeline } from '@huggingface/transformers';

// Modèle multilingue : retrouve la bonne fiche en 1er pour 17 questions sur 20,
// contre 13 pour le modèle anglais par défaut (voir presentation/comparaison-embeddings.md).
// Téléchargé une fois au premier usage, puis gardé en cache sur le disque.
const MODEL_NAME = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';

// On garde la PROMESSE du chargement, pas le modèle lui-même : si deux demandes
// arrivent pendant le chargement, elles attendent le même chargement au lieu d'en lancer deux.
/** @type {ReturnType<typeof pipeline> | null} */
let extractorPromise = null;

function getExtractor() {
  extractorPromise ??= pipeline('feature-extraction', MODEL_NAME, { dtype: 'fp32' });
  return extractorPromise;
}

/**
 * Fonction d'embedding au format attendu par Chroma : un objet avec une méthode generate().
 * Chroma l'appelle pour les passages (indexation) et pour les questions (recherche).
 */
export const embeddingFunction = {
  name: 'multilingual-minilm',

  /**
   * @param {string[]} texts
   * @returns {Promise<number[][]>}
   */
  async generate(texts) {
    const extractor = await getExtractor();
    // "mean" : un seul vecteur par texte (moyenne des mots) ;
    // "normalize" : vecteurs de longueur 1, pour que seule la direction (le sens) compte.
    const output = await extractor(texts, { pooling: 'mean', normalize: true });
    return /** @type {number[][]} */ (output.tolist());
  },
};

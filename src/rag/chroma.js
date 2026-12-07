// @ts-check
// Connexion à Chroma, partagée par l'indexation (ingest.js) et la recherche (search.js) :
// les deux DOIVENT utiliser la même collection et le même modèle d'embedding,
// sinon les vecteurs des questions et ceux des fiches ne seraient pas comparables.
import { ChromaClient, ChromaNotFoundError } from 'chromadb';
import { embeddingFunction } from './embedding.js';

export const COLLECTION_NAME = 'faq';

/** Crée le client à partir de CHROMA_URL (ex : http://localhost:8000). */
export function createChromaClient() {
  const url = new URL(process.env.CHROMA_URL ?? 'http://localhost:8000');
  return new ChromaClient({
    host: url.hostname,
    port: Number(url.port || 8000),
    ssl: url.protocol === 'https:',
  });
}

/**
 * Crée la collection des fiches. Réservé à l'indexation (ingest.js).
 * @param {ChromaClient} client
 */
export function createFaqCollection(client) {
  return client.createCollection({
    name: COLLECTION_NAME,
    embeddingFunction,
    // Distance "cosinus" : compare la direction des vecteurs, c'est-à-dire le sens des textes.
    // Le seuil de search.js a été mesuré avec cette distance : ne pas la changer sans remesurer.
    configuration: { hnsw: { space: 'cosine' } },
  });
}

/**
 * Renvoie la collection des fiches, qui doit déjà exister.
 * On ne la crée pas ici : si l'indexation n'a jamais été lancée, une collection vide créée
 * en silence enverrait toutes les demandes à l'accueil sans aucune erreur visible.
 * @param {ChromaClient} [client]
 */
export async function getFaqCollection(client = createChromaClient()) {
  try {
    return await client.getCollection({ name: COLLECTION_NAME, embeddingFunction });
  } catch (error) {
    if (error instanceof ChromaNotFoundError) {
      throw new Error("Index des fiches introuvable dans Chroma : lancez d'abord npm run ingest", { cause: error });
    }
    throw error; // autre problème (Chroma arrêté…) : on garde le message d'origine
  }
}

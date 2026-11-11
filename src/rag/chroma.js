// @ts-check
// Connexion à Chroma, partagée par l'indexation (ingest.js) et la recherche (search.js) :
// les deux DOIVENT utiliser la même collection et le même modèle d'embedding,
// sinon les vecteurs des questions et ceux des fiches ne seraient pas comparables.
import { ChromaClient } from 'chromadb';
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
 * Renvoie la collection des fiches (la crée si elle n'existe pas encore).
 * @param {ChromaClient} [client]
 */
export function getFaqCollection(client = createChromaClient()) {
  return client.getOrCreateCollection({
    name: COLLECTION_NAME,
    embeddingFunction,
    // Distance "cosinus" : compare la direction des vecteurs, c'est-à-dire le sens des textes.
    // Le seuil de search.js a été mesuré avec cette distance : ne pas la changer sans remesurer.
    configuration: { hnsw: { space: 'cosine' } },
  });
}

// @ts-check
// Indexation des fiches démarches dans Chroma. Lancement : npm run ingest
// À relancer après chaque modification d'une fiche dans data/faq/.
import { readdirSync, readFileSync } from 'node:fs';
import { ChromaNotFoundError } from 'chromadb';
import { buildChunks } from './chunks.js';
import { COLLECTION_NAME, createChromaClient, createFaqCollection } from './chroma.js';
import { embeddingFunction } from './embedding.js';

const FAQ_DIR = new URL('../../data/faq/', import.meta.url);

/** Lit toutes les fiches et les découpe en passages. */
function readAllChunks() {
  return readdirSync(FAQ_DIR)
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => buildChunks(file.replace('.md', ''), readFileSync(new URL(file, FAQ_DIR), 'utf8')));
}

// Tout ce qui peut échouer sans Chroma est fait AVANT de toucher à l'index : lecture et validation
// des fiches, puis calcul des embeddings (c'est là que le modèle est chargé). Si une de ces étapes
// échoue, le script s'arrête sans avoir effacé l'index existant.
const chunks = readAllChunks();
console.log(`Calcul des embeddings de ${chunks.length} passages (en local)…`);
const embeddings = await embeddingFunction.generate(chunks.map((c) => c.document));

const client = createChromaClient();
// On repart d'une collection vide plutôt que de mettre à jour l'existante :
// une fiche supprimée ou une section renommée ne laisse ainsi aucun passage fantôme.
try {
  await client.deleteCollection({ name: COLLECTION_NAME });
} catch (error) {
  // La collection n'existait pas encore (premier lancement) : rien à supprimer.
  // Toute autre erreur (Chroma arrêté…) doit s'afficher telle quelle, pas être avalée ici.
  if (!(error instanceof ChromaNotFoundError)) throw error;
}
const collection = await createFaqCollection(client);

// Les embeddings sont déjà calculés : Chroma n'a plus qu'à les enregistrer.
await collection.add({
  ids: chunks.map((c) => c.id),
  embeddings,
  documents: chunks.map((c) => c.document),
  metadatas: chunks.map((c) => c.metadata),
});
console.log(`Terminé : ${await collection.count()} passages dans la collection "${COLLECTION_NAME}".`);

// @ts-check
// Indexation des fiches démarches dans Chroma. Lancement : npm run ingest
// À relancer après chaque modification d'une fiche dans data/faq/.
import { readdirSync, readFileSync } from 'node:fs';
import { buildChunks } from './chunks.js';
import { COLLECTION_NAME, createChromaClient, createFaqCollection } from './chroma.js';

const FAQ_DIR = new URL('../../data/faq/', import.meta.url);

/** Lit toutes les fiches et les découpe en passages. */
function readAllChunks() {
  return readdirSync(FAQ_DIR)
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => buildChunks(file.replace('.md', ''), readFileSync(new URL(file, FAQ_DIR), 'utf8')));
}

// Lecture et validation AVANT de toucher à Chroma : si une fiche est invalide,
// le script s'arrête sans avoir effacé l'index existant.
const chunks = readAllChunks();

const client = createChromaClient();
// On repart d'une collection vide plutôt que de mettre à jour l'existante :
// une fiche supprimée ou une section renommée ne laisse ainsi aucun passage fantôme.
try {
  await client.deleteCollection({ name: COLLECTION_NAME });
} catch {
  // La collection n'existait pas encore (premier lancement) : rien à supprimer.
}
const collection = await createFaqCollection(client);

console.log(`Indexation de ${chunks.length} passages (calcul des embeddings en local)…`);
await collection.add({
  ids: chunks.map((c) => c.id),
  documents: chunks.map((c) => c.document),
  metadatas: chunks.map((c) => c.metadata),
});
console.log(`Terminé : ${await collection.count()} passages dans la collection "${COLLECTION_NAME}".`);

// @ts-check
import { readFileSync } from 'node:fs';
import { ServicesSchema } from './schemas.js';

// Chemin calculé depuis ce fichier, pour que le chargement marche
// quel que soit le dossier d'où on lance node.
const SERVICES_PATH = new URL('../data/services.json', import.meta.url);

/**
 * Lit et valide data/services.json.
 * Lecture synchrone : le fichier est lu une seule fois au démarrage, l'attente ne gêne personne.
 * @returns {import('./schemas.js').Services}
 */
export function loadServices() {
  const content = readFileSync(SERVICES_PATH, 'utf8');
  return ServicesSchema.parse(JSON.parse(content));
}

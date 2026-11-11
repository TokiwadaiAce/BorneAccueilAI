// @ts-check
import { readFileSync } from 'node:fs';
import { ServicesSchema } from './schemas.js';

// Chemin calculé depuis ce fichier, pour que le chargement marche
// quel que soit le dossier d'où on lance node.
const SERVICES_PATH = new URL('../data/services.json', import.meta.url);
const FAQ_DIR = new URL('../data/faq/', import.meta.url);

// Un nom de fiche ne contient que des minuscules, des chiffres et des tirets.
// Sans cette vérification, un nom comme "../../.env" permettrait de lire n'importe quel fichier.
const SHEET_NAME_PATTERN = /^[a-z0-9-]+$/;

/**
 * Lit et valide data/services.json.
 * Lecture synchrone : le fichier est lu une seule fois au démarrage, l'attente ne gêne personne.
 * @returns {import('./schemas.js').Services}
 */
export function loadServices() {
  const content = readFileSync(SERVICES_PATH, 'utf8');
  return ServicesSchema.parse(JSON.parse(content));
}

/**
 * Lit le contenu brut d'une fiche démarche (data/faq/<nom>.md).
 * Lecture synchrone : une fiche fait quelques centaines d'octets, la lecture est instantanée.
 * @param {string} name - nom de la fiche sans ".md", ex : "passeport"
 * @returns {string}
 */
export function readFaqSheet(name) {
  if (!SHEET_NAME_PATTERN.test(name)) {
    throw new Error(`Nom de fiche invalide : "${name}"`);
  }
  return readFileSync(new URL(`${name}.md`, FAQ_DIR), 'utf8');
}

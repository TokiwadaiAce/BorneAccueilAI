// @ts-check
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Une ligne JSON par demande (format "JSON Lines") : facile à relire ligne par ligne
// pour additionner les coûts. Le dossier logs/ est ignoré par git (*.log).
const DEFAULT_LOG_FILE = fileURLToPath(new URL('../logs/requests.log', import.meta.url));

/**
 * @typedef {object} RequestLog
 * @property {'ticket'} [event] - "ticket" pour POST /ticket ; absent pour une demande (POST /demande)
 * @property {string} [model] - absent pour un ticket (aucun appel à Claude)
 * @property {number} latencyMs
 * @property {number} [inputTokens] - absents si la demande a échoué avant tout appel à Claude (serveur MCP injoignable)
 * @property {number} [outputTokens]
 * @property {number} [cost] - en dollars
 * @property {number} [claudeCalls] - nombre d'appels à Claude pour cette demande (un par tour de la boucle de l'agent)
 * @property {string | null} [source] - URL de la fiche utilisée, le cas échéant
 * @property {string} [ticket] - numéro de ticket délivré par assign_counter (ligne "ticket")
 * @property {string[]} [alerts] - codes d'alerte de sécurité (alerts.js), jamais le texte de la demande
 * @property {string} [issue] - absent si la demande a échoué
 * @property {string | null} [guichet]
 * @property {number} [confiance] - de 0 à 1, annoncée par Claude ; 0 si le code a remplacé sa réponse par le renvoi à l'accueil
 * @property {string} [error] - message d'erreur si la demande a échoué
 */

/**
 * Ajoute une ligne au fichier de logs, horodatée.
 * RGPD : on n'enregistre JAMAIS le texte de la demande du citoyen,
 * seulement des mesures (coût, latence) et la décision prise.
 * Ne lève jamais d'erreur : un log raté (dossier non accessible, disque plein…) ne doit pas
 * empêcher de répondre au citoyen, alors que sa réponse est prête et que Claude a déjà été payé.
 * @param {RequestLog} entry
 * @param {string} [logFile] - modifiable pour les tests
 */
export async function logRequest(entry, logFile = DEFAULT_LOG_FILE) {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), ...entry });
  try {
    // recursive: true ne fait rien si le dossier existe déjà.
    await mkdir(dirname(logFile), { recursive: true });
    await appendFile(logFile, line + '\n', 'utf8');
  } catch (error) {
    // La ligne part dans la console du serveur : la mesure n'est pas perdue, juste ailleurs.
    console.error('Écriture du log impossible :', error instanceof Error ? error.message : error, line);
  }
}

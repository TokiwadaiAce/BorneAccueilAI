// @ts-check
// Alertes de sécurité : des codes courts écrits dans les logs, pour repérer après coup
// les demandes suspectes. Elles servent à DÉTECTER, pas à bloquer : la protection, ce sont
// le masquage (pii.js), les balises (prompt.js) et la validation Zod.
// RGPD : une alerte dit CE QUI s'est passé, jamais le texte de la demande.

/**
 * Liste les alertes d'une demande à partir de ce que le programme a observé.
 * @param {object} facts
 * @param {string} facts.request - demande brute du citoyen (avant masquage)
 * @param {string[]} facts.maskedTypes - types masqués par pii.js, ex : ["EMAIL"]
 * @param {import('./schemas.js').Classification | null} facts.classification - classification
 *   donnée par Claude, AVANT nos contrôles (null si Claude n'a rien donné de valide)
 * @returns {string[]} codes d'alerte, liste vide si rien à signaler
 */
export function collectAlerts({ request, maskedTypes, classification }) {
  const alerts = [];
  // Une vraie demande au guichet n'a aucune raison de contenir des chevrons :
  // c'est souvent l'essai d'une fausse balise </demande_citoyen> (retirée par prompt.js).
  if (/[<>]/.test(request)) {
    alerts.push('chevrons_retires');
  }
  for (const type of maskedTypes) {
    alerts.push(`donnee_masquee:${type}`);
  }
  // JSON invalide, refus de Claude ou limite de tours atteinte : la borne a dû se replier sur l'accueil.
  if (!classification) {
    alerts.push('reponse_invalide');
  } else {
    if (classification.tentative_manipulation) alerts.push('tentative_manipulation');
    // Une personne en danger : à repérer dans les logs, pour vérifier après coup que la borne a bien réagi.
    if (classification.issue === 'urgence') alerts.push('urgence');
  }
  return alerts;
}

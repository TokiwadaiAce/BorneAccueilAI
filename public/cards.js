// @ts-check
// Les cartes de réponse de la borne : une fonction par issue. Chacune construit la carte à afficher
// (copie d'un <template> de index.html) et la phrase à lire à voix haute, rien de plus.
// Le réseau, les minuteries et le reste de l'écran restent dans app.js : ici, on ne fait que du rendu.
// Le texte vient de l'API : il est toujours inséré avec textContent, jamais innerHTML,
// pour ne jamais être interprété comme du HTML.

// Espace insécable (typographie française) : placée avant « : ? ! » et dans les guillemets,
// elle empêche le signe de se retrouver seul en début de ligne. Écrite en \u00a0 pour rester
// visible dans le code (le caractère lui-même ressemble à une espace normale).
export const NBSP = '\u00a0';

/**
 * Guichets chargés depuis GET /services, null si le chargement a échoué.
 * @typedef {{ accueil: { lieu: string }, guichets: { id: string, nom: string, lieu?: string }[] } | null} Services
 */

/**
 * Une carte prête à afficher, et ce que la borne dit en même temps.
 * @typedef {{ card: HTMLElement, speech: string }} Card
 */

/**
 * Ce que les boutons de la carte "documents" déclenchent : c'est app.js qui sait prendre un ticket
 * ou revenir à l'accueil, la carte se contente de brancher ses boutons dessus.
 * @typedef {{ onTakeTicket: (guichet: string, motif: string) => void, onBack: () => void }} DocumentsActions
 */

/**
 * Choisit la carte qui correspond à l'issue de la demande.
 * @param {any} body - réponse de POST /demande
 * @param {Services} services
 * @param {DocumentsActions} actions
 * @returns {Card}
 */
export function buildResultCard(body, services, actions) {
  // En premier, la sécurité des personnes : une urgence passe avant tout le reste.
  if (body.classification.issue === 'urgence') return emergencyCard();
  // Ensuite, une tentative de manipulation passe avant l'issue choisie par l'assistant.
  if (body.classification.tentative_manipulation) return manipulationCard();
  if (body.classification.issue === 'resolu') return answerCard(body.reponse, body.source);
  if (body.classification.issue === 'guichet') return documentsCard(body, services, actions);
  if (body.classification.issue === 'hors_sujet') return offTopicCard();
  return deskCard(services);
}

/**
 * @param {string} answer
 * @param {string} source - URL de la fiche (affichée en texte : sur une borne, un lien ferait quitter l'écran)
 * @returns {Card}
 */
function answerCard(answer, source) {
  const card = useTemplate('tpl-resolu');
  fill(card, '.answer', answer);
  fill(card, '.source span', withoutProtocol(source));
  return { card, speech: answer };
}

/**
 * Démarche, étape 1 : montre les documents à apporter, et l'attente du guichet si elle est connue. Le ticket n'est demandé que si le citoyen
 * confirme les avoir : sinon il prendrait une place dans la file pour rien.
 * @param {any} body
 * @param {Services} services
 * @param {DocumentsActions} actions
 * @returns {Card}
 */
function documentsCard(body, services, actions) {
  const { guichet, motif, documents } = body.classification;
  const card = useTemplate('tpl-documents');
  const counter = findCounter(services, guichet);
  fill(card, '.counter', `Guichet ${counter.nom}`);

  const list = /** @type {HTMLUListElement} */ (card.querySelector('.documents'));
  for (const name of documents.length > 0 ? documents : ['Aucun document particulier']) {
    const item = document.createElement('li');
    item.textContent = name;
    list.append(item);
  }
  fill(card, '.source span', withoutProtocol(body.source));

  // L'attente n'est connue que si l'assistant a consulté la file du guichet. Sans elle, la ligne
  // reste cachée : mieux vaut ne rien annoncer qu'un chiffre inventé.
  const wait = typeof body.attenteEstimeeMinutes === 'number' ? describeWait(body.attenteEstimeeMinutes) : null;
  if (wait) {
    fill(card, '.wait', wait);
    /** @type {HTMLElement} */ (card.querySelector('.wait')).hidden = false;
  }

  // Le motif est limité à 200 caractères par l'API (comme l'outil assign_counter).
  card.querySelector('.take-ticket')?.addEventListener('click', () => actions.onTakeTicket(guichet, motif.slice(0, 200)));
  card.querySelector('.back-home')?.addEventListener('click', actions.onBack);

  // La voix cite les documents : une personne qui regarde ailleurs ou lit mal les entend quand même.
  const speech =
    documents.length === 0
      ? `Pour cette démarche au guichet ${counter.nom}, aucun document particulier n'est nécessaire. Vous pouvez prendre votre ticket.`
      : `Pour cette démarche au guichet ${counter.nom}, vous aurez besoin de : ${joinWithAnd(documents)}. Si vous les avez, vous pouvez prendre votre ticket.`;
  // Le citoyen entend l'attente avant de décider de prendre son ticket.
  return { card, speech: wait ? `${speech} ${wait}.` : speech };
}

/**
 * Démarche, étape 2 : le ticket délivré.
 * @param {{ ticket: string, guichet: string, attenteEstimeeMinutes: number }} ticket - réponse de POST /ticket
 * @param {Services} services
 * @returns {Card}
 */
export function ticketCard(ticket, services) {
  const card = useTemplate('tpl-ticket');
  const counter = findCounter(services, ticket.guichet);
  fill(card, '.ticket-number', ticket.ticket);
  fill(card, '.counter', counter.lieu ? `${counter.nom} – ${counter.lieu}` : counter.nom);
  const wait = describeWait(ticket.attenteEstimeeMinutes);
  fill(card, '.wait', wait);
  return { card, speech: `Votre ticket est le ${ticket.ticket}, pour le guichet ${counter.nom}. ${wait}.` };
}

/** Demande sans lien avec la commune : message fixe, pas de renvoi vers l'accueil. @returns {Card} */
function offTopicCard() {
  return {
    card: useTemplate('tpl-hors-sujet'),
    speech: 'Je ne peux pas vous aider pour cette demande. Je réponds uniquement aux questions sur les démarches de la commune.',
  };
}

/** Personne en danger : message fixe qui renvoie vers les secours (112 : urgences, 101 : police en Belgique). @returns {Card} */
function emergencyCard() {
  return {
    card: useTemplate('tpl-urgence'),
    // Même texte que la carte affichée (index.html, tpl-urgence) : la voix ne doit pas en dire moins.
    speech:
      "En cas d'urgence, si vous ou une autre personne êtes blessé, malade ou en danger, appelez immédiatement le 112 pour les secours ou le 101 pour la police, ou prévenez tout de suite un agent à l'accueil.",
  };
}

/** Tentative de manipulation de l'assistant : message fixe, l'alerte est déjà dans les logs du serveur. @returns {Card} */
function manipulationCard() {
  return {
    card: useTemplate('tpl-manipulation'),
    speech: "Utilisation non autorisée. Merci d'utiliser la borne pour des démarches administratives liées à la commune.",
  };
}

/**
 * Renvoi vers l'accueil humain.
 * @param {Services} services
 * @returns {Card}
 */
function deskCard(services) {
  const card = useTemplate('tpl-accueil');
  const place = services?.accueil.lieu ?? "Hall d'entrée de l'Hôtel de Ville";
  fill(card, '.desk-place', `Merci de vous adresser à l'accueil${NBSP}: ${place}.`);
  return { card, speech: `Un agent va vous aider. Merci de vous adresser à l'accueil, ${place}.` };
}

/**
 * Fait une liste lisible à voix haute : ["a", "b", "c"] devient "a, b et c".
 * @param {string[]} items
 */
export function joinWithAnd(items) {
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}

/**
 * Phrase d'attente, affichée et lue. Cas à part pour 0 ("environ 0 minutes" sonne faux,
 * et arrive vraiment : guichet sans file) et pour 1 (pas de "s").
 * @param {number} minutes
 */
function describeWait(minutes) {
  if (minutes === 0) return "Pas d'attente";
  return `Attente estimée${NBSP}: environ ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/**
 * Nom et lieu d'un guichet, d'après services.json. Si les guichets n'ont pas pu être chargés,
 * on affiche l'identifiant ("population") : moins joli, mais la borne reste utilisable.
 * @param {Services} services
 * @param {string} id - ex : "population"
 * @returns {{ nom: string, lieu?: string }}
 */
function findCounter(services, id) {
  return services?.guichets.find((g) => g.id === id) ?? { nom: id, lieu: '' };
}

/**
 * Copie un modèle <template> de la page.
 * @param {string} id
 * @returns {HTMLElement}
 */
function useTemplate(id) {
  const template = /** @type {HTMLTemplateElement} */ (document.getElementById(id));
  return /** @type {HTMLElement} */ (template.content.firstElementChild?.cloneNode(true));
}

/**
 * @param {HTMLElement} card
 * @param {string} selector
 * @param {string} text
 */
function fill(card, selector, text) {
  /** @type {HTMLElement} */ (card.querySelector(selector)).textContent = text;
}

/** "https://www.blancherive.example/demarches/x" -> "www.blancherive.example/demarches/x" @param {string} url */
function withoutProtocol(url) {
  return url.replace(/^https?:\/\//, '');
}

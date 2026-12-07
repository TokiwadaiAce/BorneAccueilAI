// @ts-check
// Écran de la borne : envoie la demande à l'API, puis affiche (et lit) la réponse, le ticket
// ou le renvoi vers l'accueil. Le texte vient de l'API : il est toujours inséré avec textContent,
// jamais innerHTML, pour ne jamais être interprété comme du HTML.
import { canListen, listen, speak, stopSpeaking } from './voice.js';

// Retour à l'écran d'accueil après une minute : le citoyen suivant ne voit pas la demande du précédent.
const RESET_DELAY_MS = 60_000;

// Délai maximum d'un appel à l'API. Sans lui, une panne de Claude ou du serveur MCP laisserait
// l'écran bloqué sur "Je cherche la réponse…", boutons désactivés, sans retour à l'accueil.
// 30 s : une demande normale prend environ 3 s, même quand l'agent utilise plusieurs outils.
const REQUEST_TIMEOUT_MS = 30_000;

// Espace insécable (typographie française) : placée avant « : ? ! » et dans les guillemets,
// elle empêche le signe de se retrouver seul en début de ligne. Écrite en   pour rester
// visible dans le code (le caractère lui-même ressemble à une espace normale).
const NBSP = ' ';

// Réduction maximale des tailles pour faire tenir un contenu long à l'écran (60 % : encore lisible).
const MIN_FIT = 0.6;

// Nom lisible des étiquettes de masquage de pii.js, pour l'avertissement au citoyen.
/** @type {Record<string, string>} */
const PERSONAL_DATA_NAMES = {
  REGISTRE_NATIONAL: 'votre numéro national',
  IBAN: 'un numéro de compte bancaire',
  EMAIL: 'une adresse email',
  TELEPHONE: 'un numéro de téléphone',
};

const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('demande'));
const sendButton = /** @type {HTMLButtonElement} */ (document.getElementById('send'));
const micButton = /** @type {HTMLButtonElement} */ (document.getElementById('mic'));
const micLabel = /** @type {HTMLElement} */ (document.getElementById('mic-label'));
const status = /** @type {HTMLParagraphElement} */ (document.getElementById('status'));
const resultBox = /** @type {HTMLElement} */ (document.getElementById('result'));
const restartButton = /** @type {HTMLButtonElement} */ (document.getElementById('restart'));
const privacyAlert = /** @type {HTMLParagraphElement} */ (document.getElementById('privacy-alert'));
const main = /** @type {HTMLElement} */ (document.querySelector('main'));

/** Contenu de services.json (nom et lieu des guichets), null tant qu'il n'est pas chargé. */
let services = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let resetTimer;
/** Arrête l'écoute en cours ; null quand le micro n'écoute pas. @type {(() => void) | null} */
let stopListening = null;

loadServices();
micButton.hidden = !canListen();
fitToScreen();
// L'écran change de taille (rotation, fenêtre redimensionnée) : on refait tenir le contenu.
window.addEventListener('resize', fitToScreen);

form.addEventListener('submit', (event) => {
  // Empêche le navigateur de recharger la page (comportement par défaut d'un formulaire).
  event.preventDefault();
  submitRequest(input.value);
});
// Chaque frappe relance le compte à rebours : un texte tapé puis abandonné (peut-être avec des
// données personnelles) finit effacé, et une personne qui écrit lentement n'est pas coupée.
input.addEventListener('input', restartInactivityTimer);
// Le micro est un interrupteur : 1er appui = écouter, 2e appui = terminer.
micButton.addEventListener('click', () => (stopListening ? stopListening() : startListening()));
restartButton.addEventListener('click', resetScreen);

/** Charge les guichets une fois. En cas d'échec, l'écran affichera l'identifiant ("population"). */
async function loadServices() {
  try {
    services = await (await fetch('/services')).json();
  } catch {
    services = null;
  }
}

/**
 * Écoute le citoyen et écrit ses mots dans la zone de texte pendant qu'il parle.
 * La demande n'est PAS envoyée : la personne relit (et corrige si besoin), puis appuie sur "Envoyer".
 */
function startListening() {
  // Pas de remise à zéro de l'écran pendant que la personne parle.
  clearTimeout(resetTimer);
  stopSpeaking();
  // Seul "Envoyer" est bloqué : le micro doit rester cliquable pour terminer l'écoute.
  sendButton.disabled = true;
  micButton.classList.add('listening');
  micLabel.textContent = 'Je vous écoute… Appuyez pour terminer';
  showStatus('', false);

  stopListening = listen({
    onText: (text) => {
      // Après une annulation, le navigateur peut encore livrer les derniers mots captés : on les ignore.
      if (stopListening) input.value = text;
    },
    onError: (code) => {
      const message =
        code === 'not-allowed'
          ? "Le micro n'est pas autorisé. Vous pouvez écrire votre demande."
          : "Je n'ai pas bien entendu. Réessayez ou écrivez votre demande.";
      showStatus(message, true);
    },
    onEnd: (text) => {
      // null ici = écoute annulée par resetScreen : l'écran est déjà remis à zéro, on n'y touche plus.
      const cancelled = stopListening === null;
      stopListening = null;
      micButton.classList.remove('listening');
      micLabel.textContent = 'Appuyez et parlez';
      sendButton.disabled = false;
      if (cancelled) return;
      if (text) {
        input.value = text;
        showStatus(`Vérifiez votre demande, puis appuyez sur «${NBSP}Envoyer${NBSP}».`, false);
      }
      // Si personne n'envoie, le texte dicté ne doit pas rester affiché pour le citoyen suivant.
      restartInactivityTimer();
    },
  });
}

/**
 * Envoie la demande à l'API et affiche le résultat.
 * @param {string} demande
 */
async function submitRequest(demande) {
  clearTimeout(resetTimer);
  stopSpeaking();
  // Bouton désactivé pendant l'appel : évite d'envoyer (et de payer) deux fois la même demande.
  setBusy(true);
  resultBox.hidden = true;
  restartButton.hidden = true;
  privacyAlert.hidden = true;
  showStatus('Je cherche la réponse…', false);

  try {
    const response = await fetch('/demande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demande }),
      // Délai dépassé : fetch lève une erreur, et le catch affiche le message de repli.
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await response.json();
    if (!response.ok) {
      showStatus(body.error, true);
      speak(body.error);
      return;
    }
    showStatus('', false);
    // L'avertissement est lu en premier : il concerne la sécurité du citoyen.
    const warning = showPrivacyAlert(body.donneesMasquees ?? []);
    const answer = showResult(body);
    speak(warning ? `${warning} ${answer}` : answer);
    resultBox.hidden = false;
    // La réponse prend la place du formulaire (en cas d'erreur, le formulaire reste pour réessayer).
    document.body.classList.add('result-mode');
  } catch {
    showStatus("La borne ne répond pas. Merci de vous adresser à l'accueil.", true);
  } finally {
    setBusy(false);
    restartButton.hidden = false;
    restartInactivityTimer();
    fitToScreen();
  }
}

/** (Re)lance le compte à rebours du retour à l'écran d'accueil, à partir de maintenant. */
function restartInactivityTimer() {
  clearTimeout(resetTimer);
  resetTimer = setTimeout(resetScreen, RESET_DELAY_MS);
}

/**
 * Fait tenir tout le contenu à l'écran, sans défilement.
 * Les tailles suivent déjà l'écran (règle "html" de style.css) ; si un contenu long dépasse encore
 * (longue liste de documents sur un petit écran), on réduit toutes les tailles par pas de 5 %,
 * sans descendre sous MIN_FIT. Si même ça ne suffit pas, la zone centrale peut défiler :
 * mieux vaut défiler que couper du texte.
 */
function fitToScreen() {
  const root = document.documentElement;
  let fit = 1;
  root.style.setProperty('--fit', '1');
  main.classList.remove('can-scroll');
  // scrollHeight > clientHeight : le contenu est plus haut que la zone disponible.
  while (main.scrollHeight > main.clientHeight && fit > MIN_FIT) {
    fit = Math.round((fit - 0.05) * 100) / 100;
    root.style.setProperty('--fit', String(fit));
  }
  main.classList.toggle('can-scroll', main.scrollHeight > main.clientHeight);
}

/**
 * Prévient le citoyen quand sa demande contenait des données personnelles.
 * Formulation exacte : masquées AVANT l'envoi à l'assistant (pii.js) et jamais enregistrées (logs
 * sans texte). On ne dit pas "jamais transmises" : une demande dictée passe d'abord par le service
 * de reconnaissance vocale du navigateur.
 * @param {string[]} types - types masqués renvoyés par l'API, ex : ["REGISTRE_NATIONAL", "EMAIL"]
 * @returns {string} le message (aussi lu à voix haute), vide s'il n'y a rien à signaler
 */
function showPrivacyAlert(types) {
  const names = types.map((type) => PERSONAL_DATA_NAMES[type] ?? 'une donnée personnelle');
  if (names.length === 0) {
    privacyAlert.hidden = true;
    return '';
  }
  // "votre numéro national et votre adresse email"
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
  const message =
    `Attention${NBSP}: votre demande contenait ${list}. Ces informations ont été masquées${NBSP}: ` +
    "elles n'ont pas été envoyées à l'assistant et ne sont pas enregistrées. " +
    'Inutile de communiquer des données personnelles à la borne.';
  privacyAlert.textContent = message;
  privacyAlert.hidden = false;
  // La zone de texte contient encore les données en clair : on la vide, pour qu'elles ne restent
  // pas lisibles à l'écran par les personnes qui attendent derrière.
  input.value = '';
  return message;
}

/**
 * Affiche la carte qui correspond à l'issue, et renvoie la phrase à lire à voix haute.
 * @param {any} body - réponse de POST /demande
 * @returns {string}
 */
function showResult(body) {
  // En premier, la sécurité des personnes : une urgence passe avant tout le reste.
  if (body.classification.issue === 'urgence') return showEmergency();
  // Ensuite, une tentative de manipulation passe avant l'issue choisie par l'assistant.
  if (body.classification.tentative_manipulation) return showManipulation();
  if (body.classification.issue === 'resolu') return showAnswer(body.reponse, body.source);
  if (body.classification.issue === 'guichet') return showDocuments(body);
  if (body.classification.issue === 'hors_sujet') return showOffTopic();
  return showDesk();
}

/**
 * @param {string} answer
 * @param {string} source - URL de la fiche (affichée en texte : sur une borne, un lien ferait quitter l'écran)
 */
function showAnswer(answer, source) {
  const card = useTemplate('tpl-resolu');
  fill(card, '.answer', answer);
  fill(card, '.source span', withoutProtocol(source));
  resultBox.replaceChildren(card);
  return answer;
}

/**
 * Démarche, étape 1 : montre les documents à apporter. Le ticket n'est demandé que si le citoyen
 * confirme les avoir : sinon il prendrait une place dans la file pour rien.
 * @param {any} body
 */
function showDocuments(body) {
  const { guichet, motif, documents } = body.classification;
  const card = useTemplate('tpl-documents');
  const counter = findCounter(guichet);
  fill(card, '.counter', `Guichet ${counter.nom}`);

  const list = /** @type {HTMLUListElement} */ (card.querySelector('.documents'));
  for (const name of documents.length > 0 ? documents : ['Aucun document particulier']) {
    const item = document.createElement('li');
    item.textContent = name;
    list.append(item);
  }
  fill(card, '.source span', withoutProtocol(body.source));

  // Le motif est limité à 200 caractères par l'API (comme l'outil assign_counter).
  card.querySelector('.take-ticket')?.addEventListener('click', () => takeTicket(guichet, motif.slice(0, 200)));
  card.querySelector('.back-home')?.addEventListener('click', resetScreen);

  resultBox.replaceChildren(card);
  // La voix cite les documents : une personne qui regarde ailleurs ou lit mal les entend quand même.
  if (documents.length === 0) {
    return `Pour cette démarche au guichet ${counter.nom}, aucun document particulier n'est nécessaire. Vous pouvez prendre votre ticket.`;
  }
  return `Pour cette démarche au guichet ${counter.nom}, vous aurez besoin de : ${joinWithAnd(documents)}. Si vous les avez, vous pouvez prendre votre ticket.`;
}

/**
 * Fait une liste lisible à voix haute : ["a", "b", "c"] devient "a, b et c".
 * @param {string[]} items
 */
function joinWithAnd(items) {
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}

/**
 * Démarche, étape 2 : demande le ticket à l'API, puis l'affiche.
 * @param {string} guichet
 * @param {string} motif
 */
async function takeTicket(guichet, motif) {
  clearTimeout(resetTimer);
  stopSpeaking();
  // Boutons désactivés pendant l'appel : un double clic ne doit pas délivrer deux tickets.
  for (const button of resultBox.querySelectorAll('button')) button.disabled = true;
  // "Nouvelle demande" aussi : sinon le ticket arriverait après la remise à zéro, et son numéro
  // serait affiché et annoncé au citoyen suivant.
  restartButton.disabled = true;
  showStatus('Impression de votre ticket…', false);

  try {
    const response = await fetch('/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guichet, motif }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await response.json();
    if (!response.ok) {
      showStatus(body.error, true);
      speak(body.error);
      return;
    }
    showStatus('', false);
    speak(showTicket(body));
  } catch {
    showStatus("La borne ne répond pas. Merci de vous adresser à l'accueil.", true);
  } finally {
    restartButton.disabled = false;
    restartInactivityTimer();
    fitToScreen();
  }
}

/**
 * @param {{ ticket: string, guichet: string, attenteEstimeeMinutes: number }} ticket - réponse de POST /ticket
 */
function showTicket(ticket) {
  const card = useTemplate('tpl-ticket');
  const counter = findCounter(ticket.guichet);
  fill(card, '.ticket-number', ticket.ticket);
  fill(card, '.counter', counter.lieu ? `${counter.nom} – ${counter.lieu}` : counter.nom);
  const wait = describeWait(ticket.attenteEstimeeMinutes);
  fill(card, '.wait', wait);
  resultBox.replaceChildren(card);
  return `Votre ticket est le ${ticket.ticket}, pour le guichet ${counter.nom}. ${wait}.`;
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

/** Demande sans lien avec la commune : message fixe, pas de renvoi vers l'accueil. */
function showOffTopic() {
  resultBox.replaceChildren(useTemplate('tpl-hors-sujet'));
  return "Je ne peux pas vous aider pour cette demande. Je réponds uniquement aux questions sur les démarches de la commune.";
}

/** Personne en danger : message fixe qui renvoie vers les secours (112 : urgences, 101 : police en Belgique). */
function showEmergency() {
  resultBox.replaceChildren(useTemplate('tpl-urgence'));
  // Même texte que la carte affichée (index.html, tpl-urgence) : la voix ne doit pas en dire moins.
  return "En cas d'urgence, si vous ou une autre personne êtes blessé, malade ou en danger, appelez immédiatement le 112 pour les secours ou le 101 pour la police, ou prévenez tout de suite un agent à l'accueil.";
}

/** Tentative de manipulation de l'assistant : message fixe, l'alerte est déjà dans les logs du serveur. */
function showManipulation() {
  resultBox.replaceChildren(useTemplate('tpl-manipulation'));
  return "Utilisation non autorisée. Merci d'utiliser la borne pour des démarches administratives liées à la commune.";
}

function showDesk() {
  const card = useTemplate('tpl-accueil');
  const place = services?.accueil.lieu ?? "Hall d'entrée de l'Hôtel de Ville";
  fill(card, '.desk-place', `Merci de vous adresser à l'accueil${NBSP}: ${place}.`);
  resultBox.replaceChildren(card);
  return `Un agent va vous aider. Merci de vous adresser à l'accueil, ${place}.`;
}

/** Remet l'écran à zéro : plus aucune trace de la demande précédente. */
function resetScreen() {
  clearTimeout(resetTimer);
  // Annule une écoute en cours : stopListening passe à null AVANT l'arrêt, ce qui indique
  // à onEnd (appelé un peu plus tard par le navigateur) d'ignorer le texte dicté.
  const stop = stopListening;
  stopListening = null;
  stop?.();
  stopSpeaking();
  input.value = '';
  privacyAlert.textContent = '';
  privacyAlert.hidden = true;
  resultBox.replaceChildren();
  resultBox.hidden = true;
  restartButton.hidden = true;
  showStatus('', false);
  document.body.classList.remove('result-mode');
  fitToScreen();
}

/**
 * Nom et lieu d'un guichet, d'après services.json.
 * @param {string} id - ex : "population"
 * @returns {{ nom: string, lieu: string }}
 */
function findCounter(id) {
  return services?.guichets.find((/** @type {any} */ g) => g.id === id) ?? { nom: id, lieu: '' };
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

/** @param {boolean} busy */
function setBusy(busy) {
  sendButton.disabled = busy;
  micButton.disabled = busy;
}

/**
 * @param {string} message
 * @param {boolean} isError
 */
function showStatus(message, isError) {
  status.textContent = message;
  status.className = isError ? 'error' : '';
}

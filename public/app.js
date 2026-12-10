// @ts-check
// Écran de la borne : ce que la borne FAIT. Envoie la demande et la prise de ticket à l'API,
// gère le micro et le retour automatique à l'accueil, puis affiche et lit la carte de réponse.
// Ce que la borne AFFICHE et DIT (une fonction par type de réponse) est dans cards.js.
import { canListen, listen, speak, stopSpeaking } from './voice.js';
import { NBSP, buildResultCard, joinWithAnd, ticketCard } from './cards.js';

// Retour à l'écran d'accueil après une minute : le citoyen suivant ne voit pas la demande du précédent.
const RESET_DELAY_MS = 60_000;

// Délai maximum d'un appel à l'API. Sans lui, une panne de Claude ou du serveur MCP laisserait
// l'écran bloqué sur "Je cherche la réponse…", boutons désactivés, sans retour à l'accueil.
// 30 s : une demande normale prend environ 3 s, même quand l'agent utilise plusieurs outils.
const REQUEST_TIMEOUT_MS = 30_000;

// Réduction maximale des tailles pour faire tenir un contenu long à l'écran (60 % : encore lisible).
const MIN_FIT = 0.6;

// Nom lisible des étiquettes de masquage de pii.js, pour l'avertissement au citoyen.
/** @type {Record<string, string>} */
const PERSONAL_DATA_NAMES = {
  REGISTRE_NATIONAL: 'votre numéro national',
  CARTE_IDENTITE: "un numéro de carte d'identité",
  IBAN: 'un numéro de compte bancaire',
  EMAIL: 'une adresse email',
  TELEPHONE: 'un numéro de téléphone',
};

// Message affiché selon le code d'erreur du micro (codes de la Web Speech API).
// Pour ces pannes, répéter ne sert à rien : dire "je n'ai pas bien entendu" ferait
// réessayer le citoyen en boucle. On l'oriente tout de suite vers le clavier.
/** @type {Record<string, string>} */
const MIC_ERROR_MESSAGES = {
  'not-allowed': "Le micro n'est pas autorisé. Vous pouvez écrire votre demande.",
  'service-not-allowed': "Le micro n'est pas autorisé. Vous pouvez écrire votre demande.",
  'audio-capture': "Aucun micro n'a été trouvé. Vous pouvez écrire votre demande.",
  network: 'La reconnaissance vocale est indisponible. Vous pouvez écrire votre demande.',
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

/** Guichets (nom et lieu), null tant qu'ils ne sont pas chargés. @type {import('./cards.js').Services} */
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
      // Code inconnu ou "no-speech" (silence) : on invite simplement à réessayer.
      const message = MIC_ERROR_MESSAGES[code] ?? "Je n'ai pas bien entendu. Réessayez ou écrivez votre demande.";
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
    const answer = showCard(buildResultCard(body, services, { onTakeTicket: takeTicket, onBack: resetScreen }));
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

/**
 * Démarche, étape 2 (bouton de la carte "documents") : demande le ticket à l'API, puis l'affiche.
 * @param {string} guichet
 * @param {string} motif
 */
async function takeTicket(guichet, motif) {
  clearTimeout(resetTimer);
  stopSpeaking();
  // Boutons désactivés pendant l'appel : un double clic ne doit pas délivrer deux tickets.
  setCardButtonsDisabled(true);
  // "Nouvelle demande" aussi : sinon le ticket arriverait après la remise à zéro, et son numéro
  // serait affiché et annoncé au citoyen suivant.
  restartButton.disabled = true;
  // "Impression" : le texte d'une vraie borne. Ici le ticket est seulement affiché et lu,
  // l'imprimante est hors périmètre du projet (limite écrite dans le README).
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
    speak(showCard(ticketCard(body, services)));
  } catch {
    showStatus("La borne ne répond pas. Merci de vous adresser à l'accueil.", true);
  } finally {
    // Après un échec, la carte des documents est toujours là : le citoyen doit pouvoir réessayer
    // ou revenir à l'accueil. Après un succès, elle a été remplacée par le ticket, qui n'a pas de bouton.
    setCardButtonsDisabled(false);
    restartButton.disabled = false;
    restartInactivityTimer();
    fitToScreen();
  }
}

/**
 * Active ou désactive les boutons de la carte affichée ("J'ai les documents", "Retour à l'accueil").
 * @param {boolean} disabled
 */
function setCardButtonsDisabled(disabled) {
  for (const button of resultBox.querySelectorAll('button')) button.disabled = disabled;
}

/**
 * Met la carte à l'écran, et renvoie la phrase à lire à voix haute.
 * @param {import('./cards.js').Card} result
 */
function showCard({ card, speech }) {
  resultBox.replaceChildren(card);
  return speech;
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
  if (types.length === 0) {
    privacyAlert.hidden = true;
    return '';
  }
  // "votre numéro national et une adresse email"
  const list = joinWithAnd(types.map((type) => PERSONAL_DATA_NAMES[type] ?? 'une donnée personnelle'));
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

/** (Re)lance le compte à rebours du retour à l'écran d'accueil, à partir de maintenant. */
function restartInactivityTimer() {
  clearTimeout(resetTimer);
  resetTimer = setTimeout(resetScreen, RESET_DELAY_MS);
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

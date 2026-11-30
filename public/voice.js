// @ts-check
// Voix de la borne (Web Speech API, intégrée au navigateur) : reconnaissance (le citoyen parle)
// et synthèse (la borne lit sa réponse). Fichier séparé : la voix est optionnelle dans la grille,
// on peut la retirer sans toucher au reste.
// RGPD : dans Chrome et Edge, la reconnaissance envoie l'audio aux serveurs du navigateur pour le
// transcrire. Le masquage des données personnelles n'a lieu qu'après, sur le texte (côté API).

// Chrome et Edge n'exposent encore que le nom préfixé "webkit". Firefox ne la propose pas :
// le bouton micro reste alors caché et la saisie au clavier suffit.
const anyWindow = /** @type {any} */ (window);
const Recognition = anyWindow.SpeechRecognition ?? anyWindow.webkitSpeechRecognition;

// Français de Belgique : bons nombres ("septante") et prononciation locale.
const LANG = 'fr-BE';

// Chrome charge la liste des voix en différé : la demander dès maintenant lance ce chargement,
// pour que la voix française soit prête quand la borne lira sa première réponse.
if ('speechSynthesis' in window) speechSynthesis.getVoices();

/** Vrai si le navigateur sait transformer la voix en texte. */
export function canListen() {
  return Boolean(Recognition);
}

// Silence toléré avant d'arrêter l'écoute : un humain hésite, cherche ses mots, reprend son souffle.
const SILENCE_MS = 4000;

/**
 * Écoute le citoyen jusqu'à ce qu'il se taise SILENCE_MS, ou qu'il appuie de nouveau sur le micro.
 * @param {object} handlers
 * @param {(text: string) => void} handlers.onText - texte reconnu jusqu'ici (affiché pendant qu'il parle)
 * @param {(text: string) => void} handlers.onEnd - texte final, vide si rien n'a été compris
 * @param {(code: string) => void} handlers.onError - code d'erreur du navigateur (ex : "no-speech")
 * @returns {() => void} fonction qui arrête l'écoute (le texte déjà reconnu est gardé)
 */
export function listen({ onText, onEnd, onError }) {
  const recognition = new Recognition();
  recognition.lang = LANG;
  // Résultats provisoires : le citoyen voit ses mots s'afficher, il sait que la borne l'entend.
  recognition.interimResults = true;
  // Mode continu : sans lui, le navigateur coupe au premier blanc, même très court.
  // C'est donc nous qui décidons quand arrêter, avec le délai de silence ci-dessous.
  recognition.continuous = true;

  let text = '';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let silenceTimer;

  recognition.onresult = (/** @type {any} */ event) => {
    text = Array.from(event.results, (/** @type {any} */ result) => result[0].transcript).join('');
    onText(text);
    // Chaque nouveau mot relance le compte à rebours. Il ne démarre qu'au premier mot :
    // avant, on laisse la personne prendre son temps (le navigateur signale lui-même un très long silence).
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => recognition.stop(), SILENCE_MS);
  };
  recognition.onerror = (/** @type {any} */ event) => onError(event.error);
  // Appelé dans tous les cas (silence, 2e appui, erreur) : c'est ici qu'on rend la main à l'écran.
  recognition.onend = () => {
    clearTimeout(silenceTimer);
    onEnd(text.trim());
  };
  recognition.start();
  return () => recognition.stop();
}

/**
 * Lit un texte à voix haute, en coupant la lecture précédente.
 * @param {string} text
 */
export function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = LANG;
  const voice = findFrenchVoice();
  if (voice) utterance.voice = voice;
  speechSynthesis.speak(utterance);
}

/**
 * Voix belge si l'ordinateur en a une, sinon n'importe quelle voix française.
 * Sans ce choix explicite, un ordinateur sans voix "fr-BE" peut lire avec sa voix par défaut,
 * souvent anglaise (c'est le cas sous Windows, qui n'a que des voix "fr-FR").
 * @returns {SpeechSynthesisVoice | undefined}
 */
function findFrenchVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === LANG) ?? voices.find((v) => v.lang.startsWith('fr'));
}

/** Coupe la lecture en cours (nouvelle demande, retour à l'accueil). */
export function stopSpeaking() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

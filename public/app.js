// @ts-check
// Page de test : envoie la demande à l'API et affiche le JSON reçu tel quel.

const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('demande'));
const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
const status = /** @type {HTMLParagraphElement} */ (document.getElementById('status'));
const result = /** @type {HTMLPreElement} */ (document.getElementById('result'));

form.addEventListener('submit', async (event) => {
  // Empêche le navigateur de recharger la page (comportement par défaut d'un formulaire).
  event.preventDefault();
  showStatus('Analyse de la demande…', false);
  result.hidden = true;
  // Bouton désactivé pendant l'appel : évite d'envoyer (et de payer) deux fois la même demande.
  button.disabled = true;

  try {
    const response = await fetch('/demande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demande: input.value }),
    });
    const body = await response.json();

    if (!response.ok) {
      showStatus(body.error, true);
      return;
    }
    showStatus(`Coût : ${body.cost.toFixed(6)} $ · Temps de réponse : ${body.latencyMs} ms`, false);
    // textContent et non innerHTML : le texte est affiché tel quel, jamais interprété comme du HTML.
    // Page de test : on montre tout ce que renvoie l'API, sauf les mesures déjà affichées au-dessus.
    const { cost, latencyMs, ...shown } = body;
    result.textContent = JSON.stringify(shown, null, 2);
    result.hidden = false;
  } catch {
    showStatus('Impossible de joindre le serveur.', true);
  } finally {
    button.disabled = false;
  }
});

/**
 * @param {string} message
 * @param {boolean} isError
 */
function showStatus(message, isError) {
  status.textContent = message;
  status.className = isError ? 'error' : '';
}

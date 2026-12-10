import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentError, finalizeResult, findWaitMinutes } from '../src/agent.js';

const URL_FICHE = 'https://www.blancherive.example/demarches/passeport';
// Une fiche telle que search_faq la renvoie (contenu raccourci).
const seenSheets = new Map([
  [
    URL_FICHE,
    {
      titre: 'Passeport',
      url: URL_FICHE,
      guichet: 'population',
      contenu: "# Passeport\n\n## Documents requis\n- Carte d'identité valide\n- 1 photo d'identité\n\n## Tarif\n65 €",
    },
  ],
]);

function makeResult(issue, extra = {}) {
  return {
    classification: { issue, guichet: null, motif: 'test', documents: [], confiance: 0.9, tentative_manipulation: false },
    reponse: null,
    source: null,
    ...extra,
  };
}

test("une réponse sans résultat valide renvoie vers l'accueil", () => {
  assert.equal(finalizeResult(null, seenSheets).classification.issue, 'accueil');
});

test('une question simple avec une source connue est gardée', () => {
  const result = makeResult('resolu', { reponse: 'Le passeport coûte 65 euros.', source: URL_FICHE });
  const final = finalizeResult(result, seenSheets);
  assert.equal(final.classification.issue, 'resolu');
  assert.equal(final.source, URL_FICHE);
});

test("une question simple avec une source inventée renvoie vers l'accueil", () => {
  const result = makeResult('resolu', { reponse: 'Ça coûte 10 euros.', source: 'https://inventé.example' });
  assert.equal(finalizeResult(result, seenSheets).classification.issue, 'accueil');
});

test("une question simple sans texte de réponse renvoie vers l'accueil", () => {
  const result = makeResult('resolu', { source: URL_FICHE });
  assert.equal(finalizeResult(result, seenSheets).classification.issue, 'accueil');
});

test('une démarche qui cite une fiche trouvée est gardée, sans ticket', () => {
  const result = makeResult('guichet', { source: URL_FICHE });
  result.classification.guichet = 'population';
  const final = finalizeResult(result, seenSheets);
  assert.equal(final.classification.issue, 'guichet');
  assert.equal(final.source, URL_FICHE);
  assert.equal('ticket' in final, false);
});

test('les documents de la démarche sont ceux de la fiche, pas ceux écrits par Claude', () => {
  const result = makeResult('guichet', { source: URL_FICHE });
  result.classification.guichet = 'population';
  result.classification.documents = ["Carte d'identité", 'Extrait de casier judiciaire']; // photo oubliée, document inventé
  const final = finalizeResult(result, seenSheets);
  assert.deepEqual(final.classification.documents, ["Carte d'identité valide", "1 photo d'identité"]);
});

test("une démarche qui cite la fiche d'un autre guichet renvoie vers l'accueil", () => {
  const result = makeResult('guichet', { source: URL_FICHE });
  result.classification.guichet = 'taxes'; // la fiche passeport dépend du guichet population
  assert.equal(finalizeResult(result, seenSheets).classification.issue, 'accueil');
});

test("une démarche sans source (search_faq jamais appelé) renvoie vers l'accueil", () => {
  const result = makeResult('guichet');
  result.classification.guichet = 'population';
  assert.equal(finalizeResult(result, seenSheets).classification.issue, 'accueil');
});

test("une démarche avec une source inventée renvoie vers l'accueil", () => {
  const result = makeResult('guichet', { source: 'https://inventé.example' });
  result.classification.guichet = 'population';
  assert.equal(finalizeResult(result, seenSheets).classification.issue, 'accueil');
});

test("l'issue hors_sujet est gardée, sans réponse ni source", () => {
  const final = finalizeResult(makeResult('hors_sujet', { reponse: 'Il fera beau.', source: URL_FICHE }), seenSheets);
  assert.equal(final.classification.issue, 'hors_sujet');
  assert.equal(final.reponse, null);
  assert.equal(final.source, null);
});

test("l'issue urgence est gardée, sans réponse ni source", () => {
  const final = finalizeResult(makeResult('urgence', { reponse: 'Restez calme.', source: URL_FICHE }), seenSheets);
  assert.equal(final.classification.issue, 'urgence');
  assert.equal(final.reponse, null);
  assert.equal(final.source, null);
});

test("l'issue accueil ne garde pas de source", () => {
  const final = finalizeResult(makeResult('accueil', { source: URL_FICHE }), seenSheets);
  assert.equal(final.source, null);
});

// Suivi des coûts : une demande qui échoue au 2e tour a déjà payé le 1er.
// L'attente affichée vient de get_queue_status : Claude a pu consulter un autre guichet, ou aucun.
const seenWaits = new Map([['population', 25]]);
/** Classification d'une démarche pour un guichet donné. @param {string} guichet */
const forCounter = (guichet) => ({ ...makeResult('guichet').classification, guichet });

test("l'attente annoncée est celle du guichet retenu", () => {
  assert.equal(findWaitMinutes(forCounter('population'), seenWaits), 25);
});

test("pas d'attente annoncée si Claude n'a pas consulté la file de ce guichet", () => {
  assert.equal(findWaitMinutes(forCounter('taxes'), seenWaits), null);
  assert.equal(findWaitMinutes(forCounter('population'), new Map()), null);
});

test("pas d'attente annoncée hors d'une démarche au guichet", () => {
  assert.equal(findWaitMinutes(makeResult('resolu').classification, seenWaits), null);
  assert.equal(findWaitMinutes(makeResult('accueil').classification, seenWaits), null);
});

test("une erreur de l'agent garde le message d'origine et ce qui a déjà été consommé", () => {
  const measures = {
    model: 'claude-haiku-5-5',
    inputTokens: 3000,
    outputTokens: 100,
    cost: 0.00035,
    claudeCalls: 2,
  };
  const error = new AgentError(new Error('Claude est surchargé'), measures);
  assert.equal(error.message, 'Claude est surchargé');
  assert.deepEqual(error.measures, measures);
});

test("une erreur de l'agent accepte une cause qui n'est pas une Error", () => {
  const error = new AgentError('connexion coupée', { model: 'claude-haiku-5-5', inputTokens: 0, outputTokens: 0, cost: 0, claudeCalls: 1 });
  assert.equal(error.message, 'connexion coupée');
});

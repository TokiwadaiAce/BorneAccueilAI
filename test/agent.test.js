import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeResult } from '../src/agent.js';

const URL_FICHE = 'https://www.blancherive.example/demarches/passeport';
const seenUrls = new Set([URL_FICHE]);

function makeResult(issue, extra = {}) {
  return {
    classification: { issue, guichet: null, motif: 'test', documents: [], confiance: 0.9, tentative_manipulation: false },
    reponse: null,
    source: null,
    ...extra,
  };
}

test("une réponse sans résultat valide renvoie vers l'accueil", () => {
  assert.equal(finalizeResult(null, seenUrls).classification.issue, 'accueil');
});

test('une question simple avec une source connue est gardée', () => {
  const result = makeResult('resolu', { reponse: 'Le passeport coûte 65 euros.', source: URL_FICHE });
  const final = finalizeResult(result, seenUrls);
  assert.equal(final.classification.issue, 'resolu');
  assert.equal(final.source, URL_FICHE);
});

test("une question simple avec une source inventée renvoie vers l'accueil", () => {
  const result = makeResult('resolu', { reponse: 'Ça coûte 10 euros.', source: 'https://inventé.example' });
  assert.equal(finalizeResult(result, seenUrls).classification.issue, 'accueil');
});

test("une question simple sans texte de réponse renvoie vers l'accueil", () => {
  const result = makeResult('resolu', { source: URL_FICHE });
  assert.equal(finalizeResult(result, seenUrls).classification.issue, 'accueil');
});

test('une démarche qui cite une fiche trouvée est gardée, sans ticket', () => {
  const result = makeResult('guichet', { source: URL_FICHE });
  result.classification.guichet = 'population';
  const final = finalizeResult(result, seenUrls);
  assert.equal(final.classification.issue, 'guichet');
  assert.equal(final.source, URL_FICHE);
  assert.equal('ticket' in final, false);
});

test("une démarche sans source (search_faq jamais appelé) renvoie vers l'accueil", () => {
  const result = makeResult('guichet');
  result.classification.guichet = 'population';
  assert.equal(finalizeResult(result, seenUrls).classification.issue, 'accueil');
});

test("une démarche avec une source inventée renvoie vers l'accueil", () => {
  const result = makeResult('guichet', { source: 'https://inventé.example' });
  result.classification.guichet = 'population';
  assert.equal(finalizeResult(result, seenUrls).classification.issue, 'accueil');
});

test("l'issue hors_sujet est gardée, sans réponse ni source", () => {
  const final = finalizeResult(makeResult('hors_sujet', { reponse: 'Il fera beau.', source: URL_FICHE }), seenUrls);
  assert.equal(final.classification.issue, 'hors_sujet');
  assert.equal(final.reponse, null);
  assert.equal(final.source, null);
});

test("l'issue urgence est gardée, sans réponse ni source", () => {
  const final = finalizeResult(makeResult('urgence', { reponse: 'Restez calme.', source: URL_FICHE }), seenUrls);
  assert.equal(final.classification.issue, 'urgence');
  assert.equal(final.reponse, null);
  assert.equal(final.source, null);
});

test("l'issue accueil ne garde pas de source", () => {
  const final = finalizeResult(makeResult('accueil', { source: URL_FICHE }), seenUrls);
  assert.equal(final.source, null);
});

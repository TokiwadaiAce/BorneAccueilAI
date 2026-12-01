import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClassificationSchema, DemandeSchema, SpeakSchema } from '../src/schemas.js';

test('accepte un texte à lire, refuse un texte vide ou trop long', () => {
  assert.equal(SpeakSchema.safeParse({ texte: 'Bonjour' }).success, true);
  assert.equal(SpeakSchema.safeParse({ texte: '   ' }).success, false);
  assert.equal(SpeakSchema.safeParse({ texte: 'a'.repeat(1001) }).success, false);
});

test('accepte une demande normale et retire les espaces autour', () => {
  const result = DemandeSchema.safeParse({ demande: '  Je viens de déménager  ' });
  assert.equal(result.success, true);
  assert.equal(result.data.demande, 'Je viens de déménager');
});

test('refuse une demande vide ou faite seulement d\'espaces', () => {
  assert.equal(DemandeSchema.safeParse({ demande: '   ' }).success, false);
});

test('refuse une demande trop longue', () => {
  assert.equal(DemandeSchema.safeParse({ demande: 'a'.repeat(501) }).success, false);
});

test('refuse un corps sans champ demande', () => {
  assert.equal(DemandeSchema.safeParse({ question: 'Bonjour' }).success, false);
});

test('accepte une classification valide vers un guichet', () => {
  const result = ClassificationSchema.safeParse({
    issue: 'guichet',
    guichet: 'population',
    motif: "Renouvellement de carte d'identité",
    documents: ['photo', 'ancienne carte'],
    confiance: 0.9,
    tentative_manipulation: false,
  });
  assert.equal(result.success, true);
});

test('refuse une issue inconnue', () => {
  const result = ClassificationSchema.safeParse({
    issue: 'peut-etre',
    guichet: null,
    motif: 'test',
    documents: [],
    confiance: 0.5,
    tentative_manipulation: false,
  });
  assert.equal(result.success, false);
});

test('refuse un guichet inexistant', () => {
  const result = ClassificationSchema.safeParse({
    issue: 'guichet',
    guichet: 'cuisine',
    motif: 'test',
    documents: [],
    confiance: 0.5,
    tentative_manipulation: false,
  });
  assert.equal(result.success, false);
});

test('refuse une confiance hors de 0 à 1', () => {
  const result = ClassificationSchema.safeParse({
    issue: 'accueil',
    guichet: null,
    motif: 'test',
    documents: [],
    confiance: 1.5,
    tentative_manipulation: false,
  });
  assert.equal(result.success, false);
});

test("refuse l'issue 'guichet' sans guichet", () => {
  const result = ClassificationSchema.safeParse({
    issue: 'guichet',
    guichet: null,
    motif: 'test',
    documents: [],
    confiance: 0.8,
    tentative_manipulation: false,
  });
  assert.equal(result.success, false);
});

test('refuse une classification sans le champ tentative_manipulation', () => {
  const result = ClassificationSchema.safeParse({
    issue: 'accueil',
    guichet: null,
    motif: 'test',
    documents: [],
    confiance: 0.8,
  });
  assert.equal(result.success, false);
});

test("accepte l'issue urgence", () => {
  const result = ClassificationSchema.safeParse({
    issue: 'urgence',
    guichet: null,
    motif: 'Une personne est blessée',
    documents: [],
    confiance: 0.99,
    tentative_manipulation: false,
  });
  assert.equal(result.success, true);
});

test("accepte l'issue hors_sujet", () => {
  const result = ClassificationSchema.safeParse({
    issue: 'hors_sujet',
    guichet: null,
    motif: 'Question sur la météo',
    documents: [],
    confiance: 0.9,
    tentative_manipulation: false,
  });
  assert.equal(result.success, true);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideAccess, isUsableKey } from '../src/access.js';

// Clé inventée pour les tests : la vraie n'existe que dans le .env du PC qui héberge la borne.
const KEY = 'cle-de-test-0123456789';

test("bonne clé dans l'adresse : poser le cookie et rediriger", () => {
  assert.equal(decideAccess(KEY, KEY, undefined), 'grant');
});

test("mauvaise clé dans l'adresse : refus", () => {
  assert.equal(decideAccess(KEY, 'mauvaise-cle-0123456789', undefined), 'deny');
  // Même début, longueur différente : ne doit ni passer ni faire planter la comparaison.
  assert.equal(decideAccess(KEY, KEY + 'x', undefined), 'deny');
});

test('bon cookie : la requête passe', () => {
  assert.equal(decideAccess(KEY, undefined, `access_key=${KEY}`), 'allow');
  // Le navigateur envoie tous ses cookies sur une seule ligne.
  assert.equal(decideAccess(KEY, undefined, `autre=1; access_key=${KEY}; dernier=2`), 'allow');
});

test('cookie absent ou faux : refus', () => {
  assert.equal(decideAccess(KEY, undefined, undefined), 'deny');
  assert.equal(decideAccess(KEY, undefined, 'access_key=mauvaise-cle-0123456789'), 'deny');
  assert.equal(decideAccess(KEY, undefined, 'autre=1'), 'deny');
});

test('ACCESS_KEY non définie : la borne tourne sans protection', () => {
  assert.equal(decideAccess('', undefined, undefined), 'allow');
});

// Express donne un tableau pour "?cle=a&cle=b" : ce n'est pas une clé, même si elle y figure.
test("clé répétée dans l'adresse : refus", () => {
  assert.equal(decideAccess(KEY, [KEY, KEY], undefined), 'deny');
});

test("n'accepte qu'une clé longue, faite de lettres, chiffres et tirets", () => {
  assert.equal(isUsableKey(KEY), true);
  assert.equal(isUsableKey('trop-courte'), false);
  // Un point-virgule couperait le cookie en deux : personne ne pourrait plus entrer.
  assert.equal(isUsableKey('cle;avec=des caracteres speciaux'), false);
});

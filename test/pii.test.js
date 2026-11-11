import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masquerDonneesPersonnelles } from '../src/pii.js';

test('masque un numéro de registre national avec points et tiret', () => {
  const texte = 'Mon numéro est 85.07.30-033.28 merci';
  assert.equal(masquerDonneesPersonnelles(texte), 'Mon numéro est [REGISTRE_NATIONAL] merci');
});

test('masque un numéro de registre national commençant par 0 (né après 2000)', () => {
  assert.equal(masquerDonneesPersonnelles('05.03.12-123.45'), '[REGISTRE_NATIONAL]');
});

test('masque un registre national écrit sans séparateurs', () => {
  assert.equal(masquerDonneesPersonnelles('85073003328'), '[REGISTRE_NATIONAL]');
});

test('masque une adresse email', () => {
  assert.equal(
    masquerDonneesPersonnelles('Écrivez à marie.dupont@example.com svp'),
    'Écrivez à [EMAIL] svp'
  );
});

test('masque des numéros de téléphone belges', () => {
  assert.equal(masquerDonneesPersonnelles('0470 12 34 56'), '[TELEPHONE]');
  assert.equal(masquerDonneesPersonnelles('081/24.60.00'), '[TELEPHONE]');
  assert.equal(masquerDonneesPersonnelles('+32 470 12 34 56'), '[TELEPHONE]');
});

test('masque un IBAN avec espaces', () => {
  assert.equal(masquerDonneesPersonnelles('BE68 5390 0754 7034'), '[IBAN]');
});

test('masque plusieurs données dans une même phrase', () => {
  const texte = 'Je suis au 0470 12 34 56 ou marie@example.com';
  assert.equal(masquerDonneesPersonnelles(texte), 'Je suis au [TELEPHONE] ou [EMAIL]');
});

test('ne touche pas à une phrase sans données personnelles', () => {
  const texte = "Ma carte d'identité expire le mois prochain";
  assert.equal(masquerDonneesPersonnelles(texte), texte);
});

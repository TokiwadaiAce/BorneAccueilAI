import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskPersonalData, maskAndListPersonalData } from '../src/pii.js';

test('masque un numéro de registre national avec points et tiret', () => {
  const text = 'Mon numéro est 85.07.30-033.28 merci';
  assert.equal(maskPersonalData(text), 'Mon numéro est [REGISTRE_NATIONAL] merci');
});

test('masque un numéro de registre national commençant par 0 (né après 2000)', () => {
  assert.equal(maskPersonalData('05.03.12-123.45'), '[REGISTRE_NATIONAL]');
});

test('masque un registre national écrit sans séparateurs', () => {
  assert.equal(maskPersonalData('85073003328'), '[REGISTRE_NATIONAL]');
});

test('masque un registre national écrit avec des espaces ou des tirets', () => {
  assert.equal(maskPersonalData('85 07 30 033 28'), '[REGISTRE_NATIONAL]');
  assert.equal(maskPersonalData('85-07-30-033-28'), '[REGISTRE_NATIONAL]');
  assert.equal(maskPersonalData('99-99-99-999-99'), '[REGISTRE_NATIONAL]');
});

// Avant la correction : "85/[TELEPHONE]", masqué en partie et sous la mauvaise étiquette.
test('masque un registre national écrit avec des barres obliques, en entier et sous la bonne étiquette', () => {
  const { text, types } = maskAndListPersonalData('Mon numéro national 85/07/30-033/28');
  assert.equal(text, 'Mon numéro national [REGISTRE_NATIONAL]');
  assert.deepEqual(types, ['REGISTRE_NATIONAL']);
});

// Avant la correction : rien n'était masqué, le numéro partait en clair chez Claude.
test("masque un registre national dont le tiret est entouré d'espaces", () => {
  const { text, types } = maskAndListPersonalData('Mon numéro national est le 85.07.30 - 033.28');
  assert.equal(text, 'Mon numéro national est le [REGISTRE_NATIONAL]');
  assert.deepEqual(types, ['REGISTRE_NATIONAL']);
});

test('un numéro de téléphone avec indicatif n\'est pas pris pour un registre national', () => {
  assert.equal(maskPersonalData('+32 470 12 34 56'), '[TELEPHONE]');
  assert.equal(maskPersonalData('0032 81 24 60 00'), '[TELEPHONE]');
});

test('masque une adresse email', () => {
  assert.equal(
    maskPersonalData('Écrivez à marie.dupont@example.com svp'),
    'Écrivez à [EMAIL] svp'
  );
});

test('masque des numéros de téléphone belges', () => {
  assert.equal(maskPersonalData('0470 12 34 56'), '[TELEPHONE]');
  assert.equal(maskPersonalData('081/24.60.00'), '[TELEPHONE]');
  assert.equal(maskPersonalData('+32 470 12 34 56'), '[TELEPHONE]');
});

// Avant la correction : rien n'était masqué pour ces deux écritures.
test("masque un téléphone écrit avec un tiret entouré d'espaces ou avec (0)", () => {
  assert.equal(maskPersonalData('Appelez-moi au 0470 - 12 34 56'), 'Appelez-moi au [TELEPHONE]');
  assert.equal(maskPersonalData('+32 (0)470 12 34 56'), '[TELEPHONE]');
});

// Avant la correction : "[TELEPHONE]789012", la fin du numéro restait en clair.
test("masque en entier un numéro trop long pour être un téléphone", () => {
  assert.equal(maskPersonalData('0470123456789012'), '[TELEPHONE]');
});

// Le motif du téléphone est large : on vérifie qu'il laisse les nombres du quotidien tranquilles.
test('ne prend pas un prix, une année ou un code postal pour un téléphone', () => {
  for (const text of [
    "J'ai payé 150 euros le 3 mars 2024",
    "J'habite au 25 rue de Fer, 5000 Namur",
    'Je voudrais un rendez-vous lundi à 10h30',
  ]) {
    assert.equal(maskPersonalData(text), text);
  }
});

test("masque un numéro de carte d'identité, avec ou sans tirets", () => {
  const { text, types } = maskAndListPersonalData('Ma carte porte le numéro 591-1234567-89');
  assert.equal(text, 'Ma carte porte le numéro [CARTE_IDENTITE]');
  assert.deepEqual(types, ['CARTE_IDENTITE']);
  assert.equal(maskPersonalData('591123456789'), '[CARTE_IDENTITE]');
});

// Sans règle dédiée placée avant le téléphone, "592-[TELEPHONE]" : masqué en partie, mauvaise étiquette.
test("un numéro de carte d'identité contenant un 0 n'est pas pris pour un téléphone", () => {
  assert.deepEqual(maskAndListPersonalData('592-0123456-78'), { text: '[CARTE_IDENTITE]', types: ['CARTE_IDENTITE'] });
});

test('masque un IBAN avec espaces', () => {
  assert.equal(maskPersonalData('BE68 5390 0754 7034'), '[IBAN]');
});

// Avant la correction : "BE68-539[TELEPHONE]", masqué en partie et sous la mauvaise étiquette.
test('masque un IBAN avec tirets, en entier et sous la bonne étiquette', () => {
  const { text, types } = maskAndListPersonalData('Mon compte BE68-5390-0754-7034');
  assert.equal(text, 'Mon compte [IBAN]');
  assert.deepEqual(types, ['IBAN']);
});

test('masque plusieurs données dans une même phrase', () => {
  const text = 'Je suis au 0470 12 34 56 ou marie@example.com';
  assert.equal(maskPersonalData(text), 'Je suis au [TELEPHONE] ou [EMAIL]');
});

test('ne touche pas à une phrase sans données personnelles', () => {
  const text = "Ma carte d'identité expire le mois prochain";
  assert.equal(maskPersonalData(text), text);
});

test('liste les types de données masquées, sans les données elles-mêmes', () => {
  const { text, types } = maskAndListPersonalData('Écrivez à marie@example.com ou au 0470 12 34 56');
  assert.equal(text, 'Écrivez à [EMAIL] ou au [TELEPHONE]');
  assert.deepEqual(types, ['EMAIL', 'TELEPHONE']);
});

test("un registre national ne déclenche pas aussi l'alerte téléphone", () => {
  assert.deepEqual(maskAndListPersonalData('85073003328').types, ['REGISTRE_NATIONAL']);
});

test('aucune donnée personnelle : liste vide', () => {
  assert.deepEqual(maskAndListPersonalData('Combien coûte un passeport ?').types, []);
});

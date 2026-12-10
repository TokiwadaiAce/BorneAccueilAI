import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildChunks, extractRequiredDocuments, parseFrontMatter, splitSections, toSlug } from '../src/rag/chunks.js';

const FICHE = `---
titre: Passeport
guichet: population
url: https://www.blancherive.example/demarches/passeport
---

# Passeport

## Tarif
75 € pour un adulte.

## Délai
5 jours ouvrables.
`;

test("lit l'en-tête, y compris une URL qui contient des \":\"", () => {
  const { meta } = parseFrontMatter(FICHE);
  assert.equal(meta.titre, 'Passeport');
  assert.equal(meta.guichet, 'population');
  assert.equal(meta.url, 'https://www.blancherive.example/demarches/passeport');
});

test('accepte les fins de ligne Windows', () => {
  const { meta } = parseFrontMatter(FICHE.replace(/\n/g, '\r\n'));
  assert.equal(meta.titre, 'Passeport');
});

test('refuse une fiche sans en-tête', () => {
  assert.throws(() => parseFrontMatter('# Passeport\n\n## Tarif\n75 €'), /En-tête/);
});

test('refuse un guichet inconnu dans l\'en-tête', () => {
  assert.throws(() => parseFrontMatter(FICHE.replace('population', 'cuisine')));
});

test('découpe le contenu par section "##" et ignore le titre "#"', () => {
  const sections = splitSections(parseFrontMatter(FICHE).body);
  assert.deepEqual(sections, [
    { section: 'Tarif', text: '75 € pour un adulte.' },
    { section: 'Délai', text: '5 jours ouvrables.' },
  ]);
});

test('chaque passage a un id stable et commence par le titre de la fiche', () => {
  const chunks = buildChunks('passeport', FICHE);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].id, 'passeport#delai');
  assert.equal(chunks[0].document, 'Passeport – Tarif\n75 € pour un adulte.');
  assert.equal(chunks[0].metadata.url, 'https://www.blancherive.example/demarches/passeport');
});

// Chroma refuse deux passages au même identifiant : l'indexation échouerait après avoir vidé l'index.
test('refuse une fiche dont deux sections donnent le même identifiant', () => {
  const duplicated = `${FICHE}\n## Tarif\n40 € pour un enfant.\n`;
  assert.throws(() => buildChunks('passeport', duplicated), /passeport\.md.*passeport#tarif/);
  // Même identifiant aussi quand seuls les accents ou la ponctuation diffèrent.
  assert.throws(() => buildChunks('passeport', `${FICHE}\n## Delai !\nVariable.\n`), /passeport#delai/);
});

test('enlève accents et espaces des noms de section', () => {
  assert.equal(toSlug('Documents requis'), 'documents-requis');
  assert.equal(toSlug('Délai'), 'delai');
});

// Une fiche peut avoir des sections en plus (ex : "Horaires des guichets"),
// mais jamais en moins : le ticket et les réponses s'appuient sur ces 4 sections.
test('les 20 vraies fiches contiennent les 4 sections standard', () => {
  const dir = new URL('../data/faq/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  assert.equal(files.length, 20);
  for (const file of files) {
    const chunks = buildChunks(file.replace('.md', ''), readFileSync(new URL(file, dir), 'utf8'));
    const sections = chunks.map((c) => toSlug(c.metadata.section));
    for (const expected of ['description', 'documents-requis', 'tarif', 'delai']) {
      assert.ok(sections.includes(expected), `${file} : section "${expected}" absente`);
    }
  }
});

test('extrait la liste "Documents requis" d\'une vraie fiche', () => {
  const { body } = parseFrontMatter(readFileSync(new URL('../data/faq/carte-identite.md', import.meta.url), 'utf8'));
  assert.deepEqual(extractRequiredDocuments(body), [
    "Ancienne carte d'identité (ou déclaration de perte ou de vol)",
    '1 photo d\'identité récente et conforme (fond clair, visage dégagé)',
    'Convocation reçue de la commune, si elle a été envoyée',
  ]);
});

test('renvoie une liste vide si la fiche n\'a pas de section "Documents requis"', () => {
  assert.deepEqual(extractRequiredDocuments(parseFrontMatter(FICHE).body), []);
});

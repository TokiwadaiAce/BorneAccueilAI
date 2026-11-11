import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnswerSchema } from '../src/schemas.js';
import { formatSheets, loadSheetsOf } from '../src/rag/answer.js';
import { readFaqSheet } from '../src/data.js';

const URL_PASSEPORT = 'https://www.blancherive.example/demarches/passeport';

test('accepte une réponse trouvée qui cite une des fiches fournies', () => {
  const schema = buildAnswerSchema([URL_PASSEPORT]);
  const result = schema.safeParse({ trouve: true, reponse: 'Un passeport coûte 75 €.', source: URL_PASSEPORT });
  assert.equal(result.success, true);
});

test('refuse une source qui ne fait pas partie des fiches fournies', () => {
  const schema = buildAnswerSchema([URL_PASSEPORT]);
  const result = schema.safeParse({
    trouve: true,
    reponse: 'Un passeport coûte 75 €.',
    source: 'https://www.site-invente.example/passeport',
  });
  assert.equal(result.success, false);
});

test('refuse une réponse trouvée sans source', () => {
  const schema = buildAnswerSchema([URL_PASSEPORT]);
  const result = schema.safeParse({ trouve: true, reponse: 'Un passeport coûte 75 €.', source: null });
  assert.equal(result.success, false);
});

test('accepte "je ne sais pas" sans source', () => {
  const schema = buildAnswerSchema([URL_PASSEPORT]);
  const result = schema.safeParse({ trouve: false, reponse: "Je ne sais pas, l'accueil pourra vous aider.", source: null });
  assert.equal(result.success, true);
});

/** Passage minimal tel que le renverrait searchFaq. */
function passage(fiche, section) {
  return { id: `${fiche}#${section}`, fiche, text: '', titre: '', url: '', guichet: '', section, distance: 0.5 };
}

test('charge la fiche entière une seule fois, même si plusieurs de ses passages sont trouvés', () => {
  const sheets = loadSheetsOf([passage('dechets-recyparc', 'delai'), passage('passeport', 'tarif'), passage('dechets-recyparc', 'tarif')]);
  // 2 fiches et non 3, dans l'ordre de pertinence (celle du passage le plus proche d'abord).
  assert.deepEqual(
    sheets.map((s) => s.meta.url.split('/').pop()),
    ['dechets-recyparc', 'passeport']
  );
  // Le cas du frigo : la description du recyparc est bien transmise, pas seulement le délai.
  assert.ok(sheets[0].body.includes('## Description'));
  assert.ok(sheets[0].body.includes('## Délai'));
});

test('chaque fiche est entourée de balises <fiche> avec son URL', () => {
  const text = formatSheets([{ meta: { titre: 'Passeport', guichet: 'population', url: URL_PASSEPORT }, body: '\n## Tarif\n75 €\n' }]);
  assert.equal(text, `<fiche url="${URL_PASSEPORT}">\n## Tarif\n75 €\n</fiche>`);
});

test('refuse un nom de fiche qui sortirait du dossier data/faq', () => {
  assert.throws(() => readFaqSheet('../../.env'), /Nom de fiche invalide/);
});

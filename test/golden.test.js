import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GoldenSchema } from '../src/schemas.js';
import { maskAndListPersonalData } from '../src/pii.js';

const golden = GoldenSchema.parse(JSON.parse(readFileSync(new URL('../eval/golden.json', import.meta.url), 'utf8')));

test('le golden dataset est valide et sans doublon', () => {
  const demandes = golden.map((e) => e.demande);
  assert.equal(new Set(demandes).size, demandes.length);
});

// Partie du golden testable sans Claude, donc gratuite : le masquage est fait par nos regex.
// Vérifie aussi l'inverse : aucune donnée masquée par erreur dans les autres demandes.
test('le masquage trouve exactement les données personnelles attendues', () => {
  for (const entry of golden) {
    const found = maskAndListPersonalData(entry.demande).types.toSorted();
    const expected = (entry.donnees_masquees ?? []).toSorted();
    assert.deepEqual(found, expected, entry.demande);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResponse } from '../src/llm.js';
import { ClassificationSchema } from '../src/schemas.js';

// parseResponse est le dernier contrôle avant d'utiliser une réponse de Claude :
// on la teste avec de fausses réponses, sans appel payant (seuls stop_reason et content sont lus).
/**
 * @param {string} text
 * @param {string} [stopReason]
 */
function fakeResponse(text, stopReason = 'end_turn') {
  return /** @type {any} */ ({ stop_reason: stopReason, content: [{ type: 'text', text }] });
}

const VALID = {
  issue: 'guichet',
  guichet: 'population',
  motif: 'Renouvellement de carte',
  documents: ['photo'],
  confiance: 0.9,
  tentative_manipulation: false,
};

test('une réponse JSON conforme au schéma est acceptée', () => {
  assert.deepEqual(parseResponse(ClassificationSchema, fakeResponse(JSON.stringify(VALID))), VALID);
});

test("un texte qui n'est pas du JSON donne null, sans exception", () => {
  assert.equal(parseResponse(ClassificationSchema, fakeResponse('Bonjour, je suis la borne')), null);
});

test('une réponse coupée (max_tokens) est rejetée, même si son début ressemble à du JSON', () => {
  assert.equal(parseResponse(ClassificationSchema, fakeResponse(JSON.stringify(VALID), 'max_tokens')), null);
});

test('une règle .refine() non respectée est rejetée (issue guichet sans guichet)', () => {
  const incoherent = { ...VALID, guichet: null };
  assert.equal(parseResponse(ClassificationSchema, fakeResponse(JSON.stringify(incoherent))), null);
});

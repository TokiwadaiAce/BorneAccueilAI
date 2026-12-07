import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateCost, hasPrice } from '../src/cost.js';

test("calcule le coût d'un appel Haiku", () => {
  // 1 million de tokens en entrée (0,10 $) + 1 million en sortie (0,50 $)
  const cost = calculateCost('claude-haiku-5-5', { input_tokens: 1_000_000, output_tokens: 1_000_000 });
  assert.equal(cost, 0.6);
});

test('un appel sans token ne coûte rien', () => {
  assert.equal(calculateCost('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0 }), 0);
});

test('refuse un modèle dont le prix est inconnu', () => {
  assert.throws(() => calculateCost('unknown-model', { input_tokens: 10, output_tokens: 10 }), /Prix inconnu/);
});

// Utilisé par llm.js pour refuser de démarrer avec un modèle mal écrit dans .env.
test('reconnaît les modèles dont le prix est connu, et seulement eux', () => {
  assert.equal(hasPrice('claude-haiku-5-5'), true);
  assert.equal(hasPrice('claude-haiku-5-5-20261101'), false); // faute de frappe ou version datée
});

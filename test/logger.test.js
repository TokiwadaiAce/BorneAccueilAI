import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logRequest } from '../src/logger.js';

const ENTRY = {
  model: 'claude-haiku-5-5',
  inputTokens: 1845,
  outputTokens: 92,
  cost: 0.00023,
  latencyMs: 1384,
  claudeCalls: 1,
  issue: 'guichet',
  guichet: 'population',
};

test('écrit une ligne JSON horodatée par demande', async () => {
  // Dossier temporaire : le test ne touche pas aux vrais logs.
  const dir = await mkdtemp(join(tmpdir(), 'borne-logs-'));
  const logFile = join(dir, 'sous-dossier', 'requests.log');
  try {
    await logRequest(ENTRY, logFile);
    await logRequest(ENTRY, logFile);

    const lines = (await readFile(logFile, 'utf8')).trim().split('\n');
    assert.equal(lines.length, 2);

    const first = JSON.parse(lines[0]);
    assert.equal(first.cost, 0.00023);
    assert.equal(first.guichet, 'population');
    assert.ok(!Number.isNaN(Date.parse(first.timestamp)), 'horodatage invalide');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("un log impossible à écrire ne lève pas d'erreur, la ligne part dans la console", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'borne-logs-'));
  // Un FICHIER à la place du dossier des logs : la création du dossier échoue forcément.
  const notADirectory = join(dir, 'logs');
  await writeFile(notADirectory, '');
  const consoleError = t.mock.method(console, 'error', () => {});
  try {
    await logRequest(ENTRY, join(notADirectory, 'requests.log')); // ne doit pas lever d'erreur
    assert.equal(consoleError.mock.callCount(), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

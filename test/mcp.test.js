import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// On lance le vrai serveur MCP dans un processus à part, comme le fera l'agent,
// et on lui parle avec un client MCP. Les outils testés ici n'ont pas besoin de Chroma.
const client = new Client({ name: 'test', version: '0.0.0' });

before(async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['src/mcp/server.js'],
    stderr: 'ignore',
  });
  await client.connect(transport);
});

after(() => client.close());

/** Appelle un outil et renvoie le JSON de sa réponse. */
async function callTool(name, args) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError, data: JSON.parse(result.content[0].text) };
}

test('le serveur expose les trois outils attendus', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['assign_counter', 'get_queue_status', 'search_faq']);
});

test('get_queue_status renvoie la file du guichet demandé', async () => {
  const { data } = await callTool('get_queue_status', { guichet: 'population' });
  assert.equal(data.guichet, 'population');
  assert.equal(data.personnesEnAttente, 12);
});

test('assign_counter renvoie des tickets qui se suivent', async () => {
  const first = await callTool('assign_counter', { guichet: 'taxes', motif: 'Payer une taxe' });
  const second = await callTool('assign_counter', { guichet: 'taxes', motif: 'Payer une taxe' });
  assert.equal(first.data.ticket, 'T001');
  assert.equal(second.data.ticket, 'T002');
});

test('un guichet inexistant est refusé', async () => {
  const result = await client.callTool({ name: 'get_queue_status', arguments: { guichet: 'cuisine' } });
  assert.equal(result.isError, true);
});

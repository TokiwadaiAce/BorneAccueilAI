// @ts-check
// L'agent : Claude décide lui-même quels outils du serveur MCP utiliser pour traiter la demande.
// Dans pipeline.js, c'est le code qui enchaîne les étapes. Ici c'est une boucle :
// Claude demande un outil -> on l'exécute -> on lui renvoie le résultat -> jusqu'à sa réponse finale.
import { fileURLToPath } from 'node:url';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AgentResultSchema } from './schemas.js';
import { maskAndListPersonalData } from './pii.js';
import { buildAgentSystemPrompt, wrapCitizenRequest } from './prompt.js';
import { loadServices } from './data.js';
import { anthropic, parseResponse, MODEL } from './llm.js';
import { calculateCost } from './cost.js';
import { collectAlerts } from './alerts.js';

// Au-delà, on arrête : un agent qui tourne en boucle coûte de l'argent pour rien.
// Une demande normale en prend 2 ou 3 (chercher, attribuer le ticket, répondre).
const MAX_TURNS = 5;

const SYSTEM_PROMPT = buildAgentSystemPrompt(loadServices());

const SERVER_PATH = fileURLToPath(new URL('./mcp/server.js', import.meta.url));

// Réponse de repli : la règle de la borne est "en cas de doute, l'accueil humain".
/** @type {import('./schemas.js').Classification} */
const FALLBACK_CLASSIFICATION = {
  issue: 'accueil',
  guichet: null,
  motif: "La borne n'a pas pu traiter la demande",
  documents: [],
  confiance: 0,
  tentative_manipulation: false,
};

/** Connexion au serveur MCP, créée à la première demande puis réutilisée. */
let connection = null;

function getConnection() {
  connection ??= connectToMcpServer().catch((error) => {
    connection = null; // permet de réessayer à la demande suivante
    throw error;
  });
  return connection;
}

/**
 * Ferme la connexion au serveur MCP, ce qui arrête son processus fils.
 * Utile pour un script qui doit se terminer (l'évaluation) : sinon Node attendrait ce processus.
 */
export async function closeAgent() {
  if (!connection) return;
  const { mcp } = await connection;
  connection = null;
  await mcp.close();
}

/** Lance le serveur MCP dans un processus fils et récupère la liste de ses outils. */
async function connectToMcpServer() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_PATH],
    // Le serveur ne reçoit que l'environnement de base et l'adresse de Chroma :
    // il n'a pas besoin de la clé API, donc il ne la voit pas.
    env: { ...getDefaultEnvironment(), ...(process.env.CHROMA_URL && { CHROMA_URL: process.env.CHROMA_URL }) },
  });
  const mcp = new Client({ name: 'borne-agent', version: '0.1.0' });
  await mcp.connect(transport);

  const { tools } = await mcp.listTools();
  return {
    mcp,
    // Format attendu par l'API Anthropic : MCP appelle "inputSchema" ce qu'elle appelle "input_schema".
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
  };
}

/**
 * Exécute un outil demandé par Claude et renvoie son résultat sous forme de texte.
 * @param {Client} mcp
 * @param {{ name: string, input: unknown }} toolUse
 */
async function runTool(mcp, toolUse) {
  const result = await mcp.callTool({ name: toolUse.name, arguments: /** @type {any} */ (toolUse.input) });
  const text = /** @type {any[]} */ (result.content)
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
  return { text, isError: Boolean(result.isError) };
}

/**
 * Traite une demande citoyenne avec l'agent.
 * Renvoie la même forme que processRequest (pipeline.js), plus le ticket.
 * @param {string} demande - texte brut, déjà validé par DemandeSchema
 */
export async function runAgent(demande) {
  // Comme dans le pipeline : on masque AVANT d'envoyer quoi que ce soit à Claude.
  // Les types masqués ne servent qu'aux alertes de sécurité.
  const { text: masked, types: maskedTypes } = maskAndListPersonalData(demande);
  const { mcp, tools } = await getConnection();

  /** @type {any[]} */
  const messages = [{ role: 'user', content: wrapCitizenRequest(masked) }];
  const usage = { input_tokens: 0, output_tokens: 0 };
  /** URL des fiches renvoyées par search_faq : les seules sources que Claude a le droit de citer. */
  const seenUrls = new Set();
  /** @type {string | null} */
  let ticket = null;
  /** @type {import('zod').infer<typeof AgentResultSchema> | null} */
  let result = null;
  let turns = 0;

  while (turns < MAX_TURNS) {
    turns++;
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      tools,
      messages,
      // Format imposé à la réponse FINALE ; tant que Claude demande des outils, ce format ne s'applique pas.
      output_config: { effort: 'low', format: zodOutputFormat(AgentResultSchema) },
    });
    usage.input_tokens += response.usage.input_tokens;
    usage.output_tokens += response.usage.output_tokens;

    // Pas de demande d'outil : c'est la réponse finale.
    if (response.stop_reason !== 'tool_use') {
      result = parseResponse(AgentResultSchema, response);
      break;
    }

    // Claude demande un ou plusieurs outils : on garde sa demande dans l'historique,
    // on exécute chaque outil, puis on renvoie tous les résultats dans un seul message.
    messages.push({ role: 'assistant', content: response.content });
    const toolResults = [];
    for (const block of response.content) {
      if (block.type !== 'tool_use') continue;
      const output = await runTool(mcp, block);
      if (!output.isError) {
        ticket = rememberToolFacts(block.name, output.text, seenUrls) ?? ticket;
      }
      toolResults.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content: output.text,
        is_error: output.isError,
      });
    }
    messages.push({ role: 'user', content: toolResults });
  }

  return {
    ...finalizeResult(result, seenUrls, ticket),
    // Calculées sur la réponse BRUTE de Claude : si finalizeResult la remplace par le repli,
    // un signalement de manipulation ne doit pas disparaître pour autant.
    alerts: collectAlerts({ request: demande, maskedTypes, classification: result?.classification ?? null }),
    model: MODEL,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cost: calculateCost(MODEL, usage),
    attempts: turns,
    claudeCalls: turns,
    failed: result === null,
  };
}

/**
 * Retient ce que le code doit vérifier lui-même : les URL de fiches vues et le ticket délivré.
 * Renvoie le ticket si l'outil est assign_counter, sinon undefined.
 * @param {string} toolName
 * @param {string} outputText - JSON renvoyé par l'outil
 * @param {Set<string>} seenUrls - complété avec les URL des fiches trouvées
 * @returns {string | undefined}
 */
function rememberToolFacts(toolName, outputText, seenUrls) {
  const data = JSON.parse(outputText);
  if (toolName === 'search_faq') {
    for (const sheet of data) seenUrls.add(sheet.url);
  }
  if (toolName === 'assign_counter') {
    return data.ticket;
  }
  return undefined;
}

/**
 * Contrôle la réponse de l'agent avec nos propres règles : on ne fait pas confiance à Claude
 * pour la source ni pour le ticket. Toute incohérence renvoie vers l'accueil humain.
 * @param {import('zod').infer<typeof AgentResultSchema> | null} result - null si Claude n'a rien donné de valide
 * @param {Set<string>} seenUrls - URL des fiches renvoyées par search_faq
 * @param {string | null} ticket - ticket renvoyé par assign_counter, s'il a été appelé
 */
export function finalizeResult(result, seenUrls, ticket) {
  const fallback = { classification: FALLBACK_CLASSIFICATION, reponse: null, source: null, ticket: null };
  if (!result) return fallback;

  const { classification } = result;
  // Une source inventée ne passe pas : on ne garde que les URL réellement reçues d'un outil.
  const source = result.source && seenUrls.has(result.source) ? result.source : null;

  // Une réponse à une question simple doit citer sa source, c'est le principe du RAG.
  if (classification.issue === 'resolu') {
    return result.reponse && source ? { classification, reponse: result.reponse, source, ticket: null } : fallback;
  }
  // Un ticket est la preuve que l'outil a bien été appelé : sans lui, la décision n'est pas fiable.
  if (classification.issue === 'guichet') {
    return ticket ? { classification, reponse: null, source, ticket } : fallback;
  }
  return { classification, reponse: null, source: null, ticket: null };
}

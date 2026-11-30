// @ts-check
// L'agent : Claude décide lui-même quels outils du serveur MCP utiliser pour traiter la demande.
// Dans pipeline.js, c'est le code qui enchaîne les étapes. Ici c'est une boucle :
// Claude demande un outil -> on l'exécute -> on lui renvoie le résultat -> jusqu'à sa réponse finale.
import { fileURLToPath } from 'node:url';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AgentResultSchema, AssignedTicketSchema } from './schemas.js';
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
    // assign_counter n'est pas proposé à Claude : le ticket n'est délivré qu'après confirmation
    // du citoyen ("J'ai les documents"), par le code (requestTicket), pas par l'IA.
    // Format attendu par l'API Anthropic : MCP appelle "inputSchema" ce qu'elle appelle "input_schema".
    tools: tools
      .filter((t) => t.name !== 'assign_counter')
      .map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
  };
}

/**
 * Délivre un ticket avec l'outil assign_counter du serveur MCP, sans passer par Claude.
 * Appelé quand le citoyen confirme avoir ses documents : aucun appel payant, réponse immédiate.
 * @param {string} guichet - identifiant déjà validé par TicketRequestSchema (ex : "population")
 * @param {string} motif - affiché sur le ticket et dans les logs du serveur MCP
 */
export async function requestTicket(guichet, motif) {
  const { mcp } = await getConnection();
  const output = await runTool(mcp, { name: 'assign_counter', input: { guichet, motif } });
  if (output.isError) {
    throw new Error(`assign_counter a échoué : ${output.text}`);
  }
  // Ce que renvoie l'outil entre dans le programme : validé par Zod comme le reste.
  return AssignedTicketSchema.parse(JSON.parse(output.text));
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
 * Renvoie la même forme que processRequest (pipeline.js). Pas de ticket ici : il est délivré
 * ensuite par requestTicket, si le citoyen confirme avoir ses documents.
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
        rememberSheetUrls(block.name, output.text, seenUrls);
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
    ...finalizeResult(result, seenUrls),
    // Calculées sur la réponse BRUTE de Claude : si finalizeResult la remplace par le repli,
    // un signalement de manipulation ne doit pas disparaître pour autant.
    alerts: collectAlerts({ request: demande, maskedTypes, classification: result?.classification ?? null }),
    // Types masqués (ex : ["EMAIL"]), jamais les données : l'écran prévient le citoyen.
    maskedTypes,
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
 * Retient les URL des fiches renvoyées par search_faq : les seules que Claude a le droit de citer.
 * @param {string} toolName
 * @param {string} outputText - JSON renvoyé par l'outil
 * @param {Set<string>} seenUrls - complété avec les URL des fiches trouvées
 */
function rememberSheetUrls(toolName, outputText, seenUrls) {
  if (toolName !== 'search_faq') return;
  for (const sheet of JSON.parse(outputText)) seenUrls.add(sheet.url);
}

/**
 * Contrôle la réponse de l'agent avec nos propres règles : on ne fait pas confiance à Claude
 * pour la source. Toute incohérence renvoie vers l'accueil humain.
 * @param {import('zod').infer<typeof AgentResultSchema> | null} result - null si Claude n'a rien donné de valide
 * @param {Set<string>} seenUrls - URL des fiches renvoyées par search_faq
 */
export function finalizeResult(result, seenUrls) {
  const fallback = { classification: FALLBACK_CLASSIFICATION, reponse: null, source: null };
  if (!result) return fallback;

  const { classification } = result;
  // Une source inventée ne passe pas : on ne garde que les URL réellement reçues d'un outil.
  const source = result.source && seenUrls.has(result.source) ? result.source : null;

  // Une réponse à une question simple doit citer sa source, c'est le principe du RAG.
  if (classification.issue === 'resolu') {
    return result.reponse && source ? { classification, reponse: result.reponse, source } : fallback;
  }
  // Une démarche doit venir d'une fiche réellement trouvée : c'est la preuve que la liste
  // de documents montrée au citoyen n'est pas inventée.
  if (classification.issue === 'guichet') {
    return source ? { classification, reponse: null, source } : fallback;
  }
  // "accueil" et "hors_sujet" : l'écran affiche un message fixe, sans réponse ni source.
  return { classification, reponse: null, source: null };
}

// @ts-check
// L'agent : Claude décide lui-même quels outils du serveur MCP utiliser pour traiter la demande.
// Ce n'est pas le code qui enchaîne des étapes fixes (workflow) : c'est une boucle,
// Claude demande un outil -> on l'exécute -> on lui renvoie le résultat -> jusqu'à sa réponse finale.
import { fileURLToPath } from 'node:url';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AgentResultSchema, AssignedTicketSchema, FaqSearchResultSchema, QueueStatusSchema } from './schemas.js';
import { maskAndListPersonalData } from './pii.js';
import { buildAgentSystemPrompt, wrapCitizenRequest } from './prompt.js';
import { loadServices } from './data.js';
import { anthropic, parseResponse, MODEL } from './llm.js';
import { calculateCost } from './cost.js';
import { collectAlerts } from './alerts.js';
import { extractRequiredDocuments } from './rag/chunks.js';

// Au-delà, on arrête : un agent qui tourne en boucle coûte de l'argent pour rien.
// Une demande normale en prend 2 (chercher dans les fiches et consulter la file, puis répondre), parfois 3,
// ou 1 seul quand Claude répond sans chercher. Le ticket n'est pas un tour : il est délivré par le code.
const MAX_TURNS = 5;

// Temps maximum pour traiter une demande entière, tous tours compris. Sans lui, le SDK attend
// jusqu'à 10 minutes par appel : l'écran abandonne après 30 s (REQUEST_TIMEOUT_MS de public/app.js),
// mais le serveur continuerait d'appeler Claude, et de payer, pour une réponse que personne ne lira.
// 25 s : un peu moins que l'écran, pour que ce soit le serveur qui réponde et journalise le coût.
const AGENT_TIMEOUT_MS = 25_000;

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

/**
 * Erreur survenue pendant le traitement d'une demande. Elle garde ce que la demande a déjà
 * consommé : une demande qui échoue au 2e tour a quand même payé le 1er.
 */
export class AgentError extends Error {
  /**
   * @param {unknown} cause - l'erreur d'origine, dont on reprend le message
   * @param {ReturnType<typeof buildMeasures>} measures - tokens, coût et tours au moment de la panne
   */
  constructor(cause, measures) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.measures = measures;
  }
}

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
  // Si le processus du serveur MCP s'arrête (plantage, manque de mémoire…), on oublie la connexion :
  // la demande suivante en relancera un. Sans cette ligne, la borne restait en panne ("Not connected")
  // jusqu'au redémarrage de l'API, et Docker ne la relançait pas puisque l'API, elle, tournait toujours.
  mcp.onclose = () => {
    connection = null;
  };
  await mcp.connect(transport);

  const { tools } = await mcp.listTools();
  return {
    mcp,
    // assign_counter n'est pas proposé à Claude : le ticket n'est délivré qu'après confirmation
    // du citoyen ("J'ai les documents"), par le code (requestTicket), pas par l'IA.
    // Cette liste sert aussi de contrôle dans runAgent : un outil qui n'y est pas n'est jamais exécuté.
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
 * @param {string} motif - demandé par l'outil ; ni affiché sur le ticket ni enregistré dans les logs (RGPD)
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
 * Renvoie la classification, la réponse, la source, les alertes et les mesures (tokens, coût). Pas de ticket ici : il est délivré
 * ensuite par requestTicket, si le citoyen confirme avoir ses documents.
 * @param {string} demande - texte brut, déjà validé par DemandeSchema
 */
export async function runAgent(demande) {
  // On masque AVANT d'envoyer quoi que ce soit à Claude.
  // Les types masqués ne servent qu'aux alertes de sécurité.
  const { text: masked, types: maskedTypes } = maskAndListPersonalData(demande);
  const { mcp, tools } = await getConnection();

  /** @type {any[]} */
  const messages = [{ role: 'user', content: wrapCitizenRequest(masked) }];
  const usage = { input_tokens: 0, output_tokens: 0 };
  /**
   * Fiches renvoyées par search_faq, rangées par URL : les seules sources que Claude a le droit de citer.
   * @type {Map<string, import('./schemas.js').FoundSheet>}
   */
  const seenSheets = new Map();
  /**
   * Attente (en minutes) des guichets dont Claude a consulté la file avec get_queue_status.
   * @type {Map<string, number>}
   */
  const seenWaits = new Map();
  /** @type {import('zod').infer<typeof AgentResultSchema> | null} */
  let result = null;
  let turns = 0;
  // Un seul compte à rebours pour toute la demande : à son terme, l'appel à Claude en cours est annulé.
  const deadline = AbortSignal.timeout(AGENT_TIMEOUT_MS);

  try {
    while (turns < MAX_TURNS) {
      turns++;
      const response = await anthropic.messages.create(
        {
          model: MODEL,
          max_tokens: 2048,
          system: SYSTEM_PROMPT,
          tools,
          messages,
          // Format imposé à la réponse FINALE ; tant que Claude demande des outils, ce format ne s'applique pas.
          output_config: { effort: 'low', format: zodOutputFormat(AgentResultSchema) },
        },
        { signal: deadline }
      );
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
        // On n'exécute que les outils proposés à Claude. Ne pas lui montrer assign_counter ne suffit pas :
        // s'il le demande quand même (un citoyen peut lui souffler le nom), le serveur MCP, lui, l'accepterait.
        // Le refus est renvoyé à Claude comme une erreur d'outil, et affiché par le console.error ci-dessous.
        const isOffered = tools.some((tool) => tool.name === block.name);
        const output = isOffered
          ? await runTool(mcp, block)
          : { text: `Outil non autorisé : ${block.name}`, isError: true };
        if (output.isError) {
          // Claude reçoit l'erreur et renvoie vers l'accueil ; sans cette ligne, la panne
          // (ex : index Chroma absent) ne serait visible nulle part côté serveur.
          console.error(`Outil ${block.name} en erreur :`, output.text);
        } else {
          rememberSheets(block.name, output.text, seenSheets);
          rememberWait(block.name, output.text, seenWaits);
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
  } catch (error) {
    // Panne en cours de route (Claude surchargé, serveur MCP arrêté…) : les tours déjà faits
    // sont payés. L'erreur repart avec les mesures, pour que le serveur journalise le coût réel.
    // Délai dépassé : le SDK dit seulement "Request was aborted", on écrit la vraie raison dans les logs.
    const cause = deadline.aborted ? new Error(`Délai de ${AGENT_TIMEOUT_MS / 1000} s dépassé`) : error;
    throw new AgentError(cause, buildMeasures(usage, turns));
  }

  const final = finalizeResult(result, seenSheets);
  return {
    ...final,
    // Comme la source et les documents, l'attente vient de l'outil, jamais du texte de Claude.
    waitMinutes: findWaitMinutes(final.classification, seenWaits),
    // Calculées sur la réponse BRUTE de Claude : si finalizeResult la remplace par le repli,
    // un signalement de manipulation ne doit pas disparaître pour autant.
    alerts: collectAlerts({ request: demande, maskedTypes, classification: result?.classification ?? null }),
    // Types masqués (ex : ["EMAIL"]), jamais les données : l'écran prévient le citoyen.
    maskedTypes,
    ...buildMeasures(usage, turns),
    failed: result === null,
  };
}

/**
 * Ce qu'une demande a consommé : tokens, coût en dollars et nombre de tours de la boucle.
 * Dans une fonction à part pour que le suivi des coûts soit calculé au même endroit,
 * que la demande réussisse ou non.
 * @param {{ input_tokens: number, output_tokens: number }} usage - tokens additionnés sur tous les tours
 * @param {number} turns - nombre d'appels à Claude
 */
function buildMeasures(usage, turns) {
  return {
    model: MODEL,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cost: calculateCost(MODEL, usage),
    claudeCalls: turns,
  };
}

/**
 * Retient les fiches renvoyées par search_faq : les seules que Claude a le droit de citer.
 * @param {string} toolName
 * @param {string} outputText - JSON renvoyé par l'outil
 * @param {Map<string, import('./schemas.js').FoundSheet>} seenSheets - complété avec les fiches trouvées
 */
function rememberSheets(toolName, outputText, seenSheets) {
  if (toolName !== 'search_faq') return;
  // Ce que renvoie l'outil entre dans le programme : validé par Zod comme le reste.
  for (const sheet of FaqSearchResultSchema.parse(JSON.parse(outputText))) seenSheets.set(sheet.url, sheet);
}

/**
 * Retient l'attente renvoyée par get_queue_status, par guichet.
 * @param {string} toolName
 * @param {string} outputText - JSON renvoyé par l'outil
 * @param {Map<string, number>} seenWaits - complété avec l'attente du guichet consulté
 */
function rememberWait(toolName, outputText, seenWaits) {
  if (toolName !== 'get_queue_status') return;
  // Ce que renvoie l'outil entre dans le programme : validé par Zod comme le reste.
  const status = QueueStatusSchema.parse(JSON.parse(outputText));
  seenWaits.set(status.guichet, status.attenteMoyenneMinutes);
}

/**
 * Attente à annoncer au citoyen avant qu'il prenne son ticket : celle du guichet retenu,
 * et seulement si Claude a consulté sa file. Sinon null : l'écran n'affiche rien plutôt qu'un chiffre inventé.
 * @param {import('./schemas.js').Classification} classification - après finalizeResult
 * @param {Map<string, number>} seenWaits - attentes renvoyées par get_queue_status, par guichet
 * @returns {number | null} en minutes
 */
export function findWaitMinutes(classification, seenWaits) {
  if (classification.issue !== 'guichet' || classification.guichet === null) return null;
  return seenWaits.get(classification.guichet) ?? null;
}

/**
 * Contrôle la réponse de l'agent avec nos propres règles : on ne fait pas confiance à Claude
 * pour la source ni pour les documents. Toute incohérence renvoie vers l'accueil humain.
 * @param {import('zod').infer<typeof AgentResultSchema> | null} result - null si Claude n'a rien donné de valide
 * @param {Map<string, import('./schemas.js').FoundSheet>} seenSheets - fiches renvoyées par search_faq, par URL
 */
export function finalizeResult(result, seenSheets) {
  const fallback = { classification: FALLBACK_CLASSIFICATION, reponse: null, source: null };
  if (!result) return fallback;

  const { classification } = result;
  // Une source inventée ne passe pas : on ne garde que les fiches réellement reçues d'un outil.
  const sheet = result.source ? seenSheets.get(result.source) : undefined;
  const source = sheet ? sheet.url : null;

  // Une réponse à une question simple doit citer sa source, c'est le principe du RAG.
  if (classification.issue === 'resolu') {
    return result.reponse && source ? { classification, reponse: result.reponse, source } : fallback;
  }
  if (classification.issue === 'guichet') {
    // La fiche citée doit dépendre du guichet choisi : sinon le ticket partirait au mauvais guichet.
    if (!sheet || sheet.guichet !== classification.guichet) return fallback;
    // Les documents sont relus dans la fiche par le code, sans IA : la liste montrée au citoyen
    // ne vient jamais de Claude, qui pourrait en oublier ou en ajouter un.
    const documents = extractRequiredDocuments(sheet.contenu);
    return { classification: { ...classification, documents }, reponse: null, source };
  }
  // "accueil" et "hors_sujet" : l'écran affiche un message fixe, sans réponse ni source.
  return { classification, reponse: null, source: null };
}

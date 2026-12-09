// @ts-check
// Serveur MCP : il expose à l'agent trois outils (chercher dans les fiches, voir une file,
// attribuer un guichet). L'agent ne touche jamais aux fichiers lui-même : il passe par ces outils,
// qui sont donc la seule porte d'entrée vers les données de la commune.
//
// Transport stdio : le serveur lit ses requêtes sur stdin et répond sur stdout.
// Conséquence : on n'écrit JAMAIS avec console.log ici (ça polluerait le canal), seulement console.error.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { COUNTERS } from '../schemas.js';
import { loadQueues, readFaqSheet } from '../data.js';
import { searchFaq } from '../rag/search.js';
import { parseFrontMatter } from '../rag/chunks.js';

const server = new McpServer({ name: 'borne-blancherive', version: '0.1.0' });

// Numéros de ticket déjà distribués pendant que le serveur tourne (une borne = un compteur).
/** @type {Record<string, number>} */
const issuedTickets = {};

/** Un outil MCP répond toujours par une liste de blocs ; ici un seul bloc de texte JSON. */
function jsonResult(/** @type {unknown} */ value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

server.registerTool(
  'search_faq',
  {
    description:
      "Cherche dans les fiches démarches de la commune celles qui répondent à une question. " +
      "Renvoie jusqu'à 3 fiches complètes (documents requis, tarif, délai) avec leur URL, " +
      "ou une liste vide si rien ne correspond.",
    inputSchema: { question: z.string().min(1).max(500) },
  },
  async ({ question }) => {
    const passages = await searchFaq(question);
    // On cherche avec de petits passages (précis) mais on renvoie les fiches entières (complètes),
    // pour que Claude ait tout le contexte. Set : une fiche une seule fois même si plusieurs passages l'ont trouvée.
    const names = [...new Set(passages.map((p) => p.fiche))];
    return jsonResult(
      names.map((name) => {
        const { meta, body } = parseFrontMatter(readFaqSheet(name));
        return { titre: meta.titre, url: meta.url, guichet: meta.guichet, contenu: body.trim() };
      })
    );
  }
);

server.registerTool(
  'get_queue_status',
  {
    description: "Donne le nombre de personnes en attente et l'attente moyenne (en minutes) d'un guichet.",
    inputSchema: { guichet: z.enum(COUNTERS) },
  },
  async ({ guichet }) => jsonResult({ guichet, ...loadQueues()[guichet] })
);

server.registerTool(
  'assign_counter',
  {
    description:
      "Attribue un ticket pour un guichet : renvoie le numéro de ticket et l'attente estimée en minutes.",
    // Le motif n'est pas utilisé pour le calcul : il ne sert qu'à l'affichage et aux logs.
    inputSchema: { guichet: z.enum(COUNTERS), motif: z.string().min(1).max(200) },
  },
  async ({ guichet, motif }) => {
    const queue = loadQueues()[guichet];
    issuedTickets[guichet] = (issuedTickets[guichet] ?? 0) + 1;
    // Le ticket passe derrière les personnes déjà en attente ET derrière les tickets déjà distribués.
    const number = queue.personnesEnAttente + issuedTickets[guichet];
    return jsonResult({
      guichet,
      motif,
      ticket: `${guichet[0].toUpperCase()}${String(number).padStart(3, '0')}`,
      attenteEstimeeMinutes: queue.attenteMoyenneMinutes,
    });
  }
);

await server.connect(new StdioServerTransport());
console.error('Serveur MCP prêt (stdio)');

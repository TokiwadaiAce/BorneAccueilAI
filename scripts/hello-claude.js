// @ts-check
// Script de vérification (étape 1) : un seul appel à Claude pour prouver que
// la clé, le SDK et le calcul du coût fonctionnent, avant de construire l'API.
// Lancement : npm run hello  (Node charge lui-même le fichier .env)
import Anthropic from '@anthropic-ai/sdk';
import { calculateCost } from '../src/cost.js';

const model = process.env.MODEL ?? 'claude-haiku-5-5';

// Le client lit tout seul ANTHROPIC_API_KEY dans l'environnement :
// la clé n'apparaît jamais dans le code.
const client = new Anthropic();

const start = Date.now();
const response = await client.messages.create({
  model,
  max_tokens: 1024,
  // Effort bas : une question triviale n'a pas besoin de réflexion poussée,
  // et la réflexion est facturée comme des tokens de sortie.
  output_config: { effort: 'low' },
  messages: [
    {
      role: 'user',
      content: "Présente-toi en une phrase, comme l'assistant d'accueil de l'hôtel de ville de Blancherive.",
    },
  ],
});
const latencyMs = Date.now() - start;

// La réponse est une liste de blocs (texte, réflexion...) : on ne garde que le texte.
const text = response.content
  .filter((block) => block.type === 'text')
  .map((block) => block.text)
  .join('\n');

const { input_tokens, output_tokens } = response.usage;
const cost = calculateCost(model, response.usage);

// L'affichage reste en français : c'est ce que lit l'utilisateur.
console.log(`Réponse : ${text}`);
console.log(`Modèle : ${response.model}`);
console.log(`Tokens : ${input_tokens} en entrée, ${output_tokens} en sortie`);
console.log(`Coût estimé : ${cost.toFixed(6)} $`);
console.log(`Latence : ${latencyMs} ms`);

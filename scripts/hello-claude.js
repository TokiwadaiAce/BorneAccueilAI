// @ts-check
// Script de vérification (jour 1) : un seul appel à Claude pour prouver que
// la clé, le SDK et le calcul du coût fonctionnent, avant de construire l'API.
// Lancement : npm run hello  (Node charge lui-même le fichier .env)
import Anthropic from '@anthropic-ai/sdk';

// Prix en dollars par million de tokens (Haiku 5.5, prompts < 100K tokens).
// À vérifier sur la page tarifs d'Anthropic ; ils iront dans un fichier de config au jour 2.
const PRIX_ENTREE_PAR_MILLION = 0.1;
const PRIX_SORTIE_PAR_MILLION = 0.5;

const modele = process.env.MODEL ?? 'claude-haiku-5-5';

// Le client lit tout seul ANTHROPIC_API_KEY dans l'environnement :
// la clé n'apparaît jamais dans le code.
const client = new Anthropic();

const debut = Date.now();
const reponse = await client.messages.create({
  model: modele,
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
const latenceMs = Date.now() - debut;

// La réponse est une liste de blocs (texte, réflexion...) : on ne garde que le texte.
const texte = reponse.content
  .filter((bloc) => bloc.type === 'text')
  .map((bloc) => bloc.text)
  .join('\n');

const { input_tokens, output_tokens } = reponse.usage;
const cout =
  (input_tokens * PRIX_ENTREE_PAR_MILLION + output_tokens * PRIX_SORTIE_PAR_MILLION) / 1_000_000;

console.log(`Réponse : ${texte}`);
console.log(`Modèle : ${reponse.model}`);
console.log(`Tokens : ${input_tokens} en entrée, ${output_tokens} en sortie`);
console.log(`Coût estimé : ${cout.toFixed(6)} $`);
console.log(`Latence : ${latenceMs} ms`);

# Plan de réalisation – Borne d'accueil IA

23 octobre 2026 · Dylan

Projet réalisé seul en 5 jours, en JavaScript (Node.js), avec Claude comme LLM. Chaque journée se termine par quelque chose de démontrable, pour avoir toujours une version présentable si un imprévu arrive.

## Choix arrêtés

| Sujet | Choix | Remarque |
| --- | --- | --- |
| LLM | Claude via le SDK `@anthropic-ai/sdk` | Un petit modèle (Haiku) pour la classification, un modèle plus capable (Sonnet) pour l'agent si besoin |
| Sortie structurée | Zod v4 converti en JSON Schema (`z.toJSONSchema`), imposé via les sorties structurées de l'API (`output_config.format`, helper `zodOutputFormat` du SDK) | La réponse est revalidée par Zod côté serveur. L'outil forcé (`tool_choice`), prévu au départ, a été écarté : c'est un détournement des outils, refusé par les modèles récents (Sonnet 5.5, Opus 5.5) |
| Embeddings | Modèle multilingue `paraphrase-multilingual-MiniLM-L12-v2`, exécuté en local via `@huggingface/transformers` (`src/rag/embedding.js`), distance cosinus, seuil 0,70 | Anthropic ne propose pas d'API d'embeddings (alternative : Voyage AI). Le modèle par défaut de Chroma, entraîné surtout sur de l'anglais, a été écarté après mesure (13/20 contre 17/20) : voir `notes/comparaison-embeddings.md` |
| Base vectorielle | Chroma dans un conteneur Docker + client JS `chromadb` | |
| Outils | SDK `@modelcontextprotocol/sdk`, transport stdio | Tests avec MCP Inspector |
| API | Express | |
| Voix | Web Speech API (Chrome ou Edge) | La reconnaissance vocale envoie l'audio aux serveurs du navigateur, à citer comme limite RGPD |
| Tests | `node:test` + script d'évaluation | |

## Prérequis (à régler avant le jour 1)

- [ ] Node.js 20 ou plus, Git, Docker Desktop installés
- [ ] Clé API Anthropic avec un peu de crédit et une limite de dépenses
- [ ] Repo GitHub créé
- [ ] Assistant de code prêt (Claude Code, Copilot ou Cursor)
- [ ] Un vrai site communal choisi comme source d'inspiration

## Architecture

```mermaid
flowchart TB
    borne[Écran de borne<br/>HTML/JS, Web Speech] <--> pii
    subgraph api [API Express - conteneur Docker]
        pii[Masquage<br/>pii.js] --> agent[Agent Claude<br/>boucle tool_use]
    end
    agent <--> claude[API Claude<br/>Anthropic, externe]
    agent <-->|MCP stdio| mcp[Serveur MCP<br/>search_faq<br/>get_queue_status<br/>assign_counter]
    api --> logs[Logs JSON<br/>coûts et latence]
    mcp --> chroma[(Chroma<br/>fiches indexées)]
    mcp --> data[(data/*.json<br/>guichets et files)]
```

La borne n'appelle que l'API. Celle-ci masque les données personnelles, puis l'agent dialogue avec Claude et utilise les outils du serveur MCP, qui lisent Chroma et les fichiers de données.

## Structure du repo

```
borne-ia/
├── CLAUDE.md              # instructions pour l'assistant de code
├── README.md              # choix techniques, limites, RGPD / AI Act
├── .env.example           # ANTHROPIC_API_KEY, CHROMA_URL… (le vrai .env est dans .gitignore)
├── docker-compose.yml     # api + chroma
├── Dockerfile
├── data/
│   ├── services.json      # 5 guichets, horaires, démarches traitées
│   ├── queues.json        # files d'attente simulées
│   └── faq/*.md           # fiches démarches de Blancherive
├── src/
│   ├── server.js          # Express : routes /demande, /health
│   ├── schemas.js         # schémas Zod
│   ├── llm.js             # client Anthropic + calcul tokens / coût
│   ├── pii.js             # masquage des données personnelles
│   ├── rag/
│   │   ├── ingest.js      # découpage + indexation dans Chroma
│   │   └── search.js      # recherche + citations
│   ├── agent.js           # boucle agent + client MCP
│   └── mcp/server.js      # serveur MCP : search_faq, get_queue_status, assign_counter
├── public/                # écran de borne HTML/JS + Web Speech API
├── eval/
│   ├── golden.json        # 25 demandes + résultats attendus
│   └── run-eval.js        # calcule les scores
└── test/                  # tests unitaires node:test (pii, schémas)
```

## Jour 1 – Socle et données de Blancherive

**Objectif :** un projet qui démarre, un premier appel à Claude et des données fictives propres.

- [ ] `git init`, `npm init`, ES modules (`"type": "module"`), `.gitignore`, `.env.example`
- [ ] Rédiger le CLAUDE.md : contexte du projet, stack, conventions (JSDoc + `// @ts-check`, Zod partout), commandes utiles
- [ ] Script `hello-claude.js` : un appel au SDK qui affiche la réponse et `usage` (tokens d'entrée et de sortie)
- [ ] Analyser le site communal choisi : liste des démarches, structure d'une fiche, services
- [ ] Générer avec Claude puis relire `services.json`, `queues.json` et 20 fiches `faq/*.md` (titre, description, documents requis, tarif fictif, délai, guichet, URL fictive)
- [ ] Commencer `eval/golden.json` avec 10 demandes (le reste au jour 5)
- [ ] Premier commit et push

**Fin de journée :** le script répond et affiche son coût, les données sont dans le repo.

Format d'une entrée du golden dataset :

```json
{ "demande": "Ma carte d'identité expire le mois prochain", "issue": "guichet", "guichet": "population", "documents": ["photo", "ancienne carte"] }
```

## Jour 2 – Classification structurée et API

**Objectif :** `POST /demande` renvoie un JSON validé qui dit quoi faire de la demande, avec son coût.

- [ ] `schemas.js` : schéma Zod `Classification` (issue : `resolu` | `guichet` | `accueil`, guichet, motif, documents, confiance de 0 à 1)
- [ ] `llm.js` : appel à Claude avec le schéma en sortie structurée, validation de la réponse par Zod, nouvelle tentative si elle est invalide
- [ ] Prompt système : rôle, liste des guichets lue dans `services.json`, 3 exemples few-shot, règle « en cas de doute → accueil »
- [ ] Calcul du coût : `usage` × prix du modèle (prix dans `src/cost.js`, à vérifier sur la page tarifs d'Anthropic)
- [ ] Logs JSON par appel : horodatage, modèle, tokens, coût, latence
- [ ] `server.js` : Express, routes `POST /demande` et `GET /health`, gestion des erreurs
- [ ] `public/index.html` minimal (zone de texte, bouton, affichage du JSON reçu), servi par Express : sert de page de test et donne une démo visuelle dès le jour 2

**Fin de journée :** une requête HTTP renvoie la classification et son coût.

## Jour 3 – RAG avec Chroma

**Objectif :** la borne répond aux questions simples à partir des fiches, en citant sa source.

- [ ] Lancer Chroma avec Docker (`docker compose up chroma`)
- [ ] `rag/ingest.js` : lire les fiches, découper par section (une fiche est courte, donc découper par titre suffit), stocker les métadonnées (titre, guichet, URL), indexer
- [ ] `rag/search.js` : recherche des 3 passages les plus proches, avec leur score
- [ ] Prompt de réponse : répondre uniquement avec les passages fournis, citer l'URL, dire « je ne sais pas » sinon
- [ ] Brancher le RAG dans `/demande` quand l'issue est `resolu`, et ajouter les documents requis issus de la fiche
- [ ] Vérifier à la main 5 questions et 2 questions hors sujet (la borne doit refuser d'inventer)

**Fin de journée :** une question comme les horaires de l'urbanisme reçoit une réponse avec le lien de sa fiche.

## Jour 4 – Serveur MCP, agent et sécurité

**Objectif :** l'agent décide seul d'utiliser ses outils pour résoudre ou rediriger, et les données sensibles ne sortent jamais.

- [ ] `mcp/server.js` : 3 outils avec schémas Zod
  - `search_faq(question)` : appelle `rag/search.js`
  - `get_queue_status(guichet)` : lit `queues.json`
  - `assign_counter(guichet, motif)` : renvoie un numéro de ticket et un temps d'attente estimé
- [ ] Tester le serveur seul avec MCP Inspector (`npx @modelcontextprotocol/inspector`)
- [ ] `agent.js` : client MCP (transport stdio), outils convertis au format Anthropic, boucle `tool_use` → résultat → réponse finale, limite de 5 tours
- [ ] `pii.js` : masquage par regex des numéros de registre national, emails, téléphones et IBAN, appliqué avant tout appel au LLM, avec des tests unitaires
- [ ] Prompt injection : la demande du citoyen est placée entre balises et traitée comme une donnée, les outils sont limités à la lecture et à l'attribution de guichet, et une sortie invalide est refusée
- [ ] Alertes de sécurité dans les logs : un champ `alerts` avec des codes, jamais le texte de la demande. Signaux : chevrons retirés de la demande, types de données personnelles masquées, réponse invalide ou refus de Claude, et un champ `tentative_manipulation` ajouté au schéma de classification. Les alertes servent à détecter, pas à bloquer : la protection reste les balises, le retrait des chevrons et la validation Zod
- [ ] Corriger le masquage du registre national écrit avec des tirets ou des espaces (trou trouvé au jour 2)
- [ ] Ajouter au golden dataset 3 tentatives d'injection et 3 demandes contenant des données personnelles, et mesurer le taux de détection des tentatives

**Fin de journée :** une demande « je viens d'emménager » produit un ticket pour le guichet Population avec la liste des documents.

## Jour 5 – Évaluation, Docker, borne et démo

**Objectif :** une application mesurée, conteneurisée et présentable.

**Matin : qualité et livraison**

- [ ] Compléter `golden.json` à 25 demandes (simples, démarches, ambiguës, hors sujet, injections, données personnelles)
- [ ] `run-eval.js` : taux de bonne issue, de bon guichet, de documents complets, d'injections bloquées, avec le coût total et la latence moyenne
- [ ] Ajuster le prompt une fois, relancer et noter l'évolution des scores (bon argument pour la présentation)
- [ ] `Dockerfile` (image `node:20-slim`) et `docker-compose.yml` (api + chroma), clé injectée via `.env`
- [ ] README : installation, architecture, choix techniques, limites, RGPD et AI Act

**Après-midi : borne et présentation**

- [ ] `public/` : transformer la page de test du jour 2 en écran de borne (gros bouton micro, zone texte de secours, affichage du ticket)
- [ ] Web Speech API : `SpeechRecognition` en entrée (`lang = 'fr-BE'`), `speechSynthesis` pour lire la réponse
- [ ] Slides : problème, démo, architecture, scores, limites, pistes d'extension
- [ ] Répéter la démo avec 3 scénarios (question simple, déménagement, tentative d'injection)

**Fin de journée :** `docker compose up` lance tout, la borne parle et les scores sont affichés.

## Ordre de coupe si retard

Si une journée déborde, couper dans cet ordre (du premier sacrifié au dernier) :

1. Synthèse vocale de la réponse (optionnelle dans la grille)
2. Reconnaissance vocale (optionnelle dans la grille, garder la saisie texte)
3. Écran de borne (faire la démo avec la page de test du jour 2)
4. Réduire les données à 12 fiches et 3 guichets

À ne jamais couper, car ce sont des objectifs obligatoires de la grille : sortie JSON validée, serveur MCP, agent simple utilisant des outils, masquage des données personnelles et protection contre la prompt injection, golden dataset, Docker, suivi des coûts, instructions de projet pour l'assistant de code (CLAUDE.md) et README.

Le RAG avec Chroma et la citation des sources est optionnel dans la grille (seule l'explication des embeddings est obligatoire), mais c'est le cœur du produit : à garder, et à ne toucher qu'en tout dernier recours.

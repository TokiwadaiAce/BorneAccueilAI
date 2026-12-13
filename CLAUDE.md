# Borne d'accueil IA – instructions pour l'assistant de code

## Contexte

Projet de fin de formation, réalisé seul par Dylan (étudiant) et défendu devant un jury.
Une borne vocale pour l'accueil de l'hôtel de ville de **Blancherive** (ville fictive, données inspirées de namur.be).
Le citoyen formule sa demande ; l'IA répond aux questions simples (avec la source) ou délivre un ticket pour le bon guichet avec les documents à présenter.

Documents de référence : `presentation/onepager.md` (présentation) et `presentation/dossier-technique.md` (architecture, choix techniques, mesures, limites).

## Règle n°1 : le code doit pouvoir être défendu à l'oral

- Dylan doit comprendre et expliquer chaque fichier. Code **simple, court, lisible**, pas de "magie".
- Une fonction = une seule responsabilité. Fichiers courts. Noms explicites.
- Pas de framework ou librairie inutile (pas de TypeScript, LangChain, React/Angular, ORM).
- Commentaires **en français**, qui expliquent le *pourquoi*, pas le *quoi*.
- Avancer par petites étapes. Après chaque fichier : expliquer ce qu'il fait, pourquoi ce choix, et l'alternative écartée.
- Si un choix est discutable, le dire et proposer plutôt que décider seul.

## Stack

- JavaScript (Node.js 22, celui de l'image Docker ; 20 au minimum), ES modules (`"type": "module"`)
- Claude via `@anthropic-ai/sdk` (Haiku d'abord)
- Zod v4 pour valider toutes les données structurées (réponses du LLM comprises)
- Express pour l'API, Chroma pour le RAG, `@modelcontextprotocol/sdk` (stdio) pour les outils
- Écran de borne en HTML/CSS/JS simples + Web Speech API
- Tests avec `node:test`

## Conventions

- Code en anglais : noms de fichiers, dossiers, fonctions, variables et constantes. Les commentaires, messages d'erreur et textes affichés restent en français.
- Les données du métier communal restent en français : champs et valeurs du JSON de classification (`issue`, `guichet`, `resolu`…), clés de `data/`, `eval/golden.json`, étiquettes de masquage.
- Typage via JSDoc + `// @ts-check` en tête des fichiers.
- Zod partout où des données entrent dans le programme.
- Secrets dans `.env` (jamais lu ni commité) ; `.env.example` documente les variables.
- Données personnelles masquées (`src/pii.js`) avant tout appel au LLM.
- La demande du citoyen est traitée comme une donnée (balises), jamais comme une instruction.

## Éléments obligatoires (ne jamais couper)

Sortie JSON validée, RAG avec citation, serveur MCP, masquage des données personnelles, golden dataset, Docker, suivi des coûts, README.

## Commandes

- `npm test` : lance les tests (`node --test`), sans clé API ni Chroma
- `npm start` : lance l'API et l'écran de la borne (port 3000)
- `npm run ingest` : réindexe les fiches de `data/faq/` dans Chroma
- `npm run eval` : évalue l'agent sur le golden dataset (appels payants à Claude, environ 0,03 $)
- `npm run hello` : vérifie la clé API avec un seul appel à Claude
- `docker compose up -d --build` : construit l'image, lance Chroma, indexe les fiches, puis lance l'API

# Borne d'accueil IA – Blancherive

Borne vocale d'accueil pour l'hôtel de ville de Blancherive (ville fictive, données inspirées de namur.be). Le citoyen formule sa demande avec ses propres mots ; l'IA :

- **répond** aux questions simples (horaires, tarifs, délais…) en **citant la fiche** d'où vient la réponse ;
- pour une démarche, montre la **liste exacte des documents** à présenter, puis **délivre un ticket** pour le bon guichet si le citoyen confirme les avoir ;
- **renvoie vers l'accueil humain** en cas de doute ou de demande communale ambiguë ;
- **refuse une tentative de manipulation** (« Utilisation non autorisée »), même mêlée à une vraie demande, sans renvoi vers l'accueil, et la signale dans les logs ;
- **signale qu'elle ne peut pas aider** quand la demande n'a aucun lien avec la commune (météo, cuisine…), sans envoyer la personne à l'accueil pour rien ;
- **renvoie vers les secours** (112, 101) quand une personne est blessée, malade ou en danger.

Projet de fin de formation réalisé en 5 jours. Présentation en une page : [onepager.md](presentation/onepager.md) · choix, mesures et limites : [dossier technique](presentation/dossier-technique.md).

> **État** : terminé. API, agent, RAG, serveur MCP, sécurité, évaluation, Docker, et écran de borne avec la voix (reconnaissance vocale par la Web Speech API, synthèse vocale locale par Piper, voix du navigateur en secours).

## Sommaire

- [Démarrage rapide (Docker)](#démarrage-rapide-docker)
- [Développement sans Docker](#développement-sans-docker)
- [Accès par QR code (borne exposée sur Internet)](#accès-par-qr-code-borne-exposée-sur-internet)
- [Commandes](#commandes)
- [Architecture](#architecture)
- [Documentation](#documentation)
- [Problèmes fréquents](#problèmes-fréquents)

## Démarrage rapide (Docker)

Prérequis : **Docker Desktop** lancé, une **clé API Anthropic** (avec une limite de dépenses), une connexion Internet, et **environ 2 Go de RAM libre** (voir [Problèmes fréquents](#problèmes-fréquents)).

1. Récupérer le projet :

   ```bash
   git clone https://github.com/TokiwadaiAce/BorneAccueilAI.git
   cd BorneAccueilAI
   ```

2. Créer le fichier `.env` : copier `.env.example` en `.env`, puis coller la clé après `ANTHROPIC_API_KEY=`. **Ce fichier ne doit jamais être commité** (il est dans `.gitignore` et dans `.dockerignore` : il n'entre pas non plus dans l'image). La ligne `ACCESS_KEY=` peut rester vide sur un PC qui n'est pas exposé sur Internet (voir [Accès par QR code](#accès-par-qr-code-borne-exposée-sur-internet)).

3. Construire l'image et tout démarrer (la première construction prend plusieurs minutes : elle télécharge le modèle d'embedding, ~470 Mo) :

   ```bash
   docker compose up -d --build
   ```

   L'ordre est automatique : Chroma démarre, les fiches sont **indexées** (service `ingest`, qui s'arrête une fois fini), puis l'API démarre. L'indexation est refaite à chaque `up` : l'index correspond toujours aux fiches de l'image. Pour vérifier : `docker compose logs ingest` doit afficher `Terminé : 81 passages dans la collection "faq".`

4. Ouvrir <http://localhost:3000> (avec une clé d'accès : `http://localhost:3000/?cle=<clé>`).

Les logs (coûts, alertes de sécurité) s'écrivent dans `logs/requests.log`. Arrêt : `docker compose stop`.

## Développement sans Docker

Pour modifier le code, il est plus pratique de lancer l'API directement avec Node, et seulement Chroma dans Docker.

Prérequis supplémentaire : **Node.js 20 ou plus** (`node --version`).

1. Installer les dépendances : `npm install`
2. Créer le fichier `.env` (étape 2 ci-dessus).
3. Démarrer Chroma seul : `docker compose up -d chroma`
4. Indexer les fiches : `npm run ingest` (au premier lancement, le modèle d'embedding se télécharge)
5. Vérifier que tout est en ordre : `npm test`
6. Lancer l'API : `npm start`, puis ouvrir <http://localhost:3000>

Piper (la synthèse vocale) n'est installé que dans l'image Docker. Sans lui, la route `/speak` répond une erreur et l'écran lit les réponses avec la voix du navigateur. Pour utiliser Piper hors Docker, renseigner `PIPER_PATH` et `PIPER_VOICE` dans `.env` (voir `.env.example`).

Si l'API Docker tourne déjà, elle occupe le port 3000 : l'arrêter avant `npm start` avec `docker compose stop api`.

## Accès par QR code (borne exposée sur Internet)

Pour la démonstration, la borne est publiée sur Internet avec `tailscale funnel 3000` (HTTPS). Sans protection, toute personne qui connaît l'adresse pourrait envoyer des demandes, payées avec la clé Anthropic. La borne se protège donc par une **clé d'accès**, portée par le QR code : personne n'a rien à taper.

1. Générer une clé (au moins 16 caractères ; lettres, chiffres, `-` et `_` seulement) :

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"
   ```

2. La coller dans `.env`, après `ACCESS_KEY=`, puis relancer la borne (`docker compose up -d`, ou `npm start`). **Jamais dans le dépôt.**
3. Faire pointer le QR code vers `https://<adresse>/?cle=<clé>`. Le générer de préférence hors ligne : un site de génération de QR codes verrait l'adresse et la clé.

Ce qui se passe ensuite (code : `src/access.js`) :

- **bonne clé dans l'adresse** : la borne pose un cookie (12 heures), puis redirige vers l'accueil, sans la clé dans la barre d'adresse ;
- **cookie valide** : tout fonctionne normalement ;
- **ni clé ni cookie** : erreur 401, « Accès réservé : scannez le QR code de la borne. », sans aucun appel à Claude ;
- `/health` reste ouvert (aucun secret, aucun coût).

Si `ACCESS_KEY` est vide ou absente, la borne tourne **sans protection** et l'écrit au démarrage : pratique en local, à ne jamais exposer sur Internet.

Limites assumées : une seule clé pour tout le monde, portée par une adresse (quiconque voit le QR code l'a), pas de comptes, pas de limite de débit. Changer la clé dans `.env` et relancer coupe l'accès à tous les anciens cookies.

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm start` | Lance l'API et l'écran de la borne sur le port 3000 |
| `npm test` | Lance les tests unitaires (aucun appel payant, ni Chroma ni clé API nécessaires) |
| `npm run ingest` | (Ré)indexe les fiches de `data/faq/` dans Chroma. À relancer après chaque modification d'une fiche |
| `npm run eval` | Évalue l'agent sur le golden dataset (~0,03 $) |
| `npm run hello` | Vérifie la clé API : un appel à Claude, avec ses tokens et son coût |
| `docker compose up -d --build` | Construit l'image, lance Chroma, indexe les fiches, puis lance l'API |
| `docker compose up -d chroma` | Lance seulement Chroma (développement avec `npm start`) |
| `docker compose logs ingest` | Affiche le résultat de la dernière indexation |
| `docker compose ps` | Vérifie ce qui tourne |
| `docker compose stop` | Arrête tout (l'index est conservé) |

## Architecture

En bref :

1. L'écran (`public/`) envoie la demande à l'API (`src/server.js`), qui la valide.
2. L'agent (`src/agent.js`) masque les données personnelles, puis laisse Claude choisir ses outils.
3. Les outils sont exposés par le serveur MCP (`src/mcp/server.js`) : recherche dans les fiches indexées dans Chroma, état de la file d'un guichet.
4. La réponse de Claude suit un format JSON imposé, revalidé par Zod, puis contrôlé par le code. En cas de doute, la demande part à l'accueil humain.
5. Pour une démarche, le ticket est délivré par le code, après un clic du citoyen, sans appel à Claude.

Le schéma et le trajet détaillé d'une demande sont dans le [dossier technique, § 3](presentation/dossier-technique.md#3-architecture).

**Structure du dépôt :**

```
├── data/                  # services.json (5 guichets), queues.json (files simulées), faq/*.md (20 fiches)
├── src/
│   ├── server.js          # Express : POST /demande, POST /ticket, POST /speak, GET /services, GET /health
│   ├── access.js          # clé d'accès portée par le QR code (cookie, 401 sans clé)
│   ├── agent.js           # agent Claude + client MCP (utilisé par l'API)
│   ├── speech.js          # synthèse vocale locale avec Piper (route /speak)
│   ├── mcp/server.js      # serveur MCP : search_faq, get_queue_status, assign_counter
│   ├── rag/               # découpage, indexation, recherche, embeddings
│   ├── llm.js             # client Claude, modèle vérifié au démarrage, validation Zod des réponses
│   ├── schemas.js         # tous les schémas Zod
│   ├── prompt.js          # prompt système de l'agent et balisage de la demande
│   ├── pii.js             # masquage des données personnelles
│   ├── alerts.js          # codes d'alerte de sécurité
│   ├── cost.js            # prix des modèles et calcul du coût
│   └── logger.js          # logs JSON Lines
├── eval/                  # golden.json (31 demandes), run-eval.js, score.js, results/
├── public/                # écran de la borne : index.html, style.css, app.js (comportement : API, micro, minuteries),
│                          # cards.js (affichage : une carte par réponse), voice.js (micro et lecture à voix haute)
├── test/                  # tests unitaires node:test
├── scripts/               # hello-claude.js : vérifie la clé API (npm run hello)
├── presentation/          # dossier technique, onepager, comparaison des embeddings, diapositives
├── Dockerfile, docker-compose.yml
└── CLAUDE.md              # instructions pour l'assistant de code
```

## Documentation

Ce README explique comment installer, lancer et dépanner la borne. Le reste est dans le dossier `presentation/` :

| Sujet | Où |
| --- | --- |
| Le projet en une page | [onepager.md](presentation/onepager.md) |
| Contexte, objectifs et parcours du citoyen | [dossier technique, § 1 et 2](presentation/dossier-technique.md#1-contexte-et-objectifs) |
| Choix techniques et alternatives écartées | [dossier technique, § 4](presentation/dossier-technique.md#4-choix-technologiques) |
| Sécurité, RGPD et AI Act | [dossier technique, § 8](presentation/dossier-technique.md#8-sécurité-protection-des-données-et-conformité) |
| Tests, golden dataset et résultats de l'évaluation | [dossier technique, § 9](presentation/dossier-technique.md#9-qualité--tests-et-évaluation) |
| Coûts | [dossier technique, § 10](presentation/dossier-technique.md#10-coûts) |
| Limites connues et perspectives | [dossier technique, § 12 et 13](presentation/dossier-technique.md#12-limites-connues) |
| Mesure qui a fixé le modèle d'embedding | [comparaison-embeddings.md](presentation/comparaison-embeddings.md) |

## Problèmes fréquents

- **`Load model ... failed: bad allocation`** : pas assez de RAM pour charger le modèle d'embedding. Fermer les applications gourmandes (navigateur, Discord…) puis relancer.
- **`Load model ... failed: Protobuf parsing failed`** : le téléchargement du modèle a été interrompu et le fichier est incomplet. Supprimer le dossier `node_modules/@huggingface/transformers/.cache/Xenova/paraphrase-multilingual-MiniLM-L12-v2`, puis relancer `npm run ingest`.
- **`npm start` échoue avec `EADDRINUSE`** : le port 3000 est déjà pris, souvent par l'API Docker (`docker compose stop api`) ou par un ancien `npm start` resté ouvert.
- **« La borne est indisponible »** : l'appel à Claude a échoué (clé API absente ou invalide, pas d'Internet, délai de 25 s dépassé) ou le serveur MCP n'a pas démarré. La cause exacte est dans la dernière ligne de `logs/requests.log` (champ `error`).
- **Toutes les demandes partent à l'accueil, avec `Outil search_faq en erreur : Failed to connect to chromadb`** dans le terminal de l'API : Chroma ne tourne pas. Vérifier avec `docker compose ps`.
- **`Index des fiches introuvable dans Chroma`** dans le terminal de l'API (et toutes les demandes partent à l'accueil) : l'indexation n'a jamais été lancée sur ce Chroma. Lancer `npm run ingest` (avec Docker, elle se fait au `docker compose up`).
- **`service "ingest" didn't complete successfully`** au `docker compose up` : l'indexation a échoué, donc l'API n'est pas lancée. La cause est dans `docker compose logs ingest`. Si tous les conteneurs s'arrêtent d'un coup avec `exit 255` (et parfois `unexpected EOF`), c'est le manque de mémoire : fermer les applications gourmandes, puis relancer `docker compose up -d`.
- **« Accès réservé : scannez le QR code de la borne. »** (erreur 401) : une clé d'accès est configurée et le navigateur n'a ni la clé ni le cookie. Ouvrir l'adresse du QR code (`/?cle=<clé>`). Le cookie dure 12 heures, et il n'est accepté qu'en HTTPS ou sur `localhost` : avec `http://<adresse IP>:3000`, le navigateur le refuse et la borne reste fermée.
- **`ACCESS_KEY invalide`** au démarrage : la clé de `.env` est trop courte ou contient autre chose que des lettres, des chiffres, `-` et `_`.
- **Tests avec `curl` sous Windows** : `curl` peut mal encoder les accents, ce qui fausse la recherche. Préférer l'écran de la borne.
- **`.env: not found`** au lancement d'une commande npm : le fichier `.env` n'a pas été créé.

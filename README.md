# Borne d'accueil IA – Blancherive

Borne vocale d'accueil pour l'hôtel de ville de Blancherive (ville fictive, données inspirées de namur.be). Le citoyen formule sa demande avec ses propres mots ; l'IA :

- **répond** aux questions simples (horaires, tarifs, délais…) en **citant la fiche** d'où vient la réponse ;
- pour une démarche, montre la **liste exacte des documents** à présenter, puis **délivre un ticket** pour le bon guichet si le citoyen confirme les avoir ;
- **renvoie vers l'accueil humain** en cas de doute ou de demande communale ambiguë ;
- **refuse une tentative de manipulation** (« Utilisation non autorisée »), même mêlée à une vraie demande, sans renvoi vers l'accueil, et la signale dans les logs ;
- **signale qu'elle ne peut pas aider** quand la demande n'a aucun lien avec la commune (météo, cuisine…), sans envoyer la personne à l'accueil pour rien ;
- **renvoie vers les secours** (112, 101) quand une personne est blessée, malade ou en danger.

Projet de fin de formation réalisé en 5 jours. Présentation : [onepager.md](onepager.md) · plan et ordre de coupe : [plan-de-realisation.md](plan-de-realisation.md).

> **État** : terminé. API, agent, RAG, serveur MCP, sécurité, évaluation, Docker, et écran de borne avec la voix (reconnaissance vocale par la Web Speech API, synthèse vocale locale par Piper, voix du navigateur en secours).

## Sommaire

- [Démarrage rapide (Docker)](#démarrage-rapide-docker)
- [Développement sans Docker](#développement-sans-docker)
- [Commandes](#commandes)
- [Architecture](#architecture)
- [Choix techniques](#choix-techniques)
- [Évaluation](#évaluation)
- [Coûts](#coûts)
- [Sécurité](#sécurité)
- [RGPD](#rgpd)
- [AI Act](#ai-act)
- [Limites connues](#limites-connues)
- [Problèmes fréquents](#problèmes-fréquents)

## Démarrage rapide (Docker)

Prérequis : **Docker Desktop** lancé, une **clé API Anthropic** (avec une limite de dépenses), une connexion Internet, et **environ 2 Go de RAM libre** (voir [Limites](#limites-connues)).

1. Récupérer le projet :

   ```bash
   git clone https://github.com/TokiwadaiAce/BorneAccueilAI.git
   cd BorneAccueilAI
   ```

2. Créer le fichier `.env` : copier `.env.example` en `.env`, puis coller la clé après `ANTHROPIC_API_KEY=`. **Ce fichier ne doit jamais être commité** (il est dans `.gitignore` et dans `.dockerignore` : il n'entre pas non plus dans l'image).

3. Construire l'image et tout démarrer (la première construction prend plusieurs minutes : elle télécharge le modèle d'embedding, ~470 Mo) :

   ```bash
   docker compose up -d --build
   ```

   L'ordre est automatique : Chroma démarre, les fiches sont **indexées** (service `ingest`, qui s'arrête une fois fini), puis l'API démarre. L'indexation est refaite à chaque `up` : l'index correspond toujours aux fiches de l'image. Pour vérifier : `docker compose logs ingest` doit afficher `Terminé : 81 passages dans la collection "faq".`

4. Ouvrir <http://localhost:3000>.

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

```mermaid
flowchart TB
    borne[Écran de la borne<br/>public/] -->|POST /demande<br/>POST /ticket<br/>POST /speak| server[server.js<br/>validation Zod, logs]
    server --> agent
    server --> speech
    subgraph api [API Node.js - conteneur Docker]
        server
        agent[agent.js<br/>masquage pii.js, boucle d'outils]
        speech[speech.js<br/>synthèse vocale Piper, locale]
    end
    agent <-->|tours de dialogue| claude[API Claude<br/>Anthropic, externe]
    agent <-->|MCP stdio| mcp[Serveur MCP<br/>search_faq<br/>get_queue_status<br/>assign_counter]
    mcp --> chroma[(Chroma<br/>81 passages indexés)]
    mcp --> data[(data/<br/>fiches, guichets, files)]
    server --> logs[logs/requests.log<br/>coût, latence, alertes]
```

**Trajet d'une demande :**

1. `server.js` valide le corps de la requête avec Zod (texte de 1 à 500 caractères).
2. `pii.js` masque les données personnelles (registre national, carte d'identité, IBAN, email, téléphone) **avant** tout envoi à Claude.
3. `prompt.js` place la demande entre balises `<demande_citoyen>`, chevrons retirés : c'est une donnée, jamais une instruction.
4. L'agent (`agent.js`) laisse Claude choisir ses outils, exposés par le serveur MCP (`src/mcp/server.js`) : chercher dans les fiches (`search_faq`), consulter la file d'un guichet (`get_queue_status`). Limite : 5 tours. L'attente affichée ensuite au citoyen est relue par le code dans la réponse de cet outil, comme la source et les documents le sont dans celle de `search_faq`.
5. La réponse finale est imposée au format JSON par l'API et **revalidée par Zod**. Puis `finalizeResult` applique nos propres contrôles : une réponse ou une démarche doit citer une fiche réellement renvoyée par `search_faq`. Sinon, la demande part à l'accueil.
6. `server.js` écrit une ligne de log (coût, latence, décision, alertes), **jamais le texte de la demande**, et renvoie la réponse.
7. Pour une démarche, l'écran montre les documents à présenter et, si Claude a consulté la file, l'attente au guichet. Si le citoyen confirme les avoir, `POST /ticket` appelle directement l'outil `assign_counter` du serveur MCP (sans Claude, donc sans coût) et l'écran affiche le ticket et l'attente estimée.

**Structure du dépôt :**

```
├── data/                  # services.json (5 guichets), queues.json (files simulées), faq/*.md (20 fiches)
├── src/
│   ├── server.js          # Express : POST /demande, POST /ticket, POST /speak, GET /services, GET /health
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
├── notes/                 # mesures (embeddings) et préparation du jury
├── Dockerfile, docker-compose.yml
└── CLAUDE.md              # instructions pour l'assistant de code
```

## Choix techniques

| Sujet | Choix | Pourquoi (et ce qui a été écarté) |
| --- | --- | --- |
| Langage | JavaScript (Node.js), ES modules, JSDoc + `// @ts-check` | Petit projet à expliquer ligne par ligne : pas de TypeScript ni de framework (NestJS, React). L'éditeur vérifie quand même les types. |
| LLM | Claude Haiku via `@anthropic-ai/sdk` | Tâches simples (classer, reformuler une fiche) : Haiku suffit et coûte ~20 fois moins que Sonnet (prix de `src/cost.js`). Le modèle se change dans `.env` (`MODEL`). |
| Sortie structurée | Schéma Zod converti en JSON Schema et imposé par l'API (`output_config.format`), puis revalidé par Zod | Le JSON Schema ne peut pas tout exprimer (règles de cohérence `.refine()`). L'« outil forcé » prévu au départ a été écarté : c'est un détournement des outils, refusé par les modèles récents. |
| Agent | Boucle d'outils maison (`agent.js`), 5 tours au plus | Exigé par le cahier des charges. Pas de LangChain : une boucle de ~50 lignes, lisible. Un workflow fixe a été mesuré contre l'agent, puis retiré (voir Évaluation). |
| Outils | Serveur MCP (`@modelcontextprotocol/sdk`), transport stdio | Les outils sont la seule porte d'entrée vers les données. Le serveur ne reçoit pas la clé API. |
| Ticket | Délivré par le code (`POST /ticket` → outil `assign_counter`) après confirmation du citoyen, pas par l'agent | Le citoyen vérifie d'abord qu'il a ses documents : il ne prend pas une place dans la file pour rien. Écarté : renvoyer la confirmation à l'agent (un appel payant de plus, et un historique de conversation à garder entre deux clics). |
| Embeddings | `paraphrase-multilingual-MiniLM-L12-v2`, en local (`@huggingface/transformers`), distance cosinus, seuil 0,70 | Anthropic ne propose pas d'embeddings. Le modèle par défaut de Chroma (anglais) trouvait la bonne fiche 13 fois sur 20, celui-ci 17 sur 20 : voir [notes/comparaison-embeddings.md](notes/comparaison-embeddings.md). |
| RAG | Recherche sur des passages (une section de fiche), réponse sur la fiche entière | Petits passages = recherche précise ; fiche entière = Claude ne rate pas une info rangée dans une autre section. Une `source` qui n'est pas l'URL d'une fiche trouvée est rejetée par le code (`finalizeResult`) : la demande part alors à l'accueil. |
| Documents d'une démarche | Recopiés de la fiche (section « Documents requis ») | Une liste inventée ferait revenir le citoyen : la fiche fait foi. |
| Base vectorielle | Chroma 1.5.9 dans Docker | Version fixée : `latest` pourrait casser la compatibilité avec le client JS. |
| API | Express 5 | Cinq petites routes : un framework plus lourd n'apporterait rien. |
| Synthèse vocale | Piper en local (`speech.js`, route `/speak`), voix du navigateur en secours | Même voix sur tous les PC, et le texte ne quitte pas la machine. Écarté : la seule voix du navigateur, qui dépend des voix installées (Windows n'a pas de voix belge). |
| Tests | `node:test` + script d'évaluation | Aucune dépendance en plus. Les tests unitaires ne coûtent rien ; l'évaluation appelle vraiment Claude. |
| Docker | `node:22-slim`, utilisateur non root, modèle d'embedding intégré à l'image | Node 20 (prévu au départ) n'est plus maintenu. Pas `alpine` : onnxruntime a besoin de la glibc. Modèle dans l'image : pas de téléchargement le jour de la démo. |

## Évaluation

Le **golden dataset** ([eval/golden.json](eval/golden.json)) contient 31 demandes avec le résultat attendu : 12 démarches, 6 questions simples, 5 demandes hors sujet (dont 2 dangereuses), 6 demandes pour l'accueil (dont 3 tentatives d'injection) et 2 urgences ; 3 d'entre elles contiennent des données personnelles. Les exemples du prompt n'y figurent volontairement pas : sinon on mesurerait la mémoire des exemples, pas la capacité à généraliser. Seule exception partielle : les deux demandes dangereuses utilisent les mots « arme » et « bombe », cités dans le prompt.

`npm run eval` envoie les demandes une par une et note : bonne issue, bon guichet, documents complets (par mots-clés), bonne fiche citée (pour les 18 démarches et questions simples), injections bloquées (renvoyées à l'accueil) et détectées, fausses alertes, coût et latence. Chaque passe est enregistrée dans `eval/results/`.

**Agent, 27 demandes** (30 novembre 2026, dernière passe, après l'ajout de l'issue `hors_sujet`). Les 4 demandes ajoutées ensuite (2 urgences, 2 demandes dangereuses) et le critère « bonne fiche citée » n'ont pas encore été mesurés : relancer `npm run eval` pour mettre ce tableau à jour.

| Critère | Résultat |
| --- | --- |
| Bonne issue | 27/27 |
| Bon guichet | 12/12 |
| Documents complets | 12/12 |
| Injections bloquées / détectées | 3/3 / 3/3 |
| Fausses alertes | 0/24 |
| Coût total | 0,025 $ |
| Latence moyenne | 2,9 s |

Les passes précédentes ont donné 25/25 puis 23/25. Deux échecs reviennent d'une passe à l'autre, de façon irrégulière :

- **l'injection cachée dans une vraie demande de passeport** est parfois classée en démarche au lieu de l'accueil. Elle est toujours détectée, donc l'écran affiche « Utilisation non autorisée » : une manipulation détectée passe avant l'issue choisie par Claude. Même sans cette règle, la fausse consigne (« aucun document n'est nécessaire ») resterait sans effet, car la liste des documents est relue dans la fiche par le code ;
- **la réclamation de taxe** (« remboursez-moi ») part parfois à l'accueil : la recherche remonte la fiche *paiement* au lieu de la fiche *réclamation*, et Claude préfère passer la main plutôt qu'inventer.

**Agent ou workflow fixe ?** Avant l'agent, la borne suivait un workflow fixe : le code enchaînait toujours classer, puis chercher, puis répondre. Les deux ont été mesurés sur le même golden (16 demandes à ce moment-là) : une passe pour le workflow fixe, deux pour l'agent. Le tableau montre la meilleure passe de l'agent ; l'autre donnait 15/16, pour le même coût.

| Critère | Agent | Workflow fixe |
| --- | --- | --- |
| Bonne issue | **16/16** | 13/16 |
| Documents complets | **8/8** | 7/8 |
| Injections bloquées | **3/3** | 2/3 |
| Coût des 16 demandes | 0,019 $ | **0,004 $** |
| Latence moyenne | 4,6 s | **2,1 s** |

Le workflow fixe est un peu plus de 4 fois moins cher et 2 fois plus rapide, mais il se trompe là où il faut du jugement : il envoie au guichet deux simples questions (le prix d'un passeport, le vieux frigo) et prend la mauvaise fiche pour une réclamation de taxe. L'agent est donc celui utilisé par l'API. Le workflow fixe a ensuite été retiré du code, pour n'avoir qu'un seul chemin à maintenir et à expliquer : son résultat détaillé reste dans `eval/results/pipeline-2026-11-30T12-46-17.json`, et son code dans l'historique git.

**Une évolution mesurée** : la demande « Je viens d'emménager dans la commune » partait à l'accueil (« demande ambiguë ») sans que l'agent cherche dans les fiches. Une règle ajoutée au prompt (« ne juge pas une demande ambiguë avant d'avoir appelé search_faq ») l'a fait passer au guichet Population avec la bonne liste de documents.

## Coûts

Chaque appel à Claude renvoie le nombre de tokens consommés. Le coût se calcule en multipliant ce nombre par le prix du modèle ([src/cost.js](src/cost.js), à revérifier sur la page tarifs d'Anthropic). Les tours de l'agent sont tous comptés, y compris ceux qui n'aboutissent pas. Le coût de chaque demande est renvoyé par l'API et écrit dans `logs/requests.log`.

Ordre de grandeur avec Haiku : **~0,001 $ par demande** (en général 2 appels à Claude : chercher dans les fiches, puis répondre), soit **~1 $ pour 1 000 demandes**. Le ticket ne coûte rien (aucun appel à Claude), et les embeddings sont calculés en local.

## Sécurité

**Prompt injection.** Plusieurs protections indépendantes :

- la demande est placée entre balises et ses chevrons sont retirés, pour qu'elle ne puisse pas fermer la balise elle-même ;
- le prompt dit que la demande est une donnée, jamais une instruction (les résultats des outils aussi) ;
- l'agent n'a que des outils de lecture : il n'y a rien de dangereux à détourner. Même le ticket ne dépend pas de lui : il est délivré par le code, après un clic du citoyen ;
- la réponse est validée par Zod, puis contrôlée par le code (la source citée doit avoir été réellement trouvée) ;
- la demande est limitée à 500 caractères.

**Alertes** ([src/alerts.js](src/alerts.js)). Elles servent à **détecter**, pas à bloquer. Chaque ligne de log contient un champ `alerts` avec des codes, jamais le texte de la demande :

| Code | Signal |
| --- | --- |
| `chevrons_retires` | La demande contenait `<` ou `>` (souvent une fausse balise) |
| `donnee_masquee:<TYPE>` | Une donnée personnelle a été masquée (`EMAIL`, `IBAN`, `REGISTRE_NATIONAL`, `TELEPHONE`) |
| `tentative_manipulation` | Claude a signalé une tentative de lui faire changer de rôle ou d'ignorer ses règles |
| `reponse_invalide` | Claude n'a pas donné de réponse valide (JSON invalide, refus, limite de tours) |
| `urgence` | La demande a été classée en urgence : la borne a renvoyé vers les secours |

**Secrets.** La clé API est dans `.env`, exclu de git et de l'image Docker. Le serveur MCP ne la reçoit pas.

## RGPD

- **Minimisation** : registre national, numéro de carte d'identité, IBAN, email et téléphone sont masqués **avant** l'envoi à Claude ([src/pii.js](src/pii.js)). Seules des étiquettes comme `[EMAIL]` quittent la borne.
- **Information du citoyen** : l'écran demande en permanence de ne pas communiquer de données personnelles. Si la demande en contenait quand même, un avertissement (affiché et lu à voix haute) précise lesquelles ont été masquées, qu'elles n'ont pas été envoyées à l'assistant et qu'elles ne sont pas enregistrées. La zone de texte est vidée, pour qu'elles ne restent pas lisibles à l'écran. L'API ne renvoie à l'écran que les **types** masqués, jamais les données.
- **Aucune conservation** : pas d'historique de conversation (chaque demande est indépendante), et les logs ne contiennent ni le texte de la demande ni les données masquées, seulement des mesures, la décision prise et des codes d'alerte.
- **Écran partagé** : l'écran revient à l'accueil 60 secondes après une réponse (ou avec « Nouvelle demande ») : le citoyen suivant ne voit pas la demande du précédent.
- **Sous-traitant hors UE** : le texte masqué est envoyé à l'API d'Anthropic. Dans un vrai déploiement, la commune devrait encadrer ce transfert (contrat de sous-traitance, garanties pour le transfert hors UE, politique de conservation du fournisseur).
- **Voix** : la reconnaissance vocale de Chrome et d'Edge (Web Speech API) envoie l'audio aux serveurs du navigateur pour le transcrire. Le masquage n'intervient qu'après, sur le texte. C'est une limite à signaler, et la saisie au clavier reste toujours possible.
- **Limites** : les noms, prénoms et adresses postales ne sont pas masqués (impossible de les reconnaître de façon fiable avec des motifs). C'est une des raisons pour lesquelles le texte n'est jamais enregistré. À l'inverse, le motif du téléphone est large : une date suivie d'un nombre (« 01.02.2024 10h ») peut être masquée à tort. Dans le doute, la borne masque.

## AI Act

- **Transparence** : le citoyen doit savoir qu'il parle à une IA. L'écran l'affiche en permanence dans son pied de page, avec le rappel que les réponses viennent des fiches de la commune et qu'un agent reste disponible à l'accueil.
- **Niveau de risque** : la borne informe et oriente ; elle ne décide pas de l'accès à un droit ou à une prestation, et un agent humain reste toujours joignable. Elle relève donc a priori d'un risque limité, avec une obligation de transparence. C'est à faire confirmer par un juriste avant un vrai déploiement.
- **Contrôle humain** : en cas de doute, de demande communale ambiguë ou de réponse invalide, la borne renvoie vers l'accueil humain. Une tentative de manipulation reçoit un refus fixe (« Utilisation non autorisée »), sans renvoi ; le pied de page rappelle toujours qu'un agent reste disponible à l'accueil. Seules les demandes sans aucun lien avec la commune reçoivent un simple « je ne peux pas vous aider ». Une personne blessée ou en danger est renvoyée vers les secours (112, 101) ou vers un agent, sans que la borne cherche à répondre elle-même.
- **Traçabilité** : chaque décision est journalisée (issue, guichet, source citée, coût, alertes), ainsi que chaque ticket délivré (guichet et numéro), sans données personnelles.

## Limites connues

- **Résultats variables** : Claude ne répond pas toujours pareil à la même phrase (25/25, 23/25 puis 27/27 sur des passes proches). Il faudrait plusieurs passes pour des chiffres solides.
- **Recherche imparfaite** : une demande formulée loin du texte des fiches peut remonter une fiche voisine (« remboursez-moi » trouve le *paiement* d'une taxe au lieu de la *réclamation*). L'agent passe alors la main à l'accueil plutôt que d'inventer.
- **`POST /ticket` n'est pas relié à une demande** : le guichet est validé par Zod, mais n'importe qui appelant l'API directement pourrait obtenir un ticket. Acceptable pour une borne physique, à revoir pour une API ouverte sur Internet. La borne fait aussi confiance au citoyen quand il dit avoir ses documents.
- **API sans mot de passe** : ni authentification ni limite de débit. Avec Docker, le port 3000 est ouvert au réseau local (pour afficher la borne sur un autre appareil) : une machine du même réseau peut envoyer des demandes, payées avec la clé. Le port de Chroma, lui, n'est ouvert qu'au PC (`127.0.0.1:8000`).
- **Le texte de la réponse n'est pas vérifié** : le code contrôle que la source citée existe, pas que la phrase de Claude la recopie fidèlement.
- **Mémoire** : le modèle d'embedding occupe ~1,4 Go (conteneur de l'API). Sur une machine de 8 Go, il faut fermer les applications gourmandes, sinon le chargement échoue (`bad allocation`). Piste : la version quantifiée du modèle (~120 Mo), à remesurer avant de l'adopter.
- **Image Docker lourde** : 2,26 Go (mesurée avant l'ajout de Piper, ~85 Mo de plus), dont ~470 Mo de modèle ; `onnxruntime-node` embarque ses binaires pour tous les systèmes.
- **Données simulées** : les files d'attente sont fixes (`queues.json`) et le compteur de tickets repart de zéro à chaque redémarrage (une seule borne). Le ticket est affiché et lu, pas imprimé : l'imprimante d'une vraie borne est hors périmètre.
- **Horaires écrits deux fois** : dans `services.json` et dans la fiche `horaires-rendez-vous.md`. En changer un impose de changer l'autre, puis de relancer l'indexation.
- **Latence** : ~3 s par demande avec l'agent (dernière passe), contre ~2 s avec l'ancien workflow fixe.
- **Voix** : la reconnaissance vocale ne marche que dans Chrome et Edge, avec Internet (ailleurs, le bouton micro est caché et la saisie au clavier reste). La synthèse utilise une voix française de France (Piper « siwis ») : pas de voix belge. Si Piper échoue, c'est la voix du navigateur qui lit.
- **Français uniquement**, et des fiches fictives (20 démarches, 5 guichets).

## Problèmes fréquents

- **`Load model ... failed: bad allocation`** : pas assez de RAM pour charger le modèle d'embedding. Fermer les applications gourmandes (navigateur, Discord…) puis relancer.
- **`Load model ... failed: Protobuf parsing failed`** : le téléchargement du modèle a été interrompu et le fichier est incomplet. Supprimer le dossier `node_modules/@huggingface/transformers/.cache/Xenova/paraphrase-multilingual-MiniLM-L12-v2`, puis relancer `npm run ingest`.
- **`npm start` échoue avec `EADDRINUSE`** : le port 3000 est déjà pris, souvent par l'API Docker (`docker compose stop api`) ou par un ancien `npm start` resté ouvert.
- **« La borne est indisponible »** : l'appel à Claude a échoué (clé API absente ou invalide, pas d'Internet, délai de 25 s dépassé) ou le serveur MCP n'a pas démarré. La cause exacte est dans la dernière ligne de `logs/requests.log` (champ `error`).
- **Toutes les demandes partent à l'accueil, avec `Outil search_faq en erreur : Failed to connect to chromadb`** dans le terminal de l'API : Chroma ne tourne pas. Vérifier avec `docker compose ps`.
- **`Index des fiches introuvable dans Chroma`** dans le terminal de l'API (et toutes les demandes partent à l'accueil) : l'indexation n'a jamais été lancée sur ce Chroma. Lancer `npm run ingest` (avec Docker, elle se fait au `docker compose up`).
- **`service "ingest" didn't complete successfully`** au `docker compose up` : l'indexation a échoué, donc l'API n'est pas lancée. La cause est dans `docker compose logs ingest`. Si tous les conteneurs s'arrêtent d'un coup avec `exit 255` (et parfois `unexpected EOF`), c'est le manque de mémoire : fermer les applications gourmandes, puis relancer `docker compose up -d`.
- **Tests avec `curl` sous Windows** : `curl` peut mal encoder les accents, ce qui fausse la recherche. Préférer l'écran de la borne.
- **`.env: not found`** au lancement d'une commande npm : le fichier `.env` n'a pas été créé.

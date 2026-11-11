# Borne d'accueil IA – Blancherive

Borne vocale d'accueil pour l'hôtel de ville de Blancherive (ville fictive). Le citoyen formule sa demande ; l'IA répond aux questions simples en citant sa source, ou oriente vers le bon guichet avec la liste des documents à présenter.

> README en cours de rédaction : l'architecture, les choix techniques, les limites et la partie RGPD / AI Act seront ajoutés au jour 5. Pour l'instant, ce fichier sert surtout de guide d'installation.

## Prérequis

- **Node.js 20 ou plus** : `node --version`
- **Docker Desktop**, lancé (il fait tourner la base vectorielle Chroma)
- Une **clé API Anthropic**, avec une limite de dépenses
- Une connexion Internet : chaque demande appelle l'API Claude

## Première installation

À faire une seule fois par machine, depuis le dossier du projet.

1. Récupérer le projet :

   ```bash
   git clone https://github.com/TokiwadaiAce/BorneAccueilAI.git
   ```

2. Installer les dépendances :

   ```bash
   npm install
   ```

3. Créer le fichier `.env` : copier `.env.example` en `.env`, puis coller la clé API après `ANTHROPIC_API_KEY=`. **Ce fichier ne doit jamais être commité** (il est déjà dans `.gitignore`).

4. Démarrer Chroma :

   ```bash
   docker compose up -d chroma
   ```

5. Indexer les fiches démarches dans Chroma. **Au premier lancement, le modèle d'embedding (~465 Mo) se télécharge** : prévoir une bonne connexion.

   ```bash
   npm run ingest
   ```

   Résultat attendu : `Terminé : 80 passages dans la collection "faq".`

6. Vérifier que tout est en ordre :

   ```bash
   npm test
   ```

## Utilisation au quotidien

1. Lancer Docker Desktop, puis Chroma (s'il ne tourne pas déjà) :

   ```bash
   docker compose up -d chroma
   ```

2. Lancer l'API :

   ```bash
   npm start
   ```

3. Ouvrir la page de test : <http://localhost:3000>

La première demande après le démarrage est plus lente (chargement du modèle d'embedding), les suivantes sont rapides.

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm start` | Lance l'API et la page de test sur le port 3000 |
| `npm test` | Lance les tests unitaires |
| `npm run ingest` | (Ré)indexe les fiches de `data/faq/` dans Chroma. À relancer après chaque modification d'une fiche |
| `npm run hello` | Vérifie la clé API : un appel à Claude, avec ses tokens et son coût |
| `docker compose up -d chroma` | Démarre Chroma en arrière-plan |
| `docker compose ps` | Vérifie que Chroma tourne |
| `docker compose stop chroma` | Arrête Chroma (l'index est conservé) |

Pour arrêter l'API : `Ctrl+C` dans le terminal où tourne `npm start`.

## Problèmes fréquents

- **`npm start` échoue avec `EADDRINUSE`** : un autre programme utilise déjà le port 3000 (souvent un ancien `npm start` resté ouvert). Le fermer, ou changer `PORT` dans `.env`.
- **« La borne est indisponible »** sur une question simple : Chroma ne tourne probablement pas. Vérifier avec `docker compose ps`.
- **Une question simple ne trouve jamais de réponse** : l'index est peut-être vide. Relancer `npm run ingest`.
- **Tests avec `curl` sous Windows** : `curl` peut mal encoder les accents (« Où », « emménager »), ce qui fausse la recherche. Préférer la page de test.
- **`.env: not found`** au lancement d'une commande npm : le fichier `.env` n'a pas été créé (étape 3 de l'installation).

# Image de l'API de la borne. Construite et lancée par docker compose (voir docker-compose.yml).

# Node 22 (version de développement du projet) : Node 20 n'est plus maintenu depuis avril 2026.
# "slim" : Debian allégée. Pas "alpine" : onnxruntime (le modèle d'embedding) a besoin de la glibc de Debian.
FROM node:22-slim

WORKDIR /app

# Les dépendances d'abord, le code ensuite : tant que package*.json ne change pas,
# Docker réutilise cette étape (longue) au lieu de tout réinstaller à chaque modification du code.
COPY package.json package-lock.json ./
# "ci" installe exactement les versions du package-lock.json.
# Sous Linux, onnxruntime veut aussi télécharger sa version pour carte graphique NVIDIA (CUDA) :
# inutile ici (le modèle tourne sur le processeur), et ce téléchargement échoue (404). On le saute.
RUN npm ci --omit=dev --onnxruntime-node-install-cuda=skip

# Télécharge le modèle d'embedding (~470 Mo) pendant la construction, pas au premier lancement :
# la borne démarre ensuite sans attente et sans dépendre de Hugging Face le jour de la démo.
# Seul embedding.js est copié avant cette étape : modifier le reste du code ne la relance pas
# (sinon chaque reconstruction retéléchargerait et rechargerait le modèle, long et gourmand en mémoire).
COPY src/rag/embedding.js ./src/rag/embedding.js
RUN node -e "import('./src/rag/embedding.js').then((m) => m.embeddingFunction.generate(['préchargement']))"

COPY src ./src
COPY data ./data
COPY public ./public

# Dossier des logs, modifiable par l'utilisateur "node" (le seul endroit où l'API écrit).
RUN mkdir logs && chown node:node logs

# Pas de root : si une faille était exploitée, l'attaquant n'aurait pas les droits d'administrateur.
USER node

EXPOSE 3000
# Pas de --env-file ici : les variables (clé API…) sont fournies par docker compose.
CMD ["node", "src/server.js"]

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

# Piper : synthèse vocale locale (la borne lit ses réponses à voix haute), identique sur tous les PC
# car elle ne dépend ni du navigateur ni des voix installées sur la machine.
# Programme (~25 Mo) + voix française "siwis" (~60 Mo), téléchargés ici pour la même raison que le modèle
# d'embedding : rien à télécharger le jour de la démo. Voix fixée sur la version v1.0.0 : les fichiers
# récents du dépôt ne sont plus compatibles avec ce Piper (erreur "Phonemes must be one codepoint"). curl n'est gardé que le temps du téléchargement.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && ARCH="$(uname -m)" \
    && curl -fsSL "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_${ARCH}.tar.gz" | tar -xz -C /opt \
    && mkdir /opt/voices \
    && curl -fsSL -o /opt/voices/fr.onnx "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx" \
    && curl -fsSL -o /opt/voices/fr.onnx.json "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json" \
    && apt-get purge -y curl ca-certificates && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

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

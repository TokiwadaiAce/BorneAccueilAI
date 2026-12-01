// @ts-check
// Synthèse vocale : transforme un texte en fichier audio WAV avec Piper, un programme local.
// Pourquoi côté serveur : la voix est la même sur tous les PC et navigateurs, et le texte ne quitte pas la machine.
import { spawn } from 'node:child_process';

// Emplacements fixés par le Dockerfile. Modifiables par variables d'environnement pour un lancement hors Docker.
const PIPER = process.env.PIPER_PATH ?? '/opt/piper/piper';
const VOICE = process.env.PIPER_VOICE ?? '/opt/voices/fr.onnx';

// Piper ne doit jamais bloquer la borne : au-delà, on abandonne et l'écran se rabat sur la voix du navigateur.
const TIMEOUT_MS = 15000;

/**
 * Génère l'audio d'un texte.
 * @param {string} text
 * @returns {Promise<Buffer>} un fichier WAV
 */
export function synthesize(text) {
  return new Promise((resolve, reject) => {
    // Le texte passe par l'entrée standard, jamais dans la ligne de commande : aucune injection de commande possible.
    // spawn (et non exec) n'utilise pas de shell, pour la même raison.
    const piper = spawn(PIPER, ['--model', VOICE, '--output_file', '-'], { cwd: PIPER.replace(/\/[^/]+$/, '') });

    /** @type {Buffer[]} */
    const chunks = [];
    const timer = setTimeout(() => piper.kill(), TIMEOUT_MS);

    piper.stdout.on('data', (chunk) => chunks.push(chunk));
    piper.on('error', reject);
    piper.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`Piper a échoué (code ${code})`));
    });

    piper.stdin.end(text);
  });
}

// @ts-check
// Clé d'accès de la borne. Pendant la démonstration, la borne est publique sur Internet
// (tailscale funnel) : sans contrôle, toute personne qui connaît l'adresse pourrait envoyer des
// demandes, payées avec la clé Anthropic. Le QR code porte donc une clé (?cle=...) : au premier
// passage, la borne la range dans un cookie, et plus personne n'a rien à taper.
// Écartés : HTTP Basic (il faut taper un mot de passe) et "tailscale serve" (réservé aux appareils
// du réseau Tailscale, alors que le jury scanne le QR code avec ses propres appareils).
import { timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = 'access_key';
// 12 h : couvre une journée de démonstration (7 h à 17 h). Le lendemain, il faut rescanner.
const COOKIE_MAX_AGE_S = 12 * 60 * 60;
// La clé voyage dans une adresse puis dans un cookie : seulement des caractères qui y passent
// sans encodage. 16 au minimum : sans limite de débit, une clé courte se trouve par essais successifs.
const KEY_FORMAT = /^[A-Za-z0-9_-]{16,}$/;

export const ACCESS_DENIED_MESSAGE = 'Accès réservé : scannez le QR code de la borne.';

/**
 * Vrai si la clé peut servir telle quelle dans l'adresse et dans le cookie (vérifié au démarrage).
 * @param {string} key
 */
export function isUsableKey(key) {
  return KEY_FORMAT.test(key);
}

/**
 * Décide du sort d'une requête, sans toucher à Express (fonction pure, donc testable) :
 * - "grant" : bonne clé dans l'adresse, il faut poser le cookie puis rediriger ;
 * - "allow" : la requête passe (bon cookie, ou borne sans protection) ;
 * - "deny"  : ni clé ni cookie valides.
 * @param {string} expectedKey - valeur de ACCESS_KEY ; vide = borne sans protection
 * @param {unknown} queryKey - valeur de ?cle= (pas toujours un texte : ?cle=a&cle=b donne un tableau)
 * @param {string | undefined} cookieHeader - en-tête Cookie brut, ex : "a=1; access_key=..."
 * @returns {'grant' | 'allow' | 'deny'}
 */
export function decideAccess(expectedKey, queryKey, cookieHeader) {
  if (!expectedKey) return 'allow';
  if (sameKey(queryKey, expectedKey)) return 'grant';
  if (sameKey(readCookie(cookieHeader, COOKIE_NAME), expectedKey)) return 'allow';
  return 'deny';
}

/**
 * Compare la clé reçue à la clé attendue en temps constant : avec "===", le temps de réponse
 * dépendrait du nombre de premiers caractères justes, ce qui aide à deviner la clé.
 * timingSafeEqual exige deux tampons de même longueur, d'où le premier test (il ne révèle que la longueur).
 * @param {unknown} given
 * @param {string} expected
 */
function sameKey(given, expected) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Lit un cookie dans l'en-tête "Cookie" ("nom=valeur; autre=valeur"). Fait à la main :
 * quelques lignes suffisent, pas besoin d'ajouter la librairie cookie-parser.
 * @param {string | undefined} header
 * @param {string} name
 * @returns {string | undefined}
 */
function readCookie(header, name) {
  for (const pair of (header ?? '').split(';')) {
    const [key, value] = pair.trim().split('=');
    if (key === name) return value;
  }
  return undefined;
}

/**
 * Middleware Express : applique la décision à chaque requête.
 * @param {string} expectedKey
 * @returns {import('express').RequestHandler}
 */
export function accessGuard(expectedKey) {
  return (req, res, next) => {
    const decision = decideAccess(expectedKey, req.query.cle, req.headers.cookie);
    if (decision === 'allow') {
      next();
    } else if (decision === 'grant') {
      // HttpOnly : le JavaScript de la page ne peut pas lire le cookie. Secure : envoyé seulement
      // en HTTPS (Chrome l'accepte aussi sur http://localhost). SameSite=Lax : un autre site ne
      // peut pas faire envoyer une demande (POST) avec le cookie du visiteur.
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${expectedKey}; Max-Age=${COOKIE_MAX_AGE_S}; Path=/; HttpOnly; Secure; SameSite=Lax`
      );
      // Redirection (302) vers l'accueil, sans ?cle= : la clé ne reste ni dans la barre d'adresse
      // ni dans l'historique. Destination fixe : la borne n'a qu'une page, et une adresse piégée
      // ne peut pas renvoyer le visiteur vers un autre site.
      res.redirect('/');
    } else {
      // Même format que les autres erreurs de l'API : l'écran sait déjà afficher et lire "error".
      res.status(401).json({ error: ACCESS_DENIED_MESSAGE });
    }
  };
}

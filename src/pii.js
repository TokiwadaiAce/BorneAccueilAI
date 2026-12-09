// @ts-check

// Chaque règle = un motif (regex) et l'étiquette qui le remplace.
// L'ordre compte : on traite d'abord les formats les plus précis (IBAN, email, registre national,
// carte d'identité), et le téléphone en dernier car son motif est le plus large.
const RULES = [
  {
    name: 'IBAN',
    // Ex : BE68 5390 0754 7034 (2 lettres, 2 chiffres, puis des groupes de 4 caractères).
    // Groupes séparés par un espace, un tiret ou rien : sans le tiret, "BE68-5390-0754-7034"
    // n'était masqué qu'en partie, par la règle du téléphone, et "BE68-539" partait chez Claude.
    pattern: /\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}\b/gi,
    label: '[IBAN]',
  },
  {
    name: 'email',
    // Ex : marie.dupont@example.com
    pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
    label: '[EMAIL]',
  },
  {
    name: 'national register number',
    // 11 chiffres en groupes 2-2-2-3-2, séparés par un point, un tiret, une barre oblique, un espace ou rien.
    // Ex : 85.07.30-033.28, 85-07-30-033-28, 85/07/30-033/28, 85 07 30 033 28 ou 85073003328.
    // Les séparateurs sont tous acceptés car la reconnaissance vocale écrit souvent des espaces,
    // et la barre oblique parce qu'on écrit souvent la date de naissance (le début du numéro) ainsi.
    // {0,3} : jusqu'à 3 caractères de séparation, pour accepter un tiret entouré d'espaces
    // ("85.07.30 - 033.28"), qui partait en clair avec un seul caractère autorisé.
    pattern: /\b\d{2}[.\-/ ]{0,3}\d{2}[.\-/ ]{0,3}\d{2}[.\-/ ]{0,3}\d{3}[.\-/ ]{0,3}\d{2}\b/g,
    label: '[REGISTRE_NATIONAL]',
  },
  {
    name: 'identity card number',
    // Numéro de la carte d'identité belge : 12 chiffres en groupes 3-7-2. Ex : 591-1234567-89.
    // Avant le téléphone : sinon un numéro de carte contenant un 0 serait masqué en partie,
    // et sous la mauvaise étiquette. Contrepartie assumée : tout nombre de 12 chiffres est masqué.
    pattern: /\b\d{3}[.\- ]?\d{7}[.\- ]?\d{2}\b/g,
    label: '[CARTE_IDENTITE]',
  },
  {
    name: 'phone',
    // Numéros belges : 0470 12 34 56, 081/24.60.00, +32 470 12 34 56, 0032 81 24 60 00
    // Entre deux chiffres, jusqu'à 3 caractères de séparation, parenthèses comprises :
    // "0470 - 12 34 56" et "+32 (0)470 12 34 56" partaient en clair.
    // \d* à la fin : si le numéro est trop long, ses derniers chiffres sont masqués avec lui
    // au lieu de rester en clair derrière l'étiquette.
    // Contrepartie assumée (dans le doute, on masque) : une suite de chiffres qui commence par 0,
    // comme "08.30 - 12.00 / 13.30", peut être prise pour un téléphone.
    pattern: /(?:\+32|0032|0)[\s./()-]{0,3}\d(?:[\s./()-]{0,3}\d){7,8}\d*/g,
    label: '[TELEPHONE]',
  },
];

/**
 * Remplace les données personnelles d'un texte par des étiquettes.
 * À appeler AVANT d'envoyer le texte au LLM : les données masquées ne quittent jamais la borne.
 * Limites connues : les noms, prénoms et adresses postales ne sont pas masqués, ni les numéros
 * écrits en lettres ou les emails déguisés ("arobase"). À l'inverse, une date suivie d'un nombre
 * ("01.02.2024 10h") peut être prise pour un téléphone.
 * @param {string} text
 * @returns {string}
 */
export function maskPersonalData(text) {
  return maskAndListPersonalData(text).text;
}

/**
 * Comme maskPersonalData, mais renvoie aussi les types de données masquées (ex : ["EMAIL"]),
 * pour les alertes de sécurité. Seul le TYPE sort d'ici, jamais la donnée elle-même.
 * Les types sont relevés pendant le masquage, règle après règle : relancer les motifs sur
 * le texte brut donnerait de fausses alertes (un registre national contient un faux téléphone).
 * @param {string} text
 * @returns {{ text: string, types: string[] }}
 */
export function maskAndListPersonalData(text) {
  let result = text;
  /** @type {string[]} */
  const types = [];
  for (const rule of RULES) {
    const masked = result.replace(rule.pattern, rule.label);
    if (masked !== result) {
      types.push(rule.label.slice(1, -1)); // "[EMAIL]" -> "EMAIL"
    }
    result = masked;
  }
  return { text: result, types };
}

// @ts-check

// Chaque règle = un motif (regex) et l'étiquette qui le remplace.
// L'ordre compte : on traite d'abord les formats les plus précis (IBAN, email, registre national),
// et le téléphone en dernier car son motif est le plus large.
const REGLES = [
  {
    nom: 'IBAN',
    // Ex : BE68 5390 0754 7034 (2 lettres, 2 chiffres, puis des groupes de 4 caractères)
    motif: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/gi,
    etiquette: '[IBAN]',
  },
  {
    nom: 'email',
    // Ex : marie.dupont@example.com
    motif: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
    etiquette: '[EMAIL]',
  },
  {
    nom: 'registre national',
    // Ex : 85.07.30-033.28 (avec points et tiret) ou 85073003328 (11 chiffres collés)
    motif: /\b\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}\b|\b\d{11}\b/g,
    etiquette: '[REGISTRE_NATIONAL]',
  },
  {
    nom: 'téléphone',
    // Numéros belges : 0470 12 34 56, 081/24.60.00, +32 470 12 34 56, 0032 81 24 60 00
    motif: /(?:\+32|0032|0)[\s./-]?\d(?:[\s./-]?\d){7,8}/g,
    etiquette: '[TELEPHONE]',
  },
];

/**
 * Remplace les données personnelles d'un texte par des étiquettes.
 * À appeler AVANT d'envoyer le texte au LLM : les données masquées ne quittent jamais la borne.
 * Limite connue : les noms et prénoms ne sont pas masqués.
 * @param {string} texte
 * @returns {string}
 */
export function masquerDonneesPersonnelles(texte) {
  let resultat = texte;
  for (const regle of REGLES) {
    resultat = resultat.replace(regle.motif, regle.etiquette);
  }
  return resultat;
}

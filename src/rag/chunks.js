// @ts-check
// Découpage d'une fiche démarche en passages ("chunks") à indexer dans Chroma.
// Fonctions pures (texte en entrée, objets en sortie) : testables sans Chroma ni fichiers.
import { FaqMetaSchema } from '../schemas.js';

/**
 * @typedef {object} Chunk
 * @property {string} id - identifiant stable, ex : "passeport#tarif"
 * @property {string} document - texte indexé (et renvoyé à Claude plus tard)
 * @property {{ fiche: string, titre: string, guichet: string, url: string, section: string }} metadata
 */

/**
 * Sépare l'en-tête (entre les deux "---") du contenu, et valide l'en-tête avec Zod.
 * Lecture faite à la main : le format est simple ("clé: valeur"), une librairie serait de trop.
 * @param {string} content - contenu complet d'un fichier .md
 * @returns {{ meta: import('../schemas.js').FaqMeta, body: string }}
 */
export function parseFrontMatter(content) {
  // \r?\n : accepte les fins de ligne Windows comme Unix.
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error('En-tête "---" introuvable en début de fiche');
  }
  const [, header, body] = match;

  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of header.split(/\r?\n/)) {
    // On coupe au PREMIER ":" seulement : l'URL contient elle-même des ":".
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    fields[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return { meta: FaqMetaSchema.parse(fields), body };
}

/**
 * Découpe le contenu d'une fiche en sections "## Titre".
 * Le titre principal "# ..." est ignoré : il est déjà dans l'en-tête.
 * @param {string} body
 * @returns {{ section: string, text: string }[]}
 */
export function splitSections(body) {
  return body
    .split(/^## /m)
    .slice(1) // ce qui précède le premier "## " (le titre "# ...") n'est pas une section
    .map((part) => {
      const [firstLine, ...rest] = part.split(/\r?\n/);
      return { section: firstLine.trim(), text: rest.join('\n').trim() };
    })
    .filter((s) => s.text.length > 0);
}

/**
 * Transforme une fiche en passages prêts à être indexés.
 * Chaque passage commence par le titre de la fiche : seul, "25 €" ne veut rien dire,
 * mais "Passeport – Tarif : 25 €" sera retrouvé par une question sur le prix d'un passeport.
 * @param {string} fiche - nom du fichier sans ".md", ex : "passeport"
 * @param {string} content - contenu complet du fichier
 * @returns {Chunk[]}
 */
export function buildChunks(fiche, content) {
  const { meta, body } = parseFrontMatter(content);
  const chunks = splitSections(body).map(({ section, text }) => ({
    id: `${fiche}#${toSlug(section)}`,
    document: `${meta.titre} – ${section}\n${text}`,
    metadata: { fiche, titre: meta.titre, guichet: meta.guichet, url: meta.url, section },
  }));

  // Deux sections au même titre donnent deux passages au même identifiant, que Chroma refuse.
  // On le dit ici, avec le nom de la fiche, plutôt que de laisser l'indexation échouer plus loin.
  const ids = chunks.map((c) => c.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) {
    throw new Error(`Fiche ${fiche}.md : deux sections donnent le même identifiant "${duplicate}", renommer l'une des deux`);
  }
  return chunks;
}

/**
 * Renvoie la liste à puces de la section "Documents requis" d'une fiche.
 * Lecture directe du fichier, sans IA : pour un ticket de guichet, la liste doit être
 * exactement celle de la fiche, et ça ne coûte rien.
 * @param {string} body - contenu de la fiche (sans l'en-tête)
 * @returns {string[]} liste vide si la fiche n'a pas cette section
 */
export function extractRequiredDocuments(body) {
  const section = splitSections(body).find((s) => toSlug(s.section) === 'documents-requis');
  if (!section) return [];
  return section.text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim());
}

/**
 * "Documents requis" -> "documents-requis", "Délai" -> "delai"
 * @param {string} text
 */
export function toSlug(text) {
  return text
    .normalize('NFD') // sépare les lettres de leurs accents...
    .replace(/[\u0300-\u036f]/g, '') // ...puis supprime les accents (plage Unicode des accents combinants)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

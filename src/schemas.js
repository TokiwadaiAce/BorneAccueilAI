// @ts-check
import { z } from 'zod';

// Les 5 guichets de Blancherive (mêmes identifiants que dans data/services.json).
export const GUICHETS = ['population', 'etat-civil', 'urbanisme', 'cadre-de-vie', 'taxes'];

/**
 * Ce que Claude doit nous renvoyer pour chaque demande d'un citoyen.
 * Les .describe() sont envoyés à Claude : ils lui expliquent chaque champ.
 */
export const ClassificationSchema = z
  .object({
    issue: z
      .enum(['resolu', 'guichet', 'accueil'])
      .describe(
        "resolu = simple question d'information ; guichet = démarche à faire ; accueil = hors sujet, ambigu ou en cas de doute"
      ),
    guichet: z
      .enum(GUICHETS)
      .nullable()
      .describe("Guichet concerné, ou null si l'issue n'est pas 'guichet'"),
    motif: z.string().describe('Courte explication de la décision, en une phrase'),
    documents: z
      .array(z.string())
      .describe("Documents à présenter au guichet, liste vide si l'issue n'est pas 'guichet'"),
    confiance: z.number().min(0).max(1).describe('Confiance de 0 (aucune) à 1 (certaine)'),
  })
  // Règle de cohérence : un ticket de guichet doit désigner un guichet.
  // Cette règle n'est pas envoyée à Claude, c'est notre garde-fou côté serveur.
  .refine((c) => c.issue !== 'guichet' || c.guichet !== null, {
    message: "Quand l'issue est 'guichet', le champ guichet est obligatoire",
    path: ['guichet'],
  });

/** @typedef {z.infer<typeof ClassificationSchema>} Classification */

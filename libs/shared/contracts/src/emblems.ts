import { z } from 'zod';

/** Cómo se evoca la referencia (el generador puede mezclarlas con "any"). */
export const EMBLEM_APPROACHES = ['any', 'silhouette', 'object', 'symbol', 'lettering'] as const;
export type EmblemApproach = (typeof EMBLEM_APPROACHES)[number];

export const EMBLEM_APPROACH_LABELS: Record<EmblemApproach, string> = {
  any: 'Que proponga',
  silhouette: 'Figura',
  object: 'Objeto',
  symbol: 'Símbolo',
  lettering: 'Letra o cifra',
};

/** Pedido al generador: referencias a combinar, idea y, para ajustar, el emblema base. */
export const emblemRequestSchema = z.strictObject({
  /** Lo que le gusta a quien la lleva: "Hunter x Hunter", "Radiohead"... Se pueden cruzar. */
  references: z
    .array(z.string().trim().min(2, 'Escribe al menos 2 letras').max(80))
    .min(1, 'Añade al menos una referencia')
    .max(3, 'Hasta tres referencias'),
  /** Idea libre: "Gon adulto de espaldas", "que solo lo pille quien vio el final". */
  brief: z.string().trim().max(600).nullable().default(null),
  approach: z.enum(EMBLEM_APPROACHES).default('any'),
  /** Para ajustar una propuesta: su SVG y qué cambiar. */
  base: z
    .strictObject({
      title: z.string().trim().max(80),
      svg: z.string().max(60_000),
      feedback: z.string().trim().min(3, 'Di qué quieres cambiar').max(600),
    })
    .nullable()
    .default(null),
});
export type EmblemRequest = z.infer<typeof emblemRequestSchema>;

export interface EmblemProposalDto {
  title: string;
  /** Por qué lo reconoce quien comparte el gusto (para la descripción del producto). */
  concept: string;
  /** Contenido SVG saneado de la caja 100×100, en currentColor. */
  svg: string;
}

export interface EmblemProposalsDto {
  proposals: EmblemProposalDto[];
}

// ---- Biblioteca de emblemas (se guardan sin crear productos) ----

export const savedEmblemInputSchema = z.object({
  name: z.string().trim().min(1, 'Escribe un nombre para el emblema').max(80, 'Máximo 80 caracteres'),
  /** PNG ya limpio, subido con la URL firmada de fotos de producto (`<tienda>/products/…`). */
  imagePath: z.string().min(1).max(300),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type SavedEmblemInput = z.infer<typeof savedEmblemInputSchema>;

export const savedEmblemRenameSchema = savedEmblemInputSchema.pick({ name: true });
export type SavedEmblemRename = z.infer<typeof savedEmblemRenameSchema>;

export interface SavedEmblemDto {
  id: string;
  name: string;
  imagePath: string;
  imageUrl: string;
  width: number;
  height: number;
  createdAt: string;
}

import { z } from 'zod';

// ---- Guías de tallas ----

export const SIZE_GUIDE_MAX_MEASURES = 8;
export const SIZE_GUIDE_MAX_ROWS = 20;

const measureValue = z
  .number({ error: 'Escribe un número' })
  .min(0, 'No puede ser negativo')
  .max(999, 'Máximo 999')
  .multipleOf(0.1, 'Máximo un decimal');

/** Una tabla de medidas en centímetros: una fila por talla, una columna por medida. */
export const sizeGuideInputSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Escribe el nombre').max(80),
    measures: z
      .array(z.string().trim().min(1, 'Escribe el nombre de la medida').max(30))
      .min(1, 'Añade al menos una medida')
      .max(SIZE_GUIDE_MAX_MEASURES, `Máximo ${SIZE_GUIDE_MAX_MEASURES} medidas`),
    rows: z
      .array(
        z.strictObject({
          size: z.string().trim().min(1, 'Escribe la talla').max(20),
          /** En el orden de measures; null = sin dato. */
          values: z.array(measureValue.nullable()),
        }),
      )
      .min(1, 'Añade al menos una talla')
      .max(SIZE_GUIDE_MAX_ROWS, `Máximo ${SIZE_GUIDE_MAX_ROWS} tallas`),
    /** Cómo tomar las medidas. */
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .superRefine((g, ctx) => {
    const measures = g.measures.map((m) => m.toLowerCase());
    measures.forEach((m, i) => {
      if (measures.indexOf(m) !== i) {
        ctx.addIssue({ code: 'custom', path: ['measures', i], message: 'Esta medida está repetida' });
      }
    });
    const sizes = g.rows.map((r) => r.size.toLowerCase());
    g.rows.forEach((row, i) => {
      if (sizes.indexOf(sizes[i]) !== i) {
        ctx.addIssue({ code: 'custom', path: ['rows', i, 'size'], message: 'Esta talla está repetida' });
      }
      if (row.values.length !== g.measures.length) {
        ctx.addIssue({ code: 'custom', path: ['rows', i], message: 'Cada talla necesita un valor por medida' });
      }
    });
  });
export type SizeGuideInput = z.infer<typeof sizeGuideInputSchema>;

export interface SizeGuideRow {
  size: string;
  values: (number | null)[];
}

export interface SizeGuideDto {
  id: string;
  name: string;
  measures: string[];
  rows: SizeGuideRow[];
  note: string | null;
  /** Productos no archivados que la usan. */
  productCount: number;
  updatedAt: string;
}

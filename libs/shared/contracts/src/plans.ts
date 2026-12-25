import { z } from 'zod';
import { optionalText } from './customers';

/*
 * Lo que cada tienda paga a la plataforma. Vencer solo avisa (decisión de Oscar 2026-12-24):
 * la tienda nunca se cierra sola.
 */

const amount = (example: string) =>
  z
    .number({ error: `Escribe cuánto. ${example}` })
    .positive(`Escribe cuánto. ${example}`)
    .max(9_999_999.99)
    .multipleOf(0.01, 'Máximo dos decimales');
const date = z.iso.date({ error: 'Elige la fecha' });

export const storePlanInputSchema = z.strictObject({
  name: z.string().trim().min(1, 'Ponle un nombre. Ej.: Básico').max(40, 'Hasta 40 caracteres'),
  monthlyAmount: amount('Ej.: 250'),
  /** Último día cubierto, incluido. */
  paidUntil: date,
});
export type StorePlanInput = z.infer<typeof storePlanInputSchema>;

export const storePaymentInputSchema = z
  .strictObject({
    amount: amount('Ej.: 250'),
    paidOn: date,
    /** Hasta cuándo estaba pagado al abrir el formulario: si cambió, alguien ya registró este pago. */
    previousUntil: date,
    paidUntil: date,
    reference: optionalText(80),
  })
  .refine((p) => p.paidUntil > p.previousUntil, { path: ['paidUntil'], message: 'Debe ser después de lo que ya estaba pagado' });
export type StorePaymentInput = z.infer<typeof storePaymentInputSchema>;

export interface StorePlanDto extends StorePlanInput {
  storeId: string;
}

export interface StorePaymentDto extends Omit<StorePaymentInput, 'reference'> {
  id: string;
  reference: string | null;
  createdByEmail: string | null;
  createdAt: string;
}

/** Aviso al dueño en su Inicio; null si está al día o no tiene plan. */
export interface PlanNoticeDto {
  name: string;
  paidUntil: string;
  /** WhatsApp de la plataforma (PLATFORM_WHATSAPP); null si no está configurado. */
  whatsapp: string | null;
}

/** Días antes de vencer en que Plataforma empieza a señalarlo. */
export const PLAN_SOON_DAYS = 5;

export interface PlanState {
  kind: 'ok' | 'soon' | 'overdue';
  /** Días que faltan (soon) o que pasaron (overdue). */
  days: number;
}

export function planState(paidUntil: string, today: string): PlanState {
  const days = Math.round((Date.parse(paidUntil) - Date.parse(today)) / 86_400_000);
  if (days < 0) return { kind: 'overdue', days: -days };
  return { kind: days <= PLAN_SOON_DAYS ? 'soon' : 'ok', days };
}

/** 2026-01-31 + 1 mes → 2026-02-28 (si el mes es más corto, su último día). */
export function addMonthsToDate(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

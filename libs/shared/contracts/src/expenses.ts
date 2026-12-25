import { z } from 'zod';
import { optionalText } from './customers';

/*
 * Gastos del negocio que no son mercadería. Lo que cuestan los productos va en Compras y ya
 * se descuenta en la ganancia: aquí solo lo demás (alquiler, publicidad, sueldos…).
 */

export const EXPENSE_CATEGORIES = ['rent', 'utilities', 'salaries', 'advertising', 'transport', 'packaging', 'tools', 'taxes', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Alquiler',
  utilities: 'Luz, agua e internet',
  salaries: 'Sueldos',
  advertising: 'Publicidad',
  transport: 'Transporte',
  packaging: 'Bolsas y etiquetas',
  tools: 'Equipo y herramientas',
  taxes: 'Impuestos y trámites',
  other: 'Otros',
};

export const expenseInputSchema = z.strictObject({
  spentOn: z.iso.date({ error: 'Elige la fecha' }),
  category: z.enum(EXPENSE_CATEGORIES, { error: 'Elige en qué' }),
  detail: optionalText(120),
  amount: z
    .number({ error: 'Escribe cuánto. Ej.: 350' })
    .positive('Escribe cuánto. Ej.: 350')
    .max(9_999_999.99)
    .multipleOf(0.01, 'Máximo dos decimales'),
  /** Se repite cada mes. */
  monthly: z.boolean().default(false),
});
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes no válido');
export const expenseMonthSchema = z.strictObject({ month });

export interface ExpenseDto {
  id: string;
  spentOn: string;
  category: ExpenseCategory;
  detail: string | null;
  amount: number;
  monthly: boolean;
  createdByEmail: string | null;
}

export interface ExpenseTotalDto {
  category: ExpenseCategory;
  amount: number;
}

export interface ExpenseSummaryDto {
  total: number;
  /** De mayor a menor. */
  byCategory: ExpenseTotalDto[];
}

export interface ExpenseMonthDto extends ExpenseSummaryDto {
  /** AAAA-MM */
  month: string;
  /** Del más reciente al más antiguo. */
  items: ExpenseDto[];
  /** Gastos fijos del mes anterior que todavía no se copiaron a este. */
  toCopy: { count: number; amount: number };
}

/** AAAA-MM de otro mes: `addMonths('2026-01', -1)` = '2025-12'. */
export function addMonths(value: string, n: number): string {
  const [year, m] = value.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + n, 1)).toISOString().slice(0, 7);
}

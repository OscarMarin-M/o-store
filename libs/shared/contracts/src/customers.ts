import { z } from 'zod';
import { listQuerySchema, type Page } from './lists';

/** Texto opcional: vacío o solo espacios cuenta como null. */
export const optionalText = (max: number, message = `Hasta ${max} caracteres`) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max, message).nullable().default(null),
  );

/** Teléfono tal como lo escriben: +591 71234567, 71234567, (2) 2441234. */
export const phoneSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 ()-]{5,19}$/, 'Solo números, espacios y +. Ej.: 71234567 o +591 71234567')
    .nullable()
    .default(null),
);

export const emailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().toLowerCase().pipe(z.email('Correo no válido. Ej.: ana@gmail.com')).nullable().default(null),
);

/** NIT o CI, con complemento si lo tiene: 1234567, 1234567-1B, 1020304050. */
export const documentSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9A-Z][0-9A-Z -]{0,19}$/, 'Solo números y letras. Ej.: 1234567 o 1234567-1B')
    .nullable()
    .default(null),
);

/**
 * Número para abrir WhatsApp (wa.me): solo cifras y con código de país. Un móvil
 * boliviano de 8 cifras (empieza por 6 o 7) recibe el 591.
 */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (/^[67]\d{7}$/.test(digits)) return `591${digits}`;
  return digits.length >= 8 ? digits : null;
}

export const customerInputSchema = z.strictObject({
  name: z.string().trim().min(1, 'Escribe el nombre').max(120),
  phone: phoneSchema,
  email: emailSchema,
  /** Para la factura: NIT o CI. */
  documentNumber: documentSchema,
  /** Razón social para la factura. */
  businessName: optionalText(160),
  /** Nota interna; el cliente no la ve. */
  notes: optionalText(1000),
});
export type CustomerInput = z.infer<typeof customerInputSchema>;

export const CUSTOMER_SORTS = ['createdAt', 'name', 'lastOrderAt', 'totalSpent'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export const customerListQuerySchema = listQuerySchema(CUSTOMER_SORTS, {
  sort: 'createdAt',
  dir: 'desc',
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export interface CustomerDto {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  documentNumber: string | null;
  businessName: string | null;
  notes: string | null;
  /** Tiene cuenta en la tienda (entra con Google o correo); si no, lo creó la tienda. */
  hasAccount: boolean;
  /** Pedidos no cancelados. */
  orderCount: number;
  /** Suma de sus pedidos no cancelados, en BOB. */
  totalSpent: number;
  lastOrderAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CustomerListDto = Page<CustomerDto>;

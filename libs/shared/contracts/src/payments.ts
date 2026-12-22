import { z } from 'zod';
import { optionalText } from './customers';
import { DESIGN_TYPES, type DesignExtension } from './designs';
import { normalizePaymentReference } from './payment-reference';

export { normalizePaymentReference, paymentConcept } from './payment-reference';

// ---- Pago con QR manual ----
// La tienda publica el QR de su banco; el cliente paga desde su app y sube el
// comprobante; la tienda lo revisa y marca el pedido como pagado.

export const paymentQrUploadSchema = z.strictObject({
  extension: z.enum(['png', 'jpg', 'jpeg', 'webp'], { error: 'Sube el QR como imagen PNG, JPG o WEBP' }),
});
export type PaymentQrUploadInput = z.infer<typeof paymentQrUploadSchema>;

export const updatePaymentSettingsSchema = z.strictObject({
  /** Ruta del QR en Storage (la que devolvió la subida) o null para quitarlo. */
  qrPath: z.string().max(200).nullable(),
  /** Titular, banco, qué poner en la glosa… */
  instructions: optionalText(500),
});
export type UpdatePaymentSettingsInput = z.infer<typeof updatePaymentSettingsSchema>;

export interface PaymentSettingsDto {
  qrPath: string | null;
  /** URL pública de la imagen del QR. */
  qrUrl: string | null;
  instructions: string | null;
}

/** Subida del comprobante: imagen o PDF, como los diseños. */
export const paymentProofUploadSchema = z.strictObject({
  extension: z.enum(Object.keys(DESIGN_TYPES) as [DesignExtension, ...DesignExtension[]], {
    error: 'Sube una foto o captura (PNG, JPG o WEBP) o un PDF',
  }),
});
export type PaymentProofUploadInput = z.infer<typeof paymentProofUploadSchema>;

/** El n.º de transacción, obligatorio al enviar el comprobante y opcional al confirmar el pago. */
export const paymentReferenceSchema = z
  .string({ error: 'Escribe el n.º de transacción de tu comprobante' })
  .max(60, 'Máximo 60 caracteres')
  .transform(normalizePaymentReference)
  .refine((s) => s.length >= 4, 'Escribe el n.º de transacción completo, como sale en tu comprobante');

export const paymentProofSchema = z.strictObject({
  /** Ruta que devolvió la subida; solo vale una de la carpeta de este pedido. */
  path: z.string().max(200),
  /** N.º de transacción del banco: no puede repetirse en otro pedido de la tienda. */
  reference: paymentReferenceSchema,
});
export type PaymentProofInput = z.infer<typeof paymentProofSchema>;

/** Comprobante enviado, con URL firmada temporal para verlo. */
export interface PaymentProofDto {
  url: string | null;
  isImage: boolean;
  at: string;
}

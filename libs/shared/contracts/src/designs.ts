/*
 * Diseños que suben los clientes. Sin zod a propósito: las tiendas lo importan
 * desde @o-stores/contracts/designs sin cargar la validación en su paquete inicial.
 */

/**
 * El cliente sube su propio diseño al comprar. Pausado (Oscar, 2026-12-10): con `false` ni
 * el admin ni la tienda lo muestran y la API no da enlaces de subida.
 */
export const CUSTOMER_DESIGNS_ENABLED = false;

/** Tipos de archivo de diseño; el bucket order-files solo acepta estos. */
export const DESIGN_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
} as const;
export type DesignExtension = keyof typeof DESIGN_TYPES;
export const DESIGN_MAX_BYTES = 15 * 1024 * 1024;
/** Diseños por línea de pedido (uno por zona de estampado). */
export const DESIGN_MAX_FILES = 5;

export interface DesignUploadDto {
  /** Dónde quedará el archivo; se envía con el pedido. */
  path: string;
  /** URL firmada para subirlo con PUT, sin sesión. */
  signedUrl: string;
}

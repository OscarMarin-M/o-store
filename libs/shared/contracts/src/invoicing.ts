/**
 * Facturación (NIT o CI y razón social). Oculta por ahora (decisión de Oscar 2026-12-22):
 * las tiendas empiezan en el régimen simplificado y aún no emiten factura. Los datos
 * siguen en la base y en la API; al conectar la facturación del SIN, poner `true`.
 * Sin zod: lo importan las tiendas (`@o-stores/contracts/invoicing`).
 */
export const INVOICING_ENABLED = false;

import type { OrderStatus } from '@o-stores/contracts';

/** El texto del aviso vive en contracts: la API lo envía igual cuando la tienda tiene a Ota. */
export { statusMessage } from '@o-stores/contracts';

/** Qué se le avisa al cliente, en pocas palabras, para el botón. */
export const NOTIFY_LABELS: Partial<Record<OrderStatus, string>> = {
  paid: 'que recibiste el pago',
  preparing: 'que está en preparación',
  ready_for_pickup: 'que está listo para recoger',
  shipped: 'que lo enviaste',
  delivered: 'gracias por su compra',
  cancelled: 'que se canceló',
};

import { formatOrderNumber, type OrderDto, type OrderStatus } from '@o-stores/contracts';
import { formatMoney } from '../../core/money';

/**
 * Mensaje de WhatsApp para avisar al cliente de un paso de su pedido. Ya escrito
 * para no tener que redactarlo cada vez; la persona lo puede retocar antes de enviar.
 * null en los pasos que no se avisan (volver a pendiente).
 */
export function statusMessage(o: OrderDto, storeName: string): string | null {
  const name = o.customerName.trim().split(/\s+/)[0] ?? '';
  const n = formatOrderNumber(o.number);
  const hi = `Hola ${name}, te escribimos de ${storeName}.`;
  const messages: Partial<Record<OrderStatus, string>> = {
    paid: `${hi} Recibimos el pago de tu pedido ${n} (${formatMoney(o.total, 'BOB')}). Te avisamos cuando esté listo.`,
    preparing: `${hi} Tu pedido ${n} ya está en preparación. Te avisamos cuando esté listo.`,
    ready_for_pickup: `${hi} Tu pedido ${n} está listo para recoger. ¿Cuándo te queda bien pasar?`,
    shipped: shipped(o, hi, n),
    delivered: `${hi} Gracias por tu compra. ¡Que disfrutes tu pedido ${n}!`,
    // El motivo es interno (queda en el historial); si se quiere contar, se añade en WhatsApp.
    cancelled: `${hi} Cancelamos tu pedido ${n}. Si fue un error, escríbenos y lo vemos.`,
  };
  return messages[o.status] ?? null;
}

function shipped(o: OrderDto, hi: string, n: string): string {
  const by = o.deliveryCarrier ? ` por ${o.deliveryCarrier}` : '';
  const to = o.deliveryCity ? ` a ${o.deliveryCity}` : '';
  const guide = o.shipmentReference ? ` La guía es ${o.shipmentReference}.` : '';
  const freight = o.deliveryCarrier ? ' El flete se paga al recogerlo.' : '';
  return `${hi} Enviamos tu pedido ${n}${by}${to}.${guide}${freight}`;
}

/** Qué se le avisa al cliente, en pocas palabras, para el botón. */
export const NOTIFY_LABELS: Partial<Record<OrderStatus, string>> = {
  paid: 'que recibiste el pago',
  preparing: 'que está en preparación',
  ready_for_pickup: 'que está listo para recoger',
  shipped: 'que lo enviaste',
  delivered: 'gracias por su compra',
  cancelled: 'que se canceló',
};

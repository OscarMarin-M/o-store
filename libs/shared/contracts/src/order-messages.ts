import { formatOrderNumber } from './order-number';
import type { OrderDto, OrderStatus } from './orders';

const bob = new Intl.NumberFormat('es-BO', { style: 'currency', currency: 'BOB' });

type MessageOrder = Pick<
  OrderDto,
  'customerName' | 'number' | 'status' | 'total' | 'deliveryCarrier' | 'deliveryCity' | 'shipmentReference'
>;

/**
 * Mensaje de WhatsApp para avisar al cliente de un paso de su pedido. Ya escrito
 * para no tener que redactarlo cada vez; la persona lo puede retocar antes de enviar.
 * null en los pasos que no se avisan (volver a pendiente). Lo usan el admin
 * («Avisar por WhatsApp») y la API (aviso automático con el asistente Ota).
 */
export function statusMessage(o: MessageOrder, storeName: string): string | null {
  const name = o.customerName.trim().split(/\s+/)[0] ?? '';
  const n = formatOrderNumber(o.number);
  const hi = `Hola ${name}, te escribimos de ${storeName}.`;
  const messages: Partial<Record<OrderStatus, string>> = {
    paid: `${hi} Recibimos el pago de tu pedido ${n} (${bob.format(o.total)}). Te avisamos cuando esté listo.`,
    preparing: `${hi} Tu pedido ${n} ya está en preparación. Te avisamos cuando esté listo.`,
    ready_for_pickup: `${hi} Tu pedido ${n} está listo para recoger. ¿Cuándo te queda bien pasar?`,
    shipped: shipped(o, hi, n),
    delivered: `${hi} Gracias por tu compra. ¡Que disfrutes tu pedido ${n}!`,
    // El motivo es interno (queda en el historial); si se quiere contar, se añade en WhatsApp.
    cancelled: `${hi} Cancelamos tu pedido ${n}. Si fue un error, escríbenos y lo vemos.`,
  };
  return messages[o.status] ?? null;
}

function shipped(o: MessageOrder, hi: string, n: string): string {
  const by = o.deliveryCarrier ? ` por ${o.deliveryCarrier}` : '';
  const to = o.deliveryCity ? ` a ${o.deliveryCity}` : '';
  const guide = o.shipmentReference ? ` La guía es ${o.shipmentReference}.` : '';
  const freight = o.deliveryCarrier ? ' El flete se paga al recogerlo.' : '';
  return `${hi} Enviamos tu pedido ${n}${by}${to}.${guide}${freight}`;
}

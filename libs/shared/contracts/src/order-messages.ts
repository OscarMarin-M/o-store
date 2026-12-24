import { formatOrderNumber } from './order-number';
import type { OrderDto, OrderStatus } from './orders';

const bob = new Intl.NumberFormat('es-BO', { style: 'currency', currency: 'BOB' });
/** «Bs 120,00», para textos que arma la API. */
export const bobText = (amount: number): string => bob.format(amount);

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

const LA_PAZ = 'America/La_Paz';
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: LA_PAZ });
const dayName = new Intl.DateTimeFormat('es-BO', { timeZone: LA_PAZ, weekday: 'long', day: 'numeric' });
const clock = new Intl.DateTimeFormat('es-BO', { timeZone: LA_PAZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** «hoy a las 18:40», «mañana a las 09:00» o «el sábado 26 a las 18:40», en hora de La Paz. */
export function deadlineText(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const day = dayKey.format(at);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const when = day === dayKey.format(now) ? 'hoy' : day === dayKey.format(tomorrow) ? 'mañana' : `el ${dayName.format(at).replace(',', '')}`;
  return `${when} a las ${clock.format(at)}`;
}

/**
 * Recordatorio para un pedido de la tienda que se cancela solo si no se paga. No lleva
 * el enlace privado del pedido: la API solo guarda su huella y no puede volver a armarlo.
 */
export function paymentReminder(
  o: Pick<OrderDto, 'customerName' | 'number' | 'total'> & { expiresAt: string },
  storeName: string,
  now = new Date(),
): string {
  const name = o.customerName.trim().split(/\s+/)[0] ?? '';
  return (
    `Hola ${name}, te escribimos de ${storeName}. Tu pedido ${formatOrderNumber(o.number)} (${bob.format(o.total)}) ` +
    `está apartado hasta ${deadlineText(o.expiresAt, now)}. Si ya pagaste, sube tu comprobante en la página de tu pedido. ` +
    'Si necesitas más tiempo o tienes alguna duda, respóndenos por aquí.'
  );
}

function shipped(o: MessageOrder, hi: string, n: string): string {
  const by = o.deliveryCarrier ? ` por ${o.deliveryCarrier}` : '';
  const to = o.deliveryCity ? ` a ${o.deliveryCity}` : '';
  const guide = o.shipmentReference ? ` La guía es ${o.shipmentReference}.` : '';
  const freight = o.deliveryCarrier ? ' El flete se paga al recogerlo.' : '';
  return `${hi} Enviamos tu pedido ${n}${by}${to}.${guide}${freight}`;
}

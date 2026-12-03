import type { OrderStatus } from '@o-stores/contracts';

/** Cómo llama el cliente a cada estado (el admin usa sus propios nombres). */
export const CUSTOMER_STATUS: Record<OrderStatus, string> = {
  pending_payment: 'Recibido, falta el pago',
  paid: 'Pagado',
  preparing: 'En preparación',
  ready_for_pickup: 'Listo para recoger',
  shipped: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

const dateTime = new Intl.DateTimeFormat('es-BO', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/La_Paz',
});

const day = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', timeZone: 'America/La_Paz' });
const dayYear = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/La_Paz' });
const year = new Intl.DateTimeFormat('es-BO', { year: 'numeric', timeZone: 'America/La_Paz' });

/** «3 de diciembre, 14:20» en hora de La Paz. */
export const formatWhen = (iso: string) => dateTime.format(new Date(iso));
/** «3 de diciembre»; con el año solo si no es el actual. */
export const formatDay = (iso: string) => {
  const d = new Date(iso);
  return year.format(d) === year.format(new Date()) ? day.format(d) : dayYear.format(d);
};

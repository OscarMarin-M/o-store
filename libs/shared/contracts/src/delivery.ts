import { z } from 'zod';
import type { OtaDeliveryMethodDto } from './assistant';
import { optionalText } from './customers';
import type { DeliveryType } from './orders';

const money = z
  .number({ error: 'Escribe un importe, por ejemplo 15 o 12,50' })
  .min(0, 'No puede ser negativo')
  .max(99_999.99)
  .multipleOf(0.01, 'Máximo dos decimales');

export const deliveryZoneInputSchema = z.strictObject({
  /** Al editar, la zona que ya existía; sin id = zona nueva. */
  id: z.uuid().optional(),
  name: z.string().trim().min(1, 'Escribe el nombre de la zona').max(60),
  price: money,
});
export type DeliveryZoneInput = z.infer<typeof deliveryZoneInputSchema>;

export const deliveryMethodInputSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Escribe el nombre').max(80),
    type: z.enum(['pickup', 'delivery']),
    description: optionalText(300),
    pickupAddress: optionalText(300),
    /** Precio sin zonas; con zonas, cada zona tiene el suyo. */
    price: money.default(0),
    /** Envío gratis desde este subtotal; null = nunca. */
    freeFrom: money.positive('Debe ser mayor que 0').nullable().default(null),
    asksCity: z.boolean().default(false),
    /** Encomienda: el cliente elige la empresa de transporte y paga el flete al recoger. */
    asksCarrier: z.boolean().default(false),
    active: z.boolean().default(true),
    zones: z.array(deliveryZoneInputSchema).max(30, 'Máximo 30 zonas').default([]),
  })
  .superRefine((m, ctx) => {
    if (m.type === 'pickup' && !m.pickupAddress) {
      ctx.addIssue({ code: 'custom', path: ['pickupAddress'], message: 'Escribe dónde se recoge' });
    }
    const names = m.zones.map((z) => z.name.toLowerCase());
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i) {
        ctx.addIssue({ code: 'custom', path: ['zones', i, 'name'], message: 'Esta zona está repetida' });
      }
    });
  });
export type DeliveryMethodInput = z.infer<typeof deliveryMethodInputSchema>;

export const reorderDeliveryMethodsSchema = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(100),
});

/** Departamentos de Bolivia, para elegir el destino de una encomienda. */
export const BOLIVIA_DEPARTMENTS = [
  'La Paz',
  'Cochabamba',
  'Santa Cruz',
  'Oruro',
  'Potosí',
  'Chuquisaca',
  'Tarija',
  'Beni',
  'Pando',
] as const;

export interface DeliveryZoneDto {
  id: string;
  name: string;
  price: number;
}

/** Ota lee las formas de entrega: `extends` hace que no compile si falta algo que necesita. */
export interface DeliveryMethodDto extends OtaDeliveryMethodDto {
  id: string;
  name: string;
  type: DeliveryType;
  description: string | null;
  pickupAddress: string | null;
  price: number;
  freeFrom: number | null;
  asksCity: boolean;
  asksCarrier: boolean;
  active: boolean;
  position: number;
  zones: DeliveryZoneDto[];
}

/**
 * Aviso cuando falta `deliveryAddress`. En una encomienda ese dato no es una
 * dirección, sino quién recoge en la terminal: pedir «la dirección» confunde.
 */
export function missingAddressText(asksCarrier: boolean): string {
  return asksCarrier ? 'Escribe quién recoge la encomienda' : 'Escribe la dirección de entrega';
}

/**
 * Costo de envío de un pedido, en BOB: el de la zona (o el de la forma si no
 * tiene zonas), y 0 si el subtotal alcanza el envío gratis. null = falta elegir
 * la zona. Lo usan la API (que es quien cobra) y las tiendas (para mostrarlo).
 */
export function deliveryCost(
  method: Pick<DeliveryMethodDto, 'type' | 'price' | 'freeFrom' | 'zones'>,
  zoneId: string | null,
  subtotal: number,
): number | null {
  if (method.type === 'pickup') return 0;
  let price = method.price;
  if (method.zones.length) {
    const zone = method.zones.find((z) => z.id === zoneId);
    if (!zone) return null;
    price = zone.price;
  }
  if (method.freeFrom !== null && subtotal >= method.freeFrom) return 0;
  return price;
}

import { BadRequestException } from '@nestjs/common';
import {
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  ORDER_VIEWS,
  canTransition,
  customerInputSchema,
  deadlineText,
  formatOrderNumber,
  orderInputSchema,
  orderStatusInputSchema,
  paymentReminder,
  whatsappNumber,
} from '@o-stores/contracts';
import { describe, expect, it } from 'vitest';
import { cents, orderTotals } from './order-money';

const PRODUCT = '7a1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const VARIANT = '8b2d3e4f-5061-4b7c-9d8e-0f1a2b3c4d5e';

describe('estados del pedido', () => {
  it('entregado y cancelado son finales', () => {
    expect(ORDER_TRANSITIONS.delivered).toEqual([]);
    expect(ORDER_TRANSITIONS.cancelled).toEqual([]);
  });

  it('todo estado no final se puede cancelar', () => {
    for (const status of ORDER_STATUSES) {
      if (status === 'delivered' || status === 'cancelled') continue;
      expect(ORDER_TRANSITIONS[status]).toContain('cancelled');
    }
  });

  it('listo para recoger solo con recojo y enviado solo con envío', () => {
    expect(canTransition({ status: 'paid', deliveryType: 'pickup' }, 'ready_for_pickup')).toBe(true);
    expect(canTransition({ status: 'paid', deliveryType: 'pickup' }, 'shipped')).toBe(false);
    expect(canTransition({ status: 'paid', deliveryType: 'delivery' }, 'shipped')).toBe(true);
    expect(canTransition({ status: 'paid', deliveryType: 'delivery' }, 'ready_for_pickup')).toBe(false);
  });

  it('no salta del pago pendiente a entregado', () => {
    expect(canTransition({ status: 'pending_payment', deliveryType: 'pickup' }, 'delivered')).toBe(false);
  });

  it('cada estado aparece en alguna vista además de "todos"', () => {
    const views = Object.entries(ORDER_VIEWS).filter(([k]) => k !== 'all' && k !== 'open');
    for (const status of ORDER_STATUSES) {
      expect(views.some(([, list]) => (list as readonly string[]).includes(status))).toBe(true);
    }
  });

  it('pasar a pagado exige el método de pago', () => {
    expect(orderStatusInputSchema.safeParse({ status: 'paid', version: 1 }).success).toBe(false);
    expect(orderStatusInputSchema.safeParse({ status: 'paid', version: 1, paymentMethod: 'qr' }).success).toBe(true);
  });
});

describe('importes', () => {
  it('suma en centavos sin errores de redondeo', () => {
    expect(cents(0.1) + cents(0.2)).toBe(30);
    expect(cents('19.99')).toBe(1999);
    expect(orderTotals(cents(0.1) + cents(0.2), { discount: 0, deliveryCost: 0 }).total).toBe(0.3);
  });

  it('total = subtotal − descuento + envío', () => {
    expect(orderTotals(15000, { discount: 20, deliveryCost: 15.5 })).toEqual({
      subtotal: 150,
      discount: 20,
      deliveryCost: 15.5,
      total: 145.5,
    });
  });

  it('el descuento no puede superar el subtotal', () => {
    expect(() => orderTotals(1000, { discount: 10.01, deliveryCost: 0 })).toThrow(BadRequestException);
  });
});

describe('entrada de pedido', () => {
  const base = {
    customerName: 'Ana Pérez',
    items: [{ productId: PRODUCT, variantId: VARIANT, quantity: 2 }],
  };

  it('aplica valores por defecto y limpia textos vacíos', () => {
    const order = orderInputSchema.parse({ ...base, customerPhone: '  ', billingDocument: ' 1234567-1b ' });
    expect(order).toMatchObject({
      customerPhone: null,
      billingDocument: '1234567-1B',
      deliveryType: 'pickup',
      deliveryCost: 0,
      discount: 0,
      paymentMethod: null,
    });
    expect(order.items[0].notes).toBeNull();
  });

  it('el recordatorio de pago dice hasta cuándo, en hora de La Paz', () => {
    const now = new Date('2026-12-24T14:00:00Z');
    expect(deadlineText('2026-12-24T22:40:00Z', now)).toBe('hoy a las 18:40');
    // Las 02:00 UTC del 25 siguen siendo el 24 en La Paz.
    expect(deadlineText('2026-12-25T02:00:00Z', now)).toBe('hoy a las 22:00');
    expect(deadlineText('2026-12-25T13:00:00Z', now)).toBe('mañana a las 09:00');
    expect(deadlineText('2026-12-26T22:40:00Z', now)).toBe('el sábado 26 a las 18:40');
    const text = paymentReminder({ customerName: 'Ana Pérez', number: 42, total: 240, expiresAt: '2026-12-24T22:40:00Z' }, 'O-store', now);
    expect(text).toMatch(/^Hola Ana, te escribimos de O-store\. Tu pedido #0042 \(Bs.240,00\) está apartado hasta hoy a las 18:40\./);
  });

  it('el envío exige dirección', () => {
    const result = orderInputSchema.safeParse({ ...base, deliveryType: 'delivery' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['deliveryAddress']);
    // Con una forma de entrega decide la API, que sabe si pide dirección o quién recoge.
    const deliveryMethodId = '00000000-0000-4000-8000-000000000001';
    expect(orderInputSchema.safeParse({ ...base, deliveryType: 'delivery', deliveryMethodId }).success).toBe(true);
  });

  it('no acepta el mismo producto dos veces ni pedidos vacíos', () => {
    const twice = orderInputSchema.safeParse({ ...base, items: [...base.items, ...base.items] });
    expect(twice.error?.issues[0].path).toEqual(['items', 1]);
    expect(orderInputSchema.safeParse({ ...base, items: [] }).success).toBe(false);
  });

  it('valida teléfono y correo del cliente', () => {
    expect(customerInputSchema.safeParse({ name: 'Ana', phone: 'llámame' }).success).toBe(false);
    expect(customerInputSchema.parse({ name: 'Ana', email: ' ANA@Gmail.com ' }).email).toBe('ana@gmail.com');
  });
});

describe('formatos', () => {
  it('número de pedido con cuatro cifras', () => {
    expect(formatOrderNumber(7)).toBe('#0007');
    expect(formatOrderNumber(12345)).toBe('#12345');
  });

  it('WhatsApp añade el 591 a los móviles bolivianos', () => {
    expect(whatsappNumber('712 34 567')).toBe('59171234567');
    expect(whatsappNumber('+591 71234567')).toBe('59171234567');
    expect(whatsappNumber('2244')).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
});

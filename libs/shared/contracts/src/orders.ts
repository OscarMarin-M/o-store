import { z } from 'zod';
import { documentSchema, emailSchema, optionalText, phoneSchema } from './customers';
import { missingAddressText } from './delivery';
import { DESIGN_MAX_FILES, DESIGN_TYPES, type DesignExtension } from './designs';
import { listQuerySchema, type Page } from './lists';
import { paymentReferenceSchema, type PaymentProofDto } from './payments';
import type { AppliedPromotionDto } from './promotions';
import type { OrderReturnDto } from './returns';

// ---- Estados ----

/**
 * Recorrido de un pedido. Enviado y listo para recoger son alternativas según la
 * entrega; entregado y cancelado son finales.
 */
export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'preparing',
  'ready_for_pickup',
  'shipped',
  'delivered',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DELIVERY_TYPES = ['pickup', 'delivery'] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];

/**
 * Por dónde entró: el admin (a mano), la tienda online, el mostrador (Vender) o
 * WhatsApp (el cliente pagó con el enlace de carrito que le armó Ota).
 */
export const ORDER_CHANNELS = ['admin', 'online', 'counter', 'whatsapp'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];
export const ORDER_CHANNEL_LABELS: Record<OrderChannel, string> = {
  online: 'Tienda online',
  whatsapp: 'WhatsApp (Ota)',
  admin: 'Desde el admin',
  counter: 'Mostrador',
};

/**
 * Canales en los que compra el propio cliente en la tienda (Ota solo le arma el carrito).
 * Sus pedidos vencen si no se pagan; los que registra el equipo, no.
 */
export const STORE_CHANNELS = ['online', 'whatsapp'] as const satisfies readonly OrderChannel[];
export const isStoreChannel = (channel: OrderChannel): boolean => (STORE_CHANNELS as readonly OrderChannel[]).includes(channel);

/** Por dónde se hizo una acción (evento de pedido o movimiento de stock). */
export const ACTION_ORIGINS = ['online', 'whatsapp', 'admin', 'counter', 'system'] as const;
export type ActionOrigin = (typeof ACTION_ORIGINS)[number];
export const ACTION_ORIGIN_LABELS: Record<ActionOrigin, string> = {
  online: 'Tienda online',
  whatsapp: 'WhatsApp (Ota)',
  admin: 'Admin',
  counter: 'Mostrador',
  system: 'Automático',
};

export const PAYMENT_METHODS = ['qr', 'cash', 'transfer', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Pendiente de pago',
  paid: 'Pagado',
  preparing: 'En preparación',
  ready_for_pickup: 'Listo para recoger',
  shipped: 'Enviado',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

export const DELIVERY_TYPE_LABELS: Record<DeliveryType, string> = {
  pickup: 'Recojo en tienda',
  delivery: 'Envío',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  qr: 'QR',
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
  other: 'Otro',
};

/**
 * A qué estados se puede pasar desde cada uno. Incluye un paso atrás para corregir
 * un clic equivocado (pagado → pendiente de pago); entregado y cancelado no se reabren.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['paid', 'cancelled'],
  paid: ['preparing', 'ready_for_pickup', 'shipped', 'delivered', 'pending_payment', 'cancelled'],
  preparing: ['ready_for_pickup', 'shipped', 'delivered', 'paid', 'cancelled'],
  ready_for_pickup: ['delivered', 'preparing', 'cancelled'],
  shipped: ['delivered', 'preparing', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export const FINAL_STATUSES: readonly OrderStatus[] = ['delivered', 'cancelled'];

/** ¿Se puede pasar a `to`? Listo para recoger solo con recojo y enviado solo con envío. */
export function canTransition(
  order: { status: OrderStatus; deliveryType: DeliveryType },
  to: OrderStatus,
): boolean {
  if (!ORDER_TRANSITIONS[order.status].includes(to)) return false;
  if (to === 'ready_for_pickup') return order.deliveryType === 'pickup';
  if (to === 'shipped') return order.deliveryType === 'delivery';
  return true;
}

/**
 * Encomienda despachada: nuestra parte termina al entregarla a la empresa de transporte
 * (decisión de Oscar 2026-12-10). Ya no cuenta como «por entregar» ni como en curso;
 * se puede marcar como entregado si el cliente lo confirma. Las encomiendas son los
 * pedidos con empresa de transporte (`deliveryCarrier`).
 */
export function isCarrierDispatch(order: { status: OrderStatus; deliveryCarrier: string | null }): boolean {
  return order.status === 'shipped' && !!order.deliveryCarrier;
}

/** Vistas de la lista de pedidos: qué estados entran en cada una (más la regla de encomiendas, ver isCarrierDispatch). */
export const ORDER_VIEWS = {
  open: ['pending_payment', 'paid', 'preparing', 'ready_for_pickup', 'shipped'],
  /** De los sin pagar, los que se cancelan solos (ver `expiresAt`); el que vence antes, primero. */
  expiring: ['pending_payment'],
  to_collect: ['pending_payment'],
  to_prepare: ['paid', 'preparing'],
  to_deliver: ['ready_for_pickup', 'shipped'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
  all: ORDER_STATUSES,
} as const satisfies Record<string, readonly OrderStatus[]>;
export type OrderView = keyof typeof ORDER_VIEWS;
export const ORDER_VIEW_KEYS = Object.keys(ORDER_VIEWS) as [OrderView, ...OrderView[]];

// ---- Entrada ----

const money = z
  .number({ error: 'Escribe un importe, por ejemplo 20 o 15,50' })
  .min(0, 'No puede ser negativo')
  .max(9_999_999.99)
  .multipleOf(0.01, 'Máximo dos decimales');

// ---- Diseños del cliente (productos personalizables) ----

export const designUploadSchema = z.strictObject({
  extension: z.enum(Object.keys(DESIGN_TYPES) as [DesignExtension, ...DesignExtension[]], {
    error: 'Sube una imagen PNG, JPG o WEBP, o un PDF',
  }),
});
export type DesignUploadInput = z.infer<typeof designUploadSchema>;

export const designFileSchema = z.strictObject({
  /** Zona de estampado (front, back…) o null si el producto no las define. */
  area: z.string().trim().max(30).nullable().default(null),
  path: z.string().max(200),
  /** Nombre original, para reconocerlo. */
  name: z.string().trim().min(1).max(120),
});
export type DesignFile = z.infer<typeof designFileSchema>;

/** Un diseño en una respuesta: con URL firmada temporal para verlo o descargarlo. */
export interface DesignFileDto {
  area: string | null;
  name: string;
  url: string | null;
  /** Para mostrar miniatura (imágenes) o un icono (PDF). */
  isImage: boolean;
}

export const orderItemInputSchema = z.strictObject({
  productId: z.uuid(),
  /** Obligatoria si el producto tiene variantes. */
  variantId: z.uuid().nullable().default(null),
  quantity: z
    .number({ error: 'Escribe la cantidad' })
    .int('Debe ser un número entero')
    .min(1, 'Al menos 1')
    .max(999, 'Máximo 999'),
  /** Indicaciones de esta línea: diseño, nombre y número en la espalda… */
  notes: optionalText(500),
  /** Archivos de diseño subidos por el cliente. */
  designs: z.array(designFileSchema).max(DESIGN_MAX_FILES, `Máximo ${DESIGN_MAX_FILES} diseños por producto`).default([]),
});
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

const orderFields = {
  /** Cliente ya registrado; null al crear = se registra uno nuevo con estos datos. */
  customerId: z.uuid().nullable().default(null),
  customerName: z.string().trim().min(1, 'Escribe el nombre del cliente').max(120),
  customerPhone: phoneSchema,
  customerEmail: emailSchema,
  /** NIT o CI para la factura. */
  billingDocument: documentSchema,
  /** Razón social para la factura. */
  billingName: optionalText(160),
  deliveryType: z.enum(DELIVERY_TYPES).default('pickup'),
  /** Forma de entrega configurada en Entregas; manda sobre deliveryType. */
  deliveryMethodId: z.uuid().nullable().default(null),
  /** Obligatoria si la forma tiene zonas. */
  deliveryZoneId: z.uuid().nullable().default(null),
  deliveryCity: optionalText(80),
  /** Empresa de transporte de la encomienda. */
  deliveryCarrier: optionalText(80),
  /** Calle, número, zona y referencias. */
  deliveryAddress: optionalText(500),
  deliveryCost: money.default(0),
  /** Descuento en BOB sobre el subtotal. */
  discount: money.default(0),
  /** Lo que pidió el cliente; se le puede mostrar. */
  customerNote: optionalText(1000),
  /** Nota interna de la tienda. */
  notes: optionalText(1000),
};

function checkOrder(
  o: { deliveryType: DeliveryType; deliveryMethodId: string | null; deliveryAddress: string | null; items?: OrderItemInput[] },
  ctx: z.RefinementCtx,
): void {
  // Con una forma configurada lo comprueban la API y el formulario: solo ella sabe
  // si pide una dirección o quién recoge la encomienda.
  if (o.deliveryType === 'delivery' && !o.deliveryMethodId && !o.deliveryAddress) {
    ctx.addIssue({ code: 'custom', path: ['deliveryAddress'], message: missingAddressText(false) });
  }
  const seen = new Set<string>();
  o.items?.forEach((item, i) => {
    const key = `${item.productId}/${item.variantId ?? ''}`;
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: ['items', i], message: 'Este producto ya está en el pedido; cambia la cantidad' });
    }
    seen.add(key);
  });
}

export const orderInputSchema = z
  .strictObject({
    ...orderFields,
    items: z.array(orderItemInputSchema).min(1, 'Añade al menos un producto').max(100),
    /** Si ya pagó (venta en persona), el pedido nace pagado con este método. */
    paymentMethod: z.enum(PAYMENT_METHODS).nullable().default(null),
  })
  .superRefine(checkOrder);
export type OrderInput = z.infer<typeof orderInputSchema>;

/** Nombre del pedido de mostrador cuando no se apunta quién compró. */
export const COUNTER_CUSTOMER_NAME = 'Cliente de mostrador';

/**
 * Venta en mostrador («Vender»): pagada en el acto y entregada salvo que tenga
 * algo bajo pedido. El cliente es opcional; sin él no se crea ficha de cliente.
 */
export const counterSaleSchema = z
  .strictObject({
    items: z
      .array(orderItemInputSchema.pick({ productId: true, variantId: true, quantity: true }))
      .min(1, 'Añade al menos un producto')
      .max(100),
    paymentMethod: z.enum(PAYMENT_METHODS, { error: 'Elige cómo pagó' }),
    /** Descuento en BOB sobre el subtotal (una rebaja en el momento). */
    discount: money.default(0),
    customerId: z.uuid().nullable().default(null),
    customerName: optionalText(120),
    customerPhone: phoneSchema,
    notes: optionalText(1000),
  })
  .superRefine((o, ctx) => {
    const seen = new Set<string>();
    o.items.forEach((item, i) => {
      const key = `${item.productId}/${item.variantId ?? ''}`;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['items', i], message: 'Este producto ya está en la venta; cambia la cantidad' });
      seen.add(key);
    });
  });
export type CounterSaleInput = z.infer<typeof counterSaleSchema>;

export const orderUpdateSchema = z
  .strictObject({
    ...orderFields,
    /** Solo mientras espera el pago; si no se envía, los productos no cambian. */
    items: z.array(orderItemInputSchema).min(1, 'Añade al menos un producto').max(100).optional(),
    /** La versión que se editó: si otra persona guardó antes, la API responde 409. */
    version: z.number().int().min(1),
  })
  .superRefine(checkOrder);
export type OrderUpdateInput = z.infer<typeof orderUpdateSchema>;

export const orderStatusInputSchema = z
  .strictObject({
    status: z.enum(ORDER_STATUSES),
    version: z.number().int().min(1),
    /** Obligatorio al pasar a pagado. */
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    /** Queda en el historial (el motivo, si se cancela). */
    note: optionalText(500),
    /** Al marcar como enviado: número de guía o código de la encomienda. */
    shipmentReference: optionalText(80),
    /** Al confirmar el pago: n.º de transacción que se vio en el banco (si el cliente no lo dio o era otro). */
    paymentReference: paymentReferenceSchema.optional(),
    /** Al marcar como enviado: foto de la guía (ruta de `shipment-upload`) y mensaje para el cliente. */
    shipmentPhotoPath: z.string().max(200).nullable().optional(),
    shipmentNote: optionalText(500),
  })
  .superRefine((s, ctx) => {
    if (s.status === 'paid' && !s.paymentMethod) {
      ctx.addIssue({ code: 'custom', path: ['paymentMethod'], message: 'Elige cómo pagó' });
    }
  });
export type OrderStatusInput = z.infer<typeof orderStatusInputSchema>;

/** Corregir la guía de un pedido ya enviado: número, foto y mensaje para el cliente. */
export const orderShipmentInputSchema = z.strictObject({
  version: z.number().int().min(1),
  shipmentReference: optionalText(80),
  /** Ruta de la foto subida con `shipment-upload`; null la quita y sin el campo se conserva. */
  shipmentPhotoPath: z.string().max(200).nullable().optional(),
  shipmentNote: optionalText(500),
});
export type OrderShipmentInput = z.infer<typeof orderShipmentInputSchema>;

/** Subida de la foto de la guía: solo imágenes. */
export const shipmentPhotoUploadSchema = z.strictObject({
  extension: z.enum(['png', 'jpg', 'webp'], { error: 'Sube una foto de la guía (PNG, JPG o WEBP)' }),
});
export type ShipmentPhotoUploadInput = z.infer<typeof shipmentPhotoUploadSchema>;

export const orderNoteInputSchema = z.strictObject({
  message: z.string().trim().min(1, 'Escribe la nota').max(1000),
});
export type OrderNoteInput = z.infer<typeof orderNoteInputSchema>;

/** Horas que se le suman a un pedido sin pagar con «Dar 24 h más». */
export const HOLD_HOURS = 24;

export const ORDER_SORTS = ['createdAt', 'number', 'total'] as const;
export type OrderSort = (typeof ORDER_SORTS)[number];

export const orderListQuerySchema = listQuerySchema(ORDER_SORTS, {
  sort: 'createdAt',
  dir: 'desc',
}).extend({
  view: z.enum(ORDER_VIEW_KEYS).default('open'),
  customerId: z.uuid().optional(),
});
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export const sellableQuerySchema = z.object({
  q: z.string().trim().max(100).default(''),
  /** Solo las variantes de ese producto (Compras por lote trae todas sus tallas). */
  productId: z.uuid().optional(),
});
export type SellableQuery = z.infer<typeof sellableQuerySchema>;

// ---- Respuestas ----

export interface OrderListItemDto {
  id: string;
  number: number;
  status: OrderStatus;
  customerName: string;
  customerPhone: string | null;
  deliveryType: DeliveryType;
  deliveryCity: string | null;
  total: number;
  /** Unidades, sumando las cantidades. */
  itemCount: number;
  /** Espera el pago y el cliente ya subió el comprobante: hay que revisarlo. */
  proofToReview: boolean;
  /** Cuándo se cancela solo si no se paga; null si no vence. */
  expiresAt: string | null;
  /** Última vez que se le recordó el pago por WhatsApp. */
  remindedAt: string | null;
  createdAt: string;
}

export type OrderListDto = Page<OrderListItemDto>;

/** Pedidos que esperan algo del equipo: se muestran junto a «Pedidos» en el menú. */
export interface OrderAttentionDto {
  /** Esperan el pago y el cliente ya subió el comprobante. */
  toReview: number;
  /** Pagados o en preparación. */
  toPrepare: number;
  /** Hora de esta cuenta; se devuelve en `since` para pedir solo lo que pasó después. */
  checkedAt: string;
  /**
   * Lo que hicieron los clientes desde `since`, de lo más antiguo a lo más reciente. Puede
   * repetir algo ya entregado (se mira un poco hacia atrás para no perder nada): se
   * distingue por `id`.
   */
  news: OrderNewsDto[];
}

/** Un cliente hizo un pedido en la tienda o envió el comprobante de uno. */
export interface OrderNewsDto {
  /** Del evento del pedido. */
  id: string;
  kind: 'order' | 'proof';
  orderId: string;
  number: number;
  customerName: string;
  total: number;
}

export const orderAttentionQuerySchema = z.object({ since: z.iso.datetime().optional() });
export type OrderAttentionQuery = z.infer<typeof orderAttentionQuerySchema>;

export interface OrderItemDto {
  id: string;
  /** null si el producto o la variante ya no existen; el resto se copió al vender. */
  productId: string | null;
  variantId: string | null;
  code: string;
  name: string;
  /** "M / Negro"; null sin variante. */
  variantLabel: string | null;
  /** Precio unitario cobrado, en BOB. */
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  /** Precio del producto en su moneda al vender (si era USD, el de antes de convertir). */
  originalPrice: number;
  originalCurrency: 'BOB' | 'USD';
  /** Descontó stock (los productos bajo pedido no). */
  stockTracked: boolean;
  notes: string | null;
  designs: DesignFileDto[];
  coverUrl: string | null;
}

export const ORDER_EVENT_TYPES = ['created', 'status', 'updated', 'note', 'return'] as const;
export type OrderEventType = (typeof ORDER_EVENT_TYPES)[number];

export interface OrderEventDto {
  id: string;
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  message: string | null;
  actorEmail: string | null;
  origin: ActionOrigin;
  createdAt: string;
}

export interface OrderDto {
  id: string;
  number: number;
  status: OrderStatus;
  /** Sube con cada cambio; se devuelve al editar para detectar ediciones simultáneas. */
  version: number;
  channel: OrderChannel;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  billingDocument: string | null;
  billingName: string | null;
  deliveryType: DeliveryType;
  deliveryMethodId: string | null;
  /** Nombre de la forma y la zona al hacer el pedido. */
  deliveryMethodName: string | null;
  deliveryZoneName: string | null;
  deliveryCity: string | null;
  /** Empresa de transporte (encomienda); el flete se paga al recoger. */
  deliveryCarrier: string | null;
  /** Número de guía o código de la encomienda, al enviarla. */
  shipmentReference: string | null;
  /** Foto de la guía (URL firmada de una hora) y mensaje que ve el cliente. */
  shipmentPhotoUrl: string | null;
  shipmentNote: string | null;
  deliveryAddress: string | null;
  deliveryCost: number;
  subtotal: number;
  discount: number;
  /** Promociones aplicadas; su ahorro ya está en `discount`. */
  promotions: AppliedPromotionDto[];
  total: number;
  /** BOB por dólar usado si algún producto estaba en USD. */
  exchangeRate: number | null;
  paymentMethod: PaymentMethod | null;
  paidAt: string | null;
  /** Cuándo se cancela solo si no se paga; null si no vence. */
  expiresAt: string | null;
  /** Última vez que se le recordó el pago por WhatsApp. */
  remindedAt: string | null;
  /** Comprobante de pago que subió el cliente (pago con QR). */
  paymentProof: PaymentProofDto | null;
  /** N.º de transacción del banco (normalizado), del cliente o del equipo al confirmar. */
  paymentReference: string | null;
  customerNote: string | null;
  notes: string | null;
  items: OrderItemDto[];
  /** Cambios y devoluciones, del más antiguo al más reciente; no cambian el total del pedido. */
  returns: OrderReturnDto[];
  /** Historial, del más antiguo al más reciente. */
  events: OrderEventDto[];
  createdAt: string;
  updatedAt: string;
}

// ---- Compra en la tienda pública (cliente invitado o con cuenta) ----

export const checkoutInputSchema = z.strictObject({
  customerName: z.string().trim().min(1, 'Escribe tu nombre').max(120),
  /** Obligatorio: la tienda confirma el pedido por WhatsApp o llamada. */
  customerPhone: z.preprocess(
    (v) => (typeof v === 'string' ? v : v ?? ''),
    z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,19}$/, 'Escribe un teléfono. Ej.: 71234567'),
  ),
  customerEmail: emailSchema,
  billingDocument: documentSchema,
  billingName: optionalText(160),
  deliveryMethodId: z.uuid({ error: 'Elige cómo recibir tu pedido' }),
  deliveryZoneId: z.uuid().nullable().default(null),
  deliveryCity: optionalText(80),
  deliveryCarrier: optionalText(80),
  deliveryAddress: optionalText(500),
  customerNote: optionalText(1000),
  /** El carrito llegó por un enlace de Ota: la venta cuenta como WhatsApp. */
  origin: z.enum(['whatsapp']).optional(),
  /**
   * Clave de este intento de compra: 24 bytes al azar en base64url, creados por la tienda
   * (`checkout-attempt.ts`). Pasa a ser el enlace privado del pedido, así repetir el envío
   * tras un corte de red devuelve el mismo pedido en vez de crear otro.
   */
  attemptKey: z.string().regex(/^[A-Za-z0-9_-]{32}$/).optional(),
  /**
   * Descuento por promociones que vio el cliente. Si una terminó mientras compraba y le
   * saldría más caro, la API responde 409 en vez de cobrarle otro total.
   */
  expectedDiscount: money.optional(),
  items: z
    .array(orderItemInputSchema)
    .min(1, 'Tu carrito está vacío')
    .max(50, 'Máximo 50 productos distintos por pedido'),
});
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

/** Lo que el cliente ve de su pedido (sin notas internas ni datos del equipo). */
export interface PublicOrderDto {
  number: number;
  status: OrderStatus;
  customerName: string;
  deliveryType: DeliveryType;
  deliveryMethodName: string | null;
  deliveryZoneName: string | null;
  deliveryCity: string | null;
  deliveryCarrier: string | null;
  /** Número de guía o código de la encomienda, cuando ya se envió. */
  shipmentReference: string | null;
  /** Foto de la guía (URL firmada de una hora) y mensaje de la tienda sobre el envío. */
  shipmentPhotoUrl: string | null;
  shipmentNote: string | null;
  deliveryAddress: string | null;
  items: {
    name: string;
    variantLabel: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    notes: string | null;
    designs: DesignFileDto[];
    coverUrl: string | null;
  }[];
  subtotal: number;
  discount: number;
  /** Promociones aplicadas; su ahorro ya está en `discount`. */
  promotions: AppliedPromotionDto[];
  deliveryCost: number;
  total: number;
  paidAt: string | null;
  /** QR e instrucciones para pagar; solo mientras espera el pago y si la tienda tiene QR. */
  payment: { qrUrl: string; instructions: string | null } | null;
  /** Comprobante enviado por el cliente. */
  proof: PaymentProofDto | null;
  /** N.º de transacción que escribió el cliente con su comprobante. */
  paymentReference: string | null;
  /** Hasta cuándo se guarda sin pagar; null si ya se pagó, envió comprobante o la tienda no lo vence. */
  expiresAt: string | null;
  /** Cambios de estado, del más antiguo al más reciente. */
  history: { status: OrderStatus; at: string }[];
  createdAt: string;
}

/** «Mis pedidos» de un invitado: los enlaces privados guardados en su navegador. */
export const orderLookupSchema = z.strictObject({
  tokens: z.array(z.string().min(16).max(64)).min(1).max(20),
});
export type OrderLookupInput = z.infer<typeof orderLookupSchema>;

/** Resumen de un pedido para la lista «Mis pedidos». */
export interface OrderSummaryDto {
  /** El enlace privado con el que se pidió (para abrir el pedido). */
  token: string;
  number: number;
  status: OrderStatus;
  total: number;
  /** Unidades, sumando las cantidades. */
  itemCount: number;
  /** Foto del primer producto. */
  coverUrl: string | null;
  /** El cliente ya subió el comprobante y espera la revisión. */
  proofSent: boolean;
  /** Hasta cuándo se guarda sin pagar (null si no vence). */
  expiresAt: string | null;
  createdAt: string;
}

export interface CheckoutResultDto {
  order: PublicOrderDto;
  /** Enlace privado del pedido: solo se entrega aquí, la API guarda su huella. */
  accessToken: string;
}

/** Lo que se puede vender: un producto sin variantes o una de sus variantes. */
export interface SellableDto {
  productId: string;
  variantId: string | null;
  code: string;
  name: string;
  variantLabel: string | null;
  price: number;
  currency: 'BOB' | 'USD';
  /** Precio en BOB al tipo del día. */
  priceBob: number;
  /** null = bajo pedido, sin límite. */
  stock: number | null;
  status: 'draft' | 'active';
  coverUrl: string | null;
}

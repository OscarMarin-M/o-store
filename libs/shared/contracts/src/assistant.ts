import { z } from 'zod';

/*
 * Contrato entre O-stores y Ota (whatsapp-assistant, repositorio y base aparte): todo lo que
 * viaja entre los dos se define SOLO aquí. El motor recibe una copia de este archivo con
 * `npm run ota:sync` (tools/ota/sincronizar.mjs); en el motor no se edita. Por eso solo
 * puede importar zod.
 * - El admin pide a la API un pase firmado (AssistantPassDto) y con él llama directo al motor.
 * - El motor llama a las rutas /integrations/stores/:storeId/* con su propio pase.
 */

export interface AssistantPassDto {
  /** Base de la API del asistente, p. ej. http://localhost:3100/api. */
  url: string;
  token: string;
  /** ISO; el admin pide otro un poco antes. */
  expiresAt: string;
}

/* ---------- Rutas de integración (las llama el asistente) ---------- */

export interface IntegrationInfoDto {
  name: string;
  /** Web de la tienda (dominio principal), null si no tiene. */
  url: string | null;
  facts: { label: string; value: string }[];
  /** Reglas de la tienda que Ota debe respetar. Viajan aquí para que cambiarlas no pida tocar el motor. */
  limits: {
    /** Unidades de un mismo producto por compra online, sumando tallas y colores. */
    unitsPerProduct: number;
  };
}

export interface IntegrationOrderDto {
  code: string;
  status: string;
  statusText: string;
  total: number;
  createdAt: string;
  shipmentReference: string | null;
  url: string | null;
}

export const cartLinkInputSchema = z.object({
  items: z
    .array(
      z.object({
        ref: z.string().trim().min(1).max(200),
        options: z.array(z.string().trim().max(80)).max(5),
        // Sin el tope de la tienda: si se pasa, la respuesta explica el motivo (limits.unitsPerProduct).
        quantity: z.number().int().min(1).max(1000),
      }),
    )
    .min(1)
    .max(10),
});
export type CartLinkInput = z.infer<typeof cartLinkInputSchema>;

export type CartLinkResultDto = { ok: true; url: string; summary: string } | { ok: false; error: string };

/* ---------- Catálogo público que lee Ota ---------- */

/*
 * Lo que Ota necesita de la API pública (`/public/stores/...`), que responde con más campos.
 * `storefront.ts` y `delivery.ts` comprueban al compilar que lo sigan teniendo.
 */

export interface OtaProductCardDto {
  slug: string;
  name: string;
  priceFrom: number;
  priceTo: number;
  compareAtBob: number | null;
  coverUrl: string | null;
  available: boolean;
}

export interface OtaProductDto {
  slug: string;
  code: string;
  name: string;
  description: string | null;
  images: string[];
  priceBob: number;
  compareAtBob: number | null;
  optionNames: string[];
  variants: { optionValues: string[]; priceBob: number; available: boolean; fewLeft: number | null }[];
  available: boolean;
  fewLeft: number | null;
  madeToOrder: boolean;
  details: { label: string; text: string }[];
}

export interface OtaDeliveryMethodDto {
  name: string;
  type: 'pickup' | 'delivery';
  description: string | null;
  pickupAddress: string | null;
  price: number;
  freeFrom: number | null;
}

/* ---------- Aviso de O-stores al motor ---------- */

/** Un pedido cambió de estado (`POST /api/events/ostores`). */
export const ostoresEventSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal('order.status_changed'),
  order: z.object({
    /** Id y versión del pedido: el admin pregunta por ellos si Ota avisó. */
    id: z.string().max(60).optional(),
    version: z.number().int().optional(),
    code: z.string().max(60),
    status: z.string().max(40),
    statusText: z.string().max(80),
    /** Mensaje listo para el cliente (el mismo que ofrece «Avisar por WhatsApp»). */
    message: z.string().max(2000),
    customerName: z.string().max(200).nullable(),
    customerPhone: z.string().max(40).nullable(),
  }),
});
export type OStoresEvent = z.infer<typeof ostoresEventSchema>;

/* ---------- Panel del admin (rutas /business del motor) ---------- */

export const BOT_MODES = ['off', 'suggest', 'auto'] as const;
export type BotMode = (typeof BOT_MODES)[number];
export const AI_PROVIDERS = ['rules', 'anthropic', 'gemini', 'openai-compatible'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

const httpUrl = z.string().trim().url().max(500);
const textOrNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable();

export const aiConfigSchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('rules') }),
  z.object({ provider: z.literal('anthropic'), model: z.string().trim().max(80).optional() }),
  z.object({ provider: z.literal('gemini'), model: z.string().trim().max(80).optional() }),
  z.object({
    provider: z.literal('openai-compatible'),
    model: z.string().trim().min(1).max(120),
    baseUrl: httpUrl.optional(),
  }),
]);
export type AiConfigDto = z.infer<typeof aiConfigSchema>;

export const dataSourceConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ostores') }),
  z.object({ type: z.literal('demo') }),
  z.object({
    type: z.literal('sheets'),
    /** Enlaces CSV publicados (Archivo › Compartir › Publicar en la web) de cada pestaña. */
    productsCsvUrl: httpUrl,
    faqsCsvUrl: httpUrl.optional(),
    infoCsvUrl: httpUrl.optional(),
    deliveryCsvUrl: httpUrl.optional(),
  }),
]);
export type DataSourceConfigDto = z.infer<typeof dataSourceConfigSchema>;

export const templateRefSchema = z.object({
  name: z.string().trim().regex(/^[a-z0-9_]+$/, 'Solo minúsculas, números y _').max(512),
  language: z.string().trim().min(2).max(10).default('es'),
});

export const updateBusinessSchema = z
  .object({
    mode: z.enum(BOT_MODES),
    botName: z.string().trim().min(1).max(40),
    instructions: textOrNull(2000),
    greeting: textOrNull(500),
    handoffMessage: textOrNull(300),
    ai: aiConfigSchema,
    dataSource: dataSourceConfigSchema,
    templates: z.object({ orderStatus: templateRefSchema.nullable().optional() }),
  })
  .partial();
/** Lo que envía el admin; `UpdateBusinessInput` es lo mismo ya validado por el motor. */
export type UpdateBusinessDto = z.input<typeof updateBusinessSchema>;
export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;

const metaId = z.string().trim().regex(/^\d{6,30}$/, 'Debe ser el número largo que muestra Meta');
/** Conexión con Meta. El token solo se escribe: nunca vuelve al navegador. */
export const channelInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('simulator') }),
  z.object({
    type: z.literal('meta'),
    phoneNumberId: metaId,
    wabaId: metaId.optional(),
    /** Vacío = conservar el guardado. */
    accessToken: z.string().trim().max(1000).optional(),
  }),
]);
export type ChannelInputDto = z.input<typeof channelInputSchema>;
export type ChannelInput = z.infer<typeof channelInputSchema>;

export interface BusinessDto {
  id: string;
  storeId: string | null;
  name: string;
  mode: BotMode;
  botName: string;
  instructions: string | null;
  greeting: string | null;
  handoffMessage: string | null;
  ai: AiConfigDto;
  dataSource: DataSourceConfigDto;
  channel: {
    type: 'simulator' | 'meta';
    phoneNumberId: string | null;
    wabaId: string | null;
    displayPhone: string | null;
    hasAccessToken: boolean;
  };
  templates: { orderStatus?: { name: string; language: string } | null };
  /** Datos para configurar el webhook en Meta. */
  webhook: { url: string; verifyToken: string };
  /** Qué proveedores de IA tienen clave en el servidor. */
  providers: Record<AiProviderName, boolean>;
  /** El usuario puede cambiar la configuración (dueño o super_admin). */
  canConfigure: boolean;
}

export interface ConnectionCheckDto {
  channel: { ok: boolean; detail: string };
  dataSource: { ok: boolean; detail: string };
  ai: { ok: boolean; detail: string };
}

export type ConversationStatus = 'bot' | 'human' | 'closed';

export interface ChatMessageDto {
  id: string;
  direction: 'in' | 'out';
  author: 'customer' | 'bot' | 'agent' | 'system';
  body: string;
  status: 'received' | 'suggested' | 'sent' | 'delivered' | 'read' | 'failed' | 'discarded' | 'note';
  error: string | null;
  toolCalls: { name: string; input: unknown; output: string }[] | null;
  /** Sale con el botón de WhatsApp para que el cliente comparta su número. */
  requestContact: boolean;
  usage: { provider: string; model: string; inputTokens: number; outputTokens: number } | null;
  createdAt: string;
}

/** Quien escribe por WhatsApp. Con nombre de usuario puede ocultar su teléfono: entonces `phone` es null. */
export interface ConversationContactDto {
  name: string | null;
  /** Solo dígitos, con código de país. */
  phone: string | null;
  /** Sin la arroba. */
  username: string | null;
}

export interface ConversationSummaryDto {
  id: string;
  contact: ConversationContactDto;
  channel: 'whatsapp' | 'simulator';
  status: ConversationStatus;
  needsAttention: boolean;
  unread: number;
  lastMessageAt: string;
  lastMessage: { body: string; author: ChatMessageDto['author']; status: ChatMessageDto['status'] } | null;
  /** Dentro de las 24 h desde el último mensaje del cliente: se puede escribir libre. */
  windowOpen: boolean;
}

export interface ConversationDetailDto extends ConversationSummaryDto {
  messages: ChatMessageDto[];
}

export interface InboxSummaryDto {
  attention: number;
  unread: number;
}

export const CONVERSATION_FILTERS = ['attention', 'all', 'bot', 'human', 'closed'] as const;
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number];

export const CONVERSATION_FILTER_LABELS: Record<ConversationFilter, string> = {
  attention: 'Por atender',
  all: 'Todas',
  bot: 'Con Ota',
  human: 'Con una persona',
  closed: 'Cerradas',
};

export const BOT_MODE_INFO: Record<BotMode, { label: string; description: string }> = {
  off: { label: 'Apagado', description: 'Ota no contesta: todo llega a la bandeja para que respondas tú.' },
  suggest: {
    label: 'Sugiere',
    description: 'Ota prepara cada respuesta y tú la apruebas o la corriges antes de enviarla. Recomendado para empezar.',
  },
  auto: {
    label: 'Automático',
    description: 'Ota responde sola. Lo que no sabe o le piden pasar a una persona queda en «Por atender».',
  },
};

export const AI_PROVIDER_INFO: Record<AiProviderName, { label: string; description: string }> = {
  rules: { label: 'Sin IA (reglas)', description: 'Gratis. Entiende preguntas sencillas por palabras clave; lo demás lo pasa a una persona.' },
  anthropic: { label: 'Claude (Anthropic)', description: 'De pago por uso; Haiku cuesta céntimos por conversación. La opción para clientes reales.' },
  gemini: {
    label: 'Gemini (Google)',
    description: 'Tiene nivel gratuito con límites. En el nivel gratuito Google puede usar los mensajes para mejorar sus productos.',
  },
  'openai-compatible': { label: 'Otro (compatible con OpenAI)', description: 'Groq, OpenRouter u Ollama: modelos abiertos, algunos gratuitos.' },
};

export const DATA_SOURCE_INFO: Record<DataSourceConfigDto['type'], { label: string; description: string }> = {
  ostores: { label: 'Esta tienda (O-stores)', description: 'Productos publicados, entregas y pedidos de esta tienda.' },
  sheets: { label: 'Google Sheets', description: 'Para negocios sin O-stores: una hoja con productos, preguntas y datos.' },
  demo: { label: 'Datos de demostración', description: 'Una tienda ficticia para probar a Ota.' },
};

/** Si Ota avisó al cliente de un cambio de estado (`GET business/orders/:id/notice?version=`). */
export interface OrderNoticeDto {
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error: string | null;
  conversationId: string;
  createdAt: string;
}

// ---- Ota para el dueño: consultas por WhatsApp (solo lectura) ----
//
// El asistente llama a /integrations/stores/:storeId/owner/* con un pase de tipo
// «owner» que lleva el usuario vinculado (sub). O-stores comprueba en cada
// llamada que siga siendo dueño de esa tienda y que la opción esté activa. Los
// textos ya van en español para que el asistente no tenga que traducir estados.

export const OWNER_SALES_PERIODS = ['today', 'yesterday', 'last7', 'last30', 'this_month', 'last_month'] as const;
export type OwnerSalesPeriod = (typeof OWNER_SALES_PERIODS)[number];
export const OWNER_SALES_PERIOD_LABELS: Record<OwnerSalesPeriod, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  last7: 'Últimos 7 días',
  last30: 'Últimos 30 días',
  this_month: 'Este mes',
  last_month: 'Mes pasado',
};

export const ownerSalesQuerySchema = z.object({ period: z.enum(OWNER_SALES_PERIODS).default('today') });

export const OWNER_ORDER_VIEWS = ['open', 'to_collect', 'to_prepare', 'to_deliver', 'delivered', 'cancelled', 'all'] as const;
export type OwnerOrderView = (typeof OWNER_ORDER_VIEWS)[number];
export const ownerOrdersQuerySchema = z.object({
  view: z.enum(OWNER_ORDER_VIEWS).default('open'),
  q: z.string().trim().max(100).default(''),
});

export const ownerStockQuerySchema = z.object({ q: z.string().trim().max(100).default('') });

export interface OwnerAccessDto {
  storeName: string;
}

export interface OwnerMoneyDto {
  revenue: number;
  orders: number;
  units: number;
  averageOrder: number;
}

export interface OwnerSalesDto {
  period: OwnerSalesPeriod;
  periodText: string;
  /** AAAA-MM-DD, días de La Paz. */
  from: string;
  to: string;
  totals: OwnerMoneyDto;
  /** Mismo número de días justo antes. */
  previous: OwnerMoneyDto;
  topProducts: { name: string; units: number; revenue: number }[];
  /** «Tienda online», «Mostrador»… */
  byChannel: { label: string; orders: number; revenue: number }[];
  byPayment: { label: string; orders: number; revenue: number }[];
}

export interface OwnerOrderSummaryDto {
  /** #0042 */
  code: string;
  statusText: string;
  customerName: string;
  total: number;
  units: number;
  /** El cliente subió el comprobante y falta revisarlo. */
  proofToReview: boolean;
  createdAt: string;
}

export interface OwnerOrderListDto {
  viewText: string;
  total: number;
  /** Los 10 más recientes. */
  items: OwnerOrderSummaryDto[];
}

export interface OwnerOrderDto extends OwnerOrderSummaryDto {
  customerPhone: string | null;
  channelText: string;
  deliveryText: string;
  shipmentReference: string | null;
  paymentText: string | null;
  paidAt: string | null;
  subtotal: number;
  discount: number;
  deliveryCost: number;
  customerNote: string | null;
  items: { name: string; quantity: number; lineTotal: number; madeToOrder: boolean }[];
  /** Últimos cambios, del más reciente al más antiguo. */
  history: { at: string; text: string }[];
}

export interface OwnerOverviewDto {
  /** Lo que espera al equipo. */
  attention: { toReview: number; toPrepare: number; toDeliver: number; expiringSoon: number };
  today: OwnerMoneyDto;
  last7: OwnerMoneyDto;
  previous7: OwnerMoneyDto;
  lowStock: { name: string; stock: number }[];
  lowStockTotal: number;
  recentOrders: OwnerOrderSummaryDto[];
}

export interface OwnerStockItemDto {
  /** Nombre con la variante: «Polera Cóndor, M / Negro». */
  name: string;
  code: string;
  /** null = bajo pedido, sin stock. */
  stock: number | null;
  priceBob: number;
  published: boolean;
}

// Panel «Ota para ti».

export interface OwnerLinkDto {
  id: string;
  /** Solo dígitos, con código de país; null si el dueño oculta su número. */
  phone: string | null;
  /** Nombre de usuario de WhatsApp, sin la arroba. */
  username: string | null;
  /** Lo vinculó quien mira el panel. */
  mine: boolean;
  linkedAt: string;
}

export interface OwnerPanelDto {
  /** false si Ota no usa O-stores como fuente (sin ventas ni pedidos que consultar). */
  available: boolean;
  links: OwnerLinkDto[];
  /** Hay un código vigente pedido por quien mira. */
  pendingCodeExpiresAt: string | null;
}

export interface OwnerLinkCodeDto {
  code: string;
  expiresAt: string;
  /** Lo que hay que enviar por WhatsApp. */
  command: string;
}

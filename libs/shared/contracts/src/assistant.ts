import { z } from 'zod';

/*
 * Integración con Ota (whatsapp-assistant, repositorio y base aparte).
 * - El admin pide a la API un pase firmado (AssistantPassDto) y con él llama
 *   directo al asistente. Los DTO de abajo son copia de los del asistente
 *   (whatsapp-assistant/src/contracts): si cambia uno, cambia el otro.
 * - El asistente llama a las rutas /integrations/stores/:storeId/* con su propio
 *   pase (catálogo ya es público).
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
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .min(1)
    .max(10),
});
export type CartLinkInput = z.infer<typeof cartLinkInputSchema>;

export type CartLinkResultDto = { ok: true; url: string; summary: string } | { ok: false; error: string };

/* ---------- Copia de los contratos del asistente ---------- */

export type BotMode = 'off' | 'suggest' | 'auto';
export type AiProviderName = 'rules' | 'anthropic' | 'gemini' | 'openai-compatible';

export type AiConfigDto =
  | { provider: 'rules' }
  | { provider: 'anthropic'; model?: string }
  | { provider: 'gemini'; model?: string }
  | { provider: 'openai-compatible'; model: string; baseUrl?: string };

export type DataSourceConfigDto =
  | { type: 'ostores' }
  | { type: 'demo' }
  | { type: 'sheets'; productsCsvUrl: string; faqsCsvUrl?: string; infoCsvUrl?: string; deliveryCsvUrl?: string };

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
  webhook: { url: string; verifyToken: string };
  providers: Record<AiProviderName, boolean>;
  canConfigure: boolean;
}

export interface UpdateBusinessDto {
  mode?: BotMode;
  botName?: string;
  instructions?: string | null;
  greeting?: string | null;
  handoffMessage?: string | null;
  ai?: AiConfigDto;
  dataSource?: DataSourceConfigDto;
  templates?: { orderStatus?: { name: string; language: string } | null };
}

export type ChannelInputDto =
  | { type: 'simulator' }
  | { type: 'meta'; phoneNumberId: string; wabaId?: string; accessToken?: string };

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
  usage: { provider: string; model: string; inputTokens: number; outputTokens: number } | null;
  createdAt: string;
}

export interface ConversationSummaryDto {
  id: string;
  contact: { name: string | null; phone: string };
  channel: 'whatsapp' | 'simulator';
  status: ConversationStatus;
  needsAttention: boolean;
  unread: number;
  lastMessageAt: string;
  lastMessage: { body: string; author: ChatMessageDto['author']; status: ChatMessageDto['status'] } | null;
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

// Panel «Ota para ti» (copia de whatsapp-assistant/src/contracts).

export interface OwnerLinkDto {
  id: string;
  /** Solo dígitos, con código de país. */
  phone: string;
  /** Lo vinculó quien mira el panel. */
  mine: boolean;
  linkedAt: string;
}

export interface OwnerPanelDto {
  /** false si Ota no usa O-stores como fuente (sin ventas ni pedidos que consultar). */
  available: boolean;
  links: OwnerLinkDto[];
  pendingCodeExpiresAt: string | null;
}

export interface OwnerLinkCodeDto {
  code: string;
  expiresAt: string;
  /** Lo que hay que enviar por WhatsApp. */
  command: string;
}

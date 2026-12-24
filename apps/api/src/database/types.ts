import type {
  ActionOrigin,
  AppliedPromotionDto,
  DesignFile,
  DeliveryType,
  ExpenseCategory,
  OrderChannel,
  OrderEventType,
  OrderStatus,
  PaymentMethod,
  ReturnCondition,
  Role,
  StockReason,
} from '@o-stores/contracts';
import type { Generated } from 'kysely';

// Tipos de las tablas tal como las ve Kysely. Los nombres van en camelCase:
// CamelCasePlugin los traduce a snake_case al generar el SQL.

export interface StoresTable {
  id: Generated<string>;
  slug: string;
  name: string;
  enabled: Generated<boolean>;
  modules: Generated<string[]>;
  features: Generated<string[]>;
  schemaName: string;
  dbUrl: string | null;
  logoPath: string | null;
  iconPath: string | null;
  tagline: string | null;
  instagram: string | null;
  tiktok: string | null;
  whatsapp: string | null;
  colorPrimary: Generated<string>;
  colorAccent: Generated<string>;
  colorBackground: Generated<string>;
  theme: Generated<Record<string, unknown>>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface StoreDomainsTable {
  id: Generated<string>;
  storeId: string;
  domain: string;
  isPrimary: Generated<boolean>;
  verified: Generated<boolean>;
  createdAt: Generated<Date>;
}

export interface MembershipsTable {
  id: Generated<string>;
  userId: string;
  storeId: string | null;
  role: Role;
  createdAt: Generated<Date>;
}

/** Plan de una tienda (migración platform 0007). Las fechas se leen con to_char. */
export interface StorePlansTable {
  storeId: string;
  name: string;
  monthlyAmount: string | number;
  paidUntil: string;
  updatedAt: Generated<Date>;
}

export interface StorePaymentsTable {
  id: Generated<string>;
  storeId: string;
  amount: string | number;
  paidOn: string;
  previousUntil: string;
  paidUntil: string;
  reference: string | null;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: Generated<Date>;
}

/** Tabla de Supabase Auth; solo lectura desde la API. */
export interface AuthUsersTable {
  id: string;
  email: string | null;
  lastSignInAt: Date | null;
}

export interface DB {
  'platform.stores': StoresTable;
  'platform.storeDomains': StoreDomainsTable;
  'platform.memberships': MembershipsTable;
  'platform.storePlans': StorePlansTable;
  'platform.storePayments': StorePaymentsTable;
  'auth.users': AuthUsersTable;
}

// ---- Tablas de cada tienda (esquema tenant_<slug>, se usan con withSchema) ----

export interface SettingsTable {
  id: Generated<boolean>;
  currency: Generated<'BOB' | 'USD'>;
  productCodePrefix: Generated<string>;
  unpaidOrderHours: Generated<number | null>;
  paymentQrPath: string | null;
  paymentInstructions: string | null;
  updatedAt: Generated<Date>;
}

export interface CategoriesTable {
  id: Generated<string>;
  name: string;
  slug: string;
  parentId: string | null;
  position: Generated<number>;
  createdAt: Generated<Date>;
}

export interface ProductsTable {
  id: Generated<string>;
  code: string;
  name: string;
  slug: string;
  description: string | null;
  /** numeric: pg lo devuelve como texto. */
  price: string | number;
  /** «Precio antes» de una oferta, en la moneda del precio (migración 0011). */
  compareAtPrice: string | number | null;
  priceCurrency: Generated<'BOB' | 'USD'>;
  stock: Generated<number>;
  status: Generated<'draft' | 'active' | 'archived'>;
  categoryId: string | null;
  images: Generated<string[]>;
  /** jsonb: se escribe como JSON y pg lo devuelve como objeto. */
  imageValues: Generated<Record<string, string> | string>;
  optionNames: Generated<string[]>;
  madeToOrder: Generated<boolean>;
  attributes: Generated<Record<string, unknown>>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface ProductVariantsTable {
  id: Generated<string>;
  productId: string;
  code: string;
  optionValues: string[];
  price: string | number | null;
  stock: Generated<number>;
  position: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface CustomersTable {
  id: Generated<string>;
  userId: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  documentNumber: string | null;
  businessName: string | null;
  notes: string | null;
  addresses: Generated<unknown[]>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

type Money = string | number;

export interface OrdersTable {
  id: Generated<string>;
  number: Generated<number>;
  status: Generated<OrderStatus>;
  version: Generated<number>;
  channel: Generated<OrderChannel>;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  billingDocument: string | null;
  billingName: string | null;
  deliveryType: Generated<DeliveryType>;
  deliveryMethodId: string | null;
  deliveryMethodName: string | null;
  deliveryZoneName: string | null;
  accessTokenHash: string | null;
  paymentProofPath: string | null;
  paymentProofAt: Date | null;
  /** N.º de transacción del banco, normalizado (migración 0015). */
  paymentReference: string | null;
  paymentProofSha256: string | null;
  /** Rescate de pedidos sin pagar (migración 0016). */
  paymentRemindedAt: Date | null;
  holdUntil: Date | null;
  shipmentReference: string | null;
  shipmentPhotoPath: string | null;
  shipmentNote: string | null;
  deliveryCarrier: string | null;
  deliveryCity: string | null;
  deliveryAddress: string | null;
  deliveryCost: Generated<Money>;
  subtotal: Money;
  discount: Generated<Money>;
  /** AppliedPromotionDto[]; su suma ya está en `discount`. */
  promotions: Generated<AppliedPromotionDto[] | string>;
  total: Money;
  exchangeRate: Money | null;
  paymentMethod: PaymentMethod | null;
  paidAt: Date | null;
  customerNote: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface OrderItemsTable {
  id: Generated<string>;
  orderId: string;
  productId: string | null;
  variantId: string | null;
  code: string;
  name: string;
  variantLabel: string | null;
  unitPrice: Money;
  quantity: number;
  lineTotal: Money;
  originalPrice: Money;
  originalCurrency: 'BOB' | 'USD';
  stockTracked: Generated<boolean>;
  notes: string | null;
  /** jsonb: al escribir va como texto JSON. */
  designs: Generated<DesignFile[] | string>;
  position: Generated<number>;
}

export interface OrderEventsTable {
  id: Generated<string>;
  /** Orden de inserción (bigint como texto). */
  seq: Generated<string>;
  orderId: string;
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  message: string | null;
  actorId: string | null;
  actorEmail: string | null;
  origin: ActionOrigin;
  createdAt: Generated<Date>;
}

export interface StockMovementsTable {
  id: Generated<string>;
  seq: Generated<string>;
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  delta: number;
  stockAfter: number;
  reason: StockReason;
  orderId: string | null;
  note: string | null;
  createdBy: string | null;
  createdByEmail: string | null;
  origin: ActionOrigin;
  purchaseId: Generated<string | null>;
  /** Cambio o devolución que lo causó (migración 0017). */
  returnId: Generated<string | null>;
  createdAt: Generated<Date>;
}

/** Cambios y devoluciones (migración 0017). */
export interface OrderReturnsTable {
  id: Generated<string>;
  orderId: string;
  returnedTotal: Money;
  takenTotal: Money;
  difference: Money;
  paymentMethod: PaymentMethod | null;
  exchangeRate: Money | null;
  note: string | null;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: Generated<Date>;
}

export interface OrderReturnItemsTable {
  id: Generated<string>;
  returnId: string;
  kind: 'returned' | 'taken';
  orderItemId: string | null;
  takenItemId: string | null;
  condition: ReturnCondition | null;
  productId: string | null;
  variantId: string | null;
  code: string;
  name: string;
  variantLabel: string | null;
  unitPrice: Money;
  quantity: number;
  lineTotal: Money;
  stockTracked: boolean;
  position: number;
}

export interface PurchasesTable {
  id: Generated<string>;
  number: Generated<number>;
  purchasedOn: string;
  supplier: string | null;
  note: string | null;
  units: number;
  total: Money;
  sharedPerUnit: Money;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: Generated<Date>;
  cancelledAt: Date | null;
  cancelledByEmail: string | null;
}

export interface PurchaseItemsTable {
  id: Generated<string>;
  purchaseId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantLabel: string | null;
  quantity: number;
  baseCost: Money;
  unitCost: Money;
  position: number;
}

export interface PurchaseCostsTable {
  id: Generated<string>;
  purchaseId: string;
  concept: string;
  amount: Money;
  perUnit: boolean;
  position: number;
}

export interface ExpensesTable {
  id: Generated<string>;
  /** AAAA-MM-DD (se lee con to_char). */
  spentOn: string;
  category: ExpenseCategory;
  detail: string | null;
  amount: Money;
  monthly: Generated<boolean>;
  copiedFrom: string | null;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface PromotionsTable {
  id: Generated<string>;
  name: string;
  price: Money;
  /** Días AAAA-MM-DD (se leen con to_char). */
  startsOn: string | null;
  endsOn: string | null;
  active: Generated<boolean>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface PromotionGroupsTable {
  id: Generated<string>;
  promotionId: string;
  quantity: number;
  scope: 'all' | 'selected';
  position: Generated<number>;
}

/** Un producto o una categoría de un grupo (uno de los dos). */
export interface PromotionTargetsTable {
  id: Generated<string>;
  groupId: string;
  productId: string | null;
  categoryId: string | null;
}

export interface DeliveryMethodsTable {
  id: Generated<string>;
  name: string;
  type: DeliveryType;
  description: string | null;
  pickupAddress: string | null;
  price: Generated<Money>;
  freeFrom: Money | null;
  asksCity: Generated<boolean>;
  asksCarrier: Generated<boolean>;
  active: Generated<boolean>;
  position: Generated<number>;
  createdAt: Generated<Date>;
  updatedAt: Generated<Date>;
}

export interface DeliveryZonesTable {
  id: Generated<string>;
  methodId: string;
  name: string;
  price: Money;
  position: Generated<number>;
}

export interface TenantDB {
  settings: SettingsTable;
  categories: CategoriesTable;
  products: ProductsTable;
  productVariants: ProductVariantsTable;
  customers: CustomersTable;
  orders: OrdersTable;
  orderItems: OrderItemsTable;
  orderEvents: OrderEventsTable;
  orderReturns: OrderReturnsTable;
  orderReturnItems: OrderReturnItemsTable;
  deliveryMethods: DeliveryMethodsTable;
  expenses: ExpensesTable;
  promotions: PromotionsTable;
  promotionGroups: PromotionGroupsTable;
  promotionTargets: PromotionTargetsTable;
  deliveryZones: DeliveryZonesTable;
  stockMovements: StockMovementsTable;
  purchases: PurchasesTable;
  purchaseItems: PurchaseItemsTable;
  purchaseCosts: PurchaseCostsTable;
}

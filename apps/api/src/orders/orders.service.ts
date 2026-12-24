import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import {
  COUNTER_CUSTOMER_NAME,
  HOLD_HOURS,
  type CounterSaleInput,
  MAX_UNITS_PER_PRODUCT,
  ORDER_VIEWS,
  STORE_CHANNELS,
  canTransition,
  lineOverLimit,
  ORDER_STATUS_LABELS,
  deliveryCost,
  fieldError,
  missingAddressText,
  type CheckoutInput,
  type CheckoutResultDto,
  type DesignExtension,
  type DesignFile,
  type DesignUploadDto,
  type DeliveryType,
  type OrderDto,
  type OrderInput,
  type OrderItemInput,
  type OrderListDto,
  type OrderListQuery,
  type OrderNoteInput,
  type ActionOrigin,
  type OrderStatus,
  type OrderShipmentInput,
  type OrderStatusInput,
  type OrderUpdateInput,
  type OrderAttentionDto,
  type OrderSummaryDto,
  type PaymentProofDto,
  type PublicOrderDto,
  type SellableDto,
  photoAt,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type Selectable } from 'kysely';
import { AssistantNotifier } from '../assistant/assistant-notifier.service';
import type { AuthUser } from '../auth/auth.types';
import { recordStock, type StockChange } from '../inventory/stock-ledger';
import { ExchangeRateService } from '../catalog/exchange-rate.service';
import { TenantDbService, type Tenant } from '../catalog/tenant-db.service';
import { paginate } from '../common/paginate';
import { phoneTail, phoneTailOf } from '../common/phone';
import { AppConfig } from '../config/app-config';
import { searchTerm } from '../customers/customers.service';
import { DesignFilesService } from './design-files.service';
import { loadMethods } from '../delivery/delivery.service';
import type { OrderItemsTable, OrdersTable, TenantDB } from '../database/types';
import { expiryOf, expirySql } from './order-expiry';
import { cents, fromCents, orderTotals } from './order-money';

type Db = QueryCreator<TenantDB>;
type OrderRow = Selectable<OrdersTable>;
type ItemRow = Selectable<OrderItemsTable>;

/** Una línea ya comprobada contra el catálogo, con su precio en BOB. */
interface ResolvedItem {
  index: number;
  productId: string;
  variantId: string | null;
  code: string;
  name: string;
  variantLabel: string | null;
  originalPrice: number;
  originalCurrency: 'BOB' | 'USD';
  unitCents: number;
  quantity: number;
  stockTracked: boolean;
  notes: string | null;
  designs: DesignFile[];
}

/**
 * Las novedades se buscan desde un poco antes de lo pedido: un evento lleva la hora en que
 * se anotó, y si su pedido tardó en guardarse podría quedar detrás de la última consulta.
 */
const NEWS_OVERLAP_MS = 2 * 60_000;
/** Tras una noche con el equipo dormido no se avisa de todo lo pasado: para eso está Inicio. */
const NEWS_MAX_MS = 12 * 3_600_000;
const NEWS_LIMIT = 20;

const CONFLICT = 'Otra persona cambió este pedido mientras lo editabas. Recarga para ver los cambios';

/** Quién hizo un cambio: una persona del equipo o, con null, el cliente o el sistema. */
type Actor = AuthUser | null;

/** Entrega ya resuelta: tipo, forma y zona copiadas, y costo en centavos. */
interface ResolvedDelivery {
  deliveryType: DeliveryType;
  deliveryMethodId: string | null;
  deliveryMethodName: string | null;
  deliveryZoneName: string | null;
  deliveryCarrier: string | null;
  deliveryCostCents: number;
}

/** Huella del enlace privado: se guarda esto, nunca el enlace. */
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Pedidos de una tienda. Cada escritura va en una transacción: el stock, el pedido
 * y su historial cambian juntos o no cambian.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly tenants: TenantDbService,
    private readonly rates: ExchangeRateService,
    private readonly config: AppConfig,
    private readonly designs: DesignFilesService,
    // Opcional: las pruebas crean el servicio sin él.
    @Optional() private readonly assistant?: AssistantNotifier,
  ) {}

  // ---- Lectura ----

  async list(storeId: string, query: OrderListQuery): Promise<OrderListDto> {
    const { db, schema } = await this.tenants.forStore(storeId);
    const hours = await this.unpaidHours(db);
    let base = db
      .selectFrom('orders as o')
      .where((eb) => {
        const inView = eb('o.status', 'in', [...ORDER_VIEWS[query.view]]);
        const dispatched = eb.and([eb('o.status', '=', 'shipped'), eb('o.deliveryCarrier', 'is not', null)]);
        // Encomienda despachada (isCarrierDispatch): terminada para la tienda.
        if (query.view === 'open' || query.view === 'to_deliver') return eb.and([inView, eb.not(dispatched)]);
        if (query.view === 'delivered') return eb.or([inView, dispatched]);
        // Los que se cancelan solos (expiryOf); ninguno si la tienda no pone plazo.
        if (query.view === 'expiring') {
          return hours ? eb.and([inView, eb('o.channel', 'in', [...STORE_CHANNELS]), eb('o.paymentProofAt', 'is', null)]) : eb.lit(false);
        }
        return inView;
      });
    if (query.customerId) base = base.where('o.customerId', '=', query.customerId);
    if (query.q) {
      const q = query.q;
      // "#42" o "42" busca también por número; el resto, por nombre, teléfono o correo.
      const number = /^#?\d{1,9}$/.test(q) ? Number(q.replace('#', '')) : null;
      // Misma expresión que el índice orders_search_idx (migración tenant 0004).
      const text = sql<boolean>`${sql.id(schema, 'search_text')}(${sql.ref('o.customer_name')} || ' ' || coalesce(${sql.ref('o.customer_phone')}, '') || ' ' || coalesce(${sql.ref('o.customer_email')}, '')) like ${searchTerm(schema, q)}`;
      base = base.where((eb) => (number === null ? text : eb.or([eb('o.number', '=', number), text])));
    }
    return paginate(
      base,
      (qb) =>
        qb
          .select([
            'o.id',
            'o.number',
            'o.status',
            'o.customerName',
            'o.customerPhone',
            'o.deliveryType',
            'o.deliveryCity',
            'o.total',
            'o.channel',
            'o.paymentProofAt',
            'o.paymentRemindedAt',
            'o.holdUntil',
            'o.createdAt',
          ])
          .select((eb) =>
            eb
              .selectFrom('orderItems as i')
              .whereRef('i.orderId', '=', 'o.id')
              .select(sql<string>`coalesce(sum(i.quantity), 0)`.as('n'))
              .as('itemCount'),
          )
          .$call((q) => {
            // Aquí solo importa a quién escribirle primero.
            if (query.view === 'expiring' && hours) return q.orderBy(expirySql('o', hours));
            switch (query.sort) {
              case 'number':
                return q.orderBy('o.number', query.dir);
              case 'total':
                return q.orderBy('o.total', query.dir);
              default:
                return q.orderBy('o.createdAt', query.dir);
            }
          })
          .orderBy('o.id'),
      query,
      (r) => ({
        id: r.id,
        number: r.number,
        status: r.status,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        deliveryType: r.deliveryType,
        deliveryCity: r.deliveryCity,
        total: Number(r.total),
        itemCount: Number(r.itemCount ?? 0),
        proofToReview: r.status === 'pending_payment' && r.paymentProofAt !== null,
        expiresAt: expiryOf(r, hours)?.toISOString() ?? null,
        remindedAt: r.paymentRemindedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      }),
    );
  }

  /** Plazo de Ajustes para pagar un pedido de la tienda; null = no vencen. */
  private async unpaidHours(db: Db): Promise<number | null> {
    return (await db.selectFrom('settings').select('unpaidOrderHours').executeTakeFirstOrThrow()).unpaidOrderHours;
  }

  async get(storeId: string, orderId: string): Promise<OrderDto> {
    const { db } = await this.tenants.forStore(storeId);
    return this.load(db, orderId);
  }

  /** Productos y variantes para añadir a un pedido, buscando por nombre o código. */
  async sellable(storeId: string, q: string, productId?: string): Promise<SellableDto[]> {
    const { db, schema } = await this.tenants.forStore(storeId);
    let query = db
      .selectFrom('products as p')
      .leftJoin('productVariants as v', 'v.productId', 'p.id')
      .select([
        'p.id as productId',
        'p.code',
        'p.name',
        'p.price',
        'p.priceCurrency',
        'p.stock',
        'p.status',
        'p.madeToOrder',
        'p.images',
        'p.optionNames',
        'v.id as variantId',
        'v.code as variantCode',
        'v.optionValues',
        'v.price as variantPrice',
        'v.stock as variantStock',
      ])
      .where('p.status', '!=', 'archived')
      // Un producto con opciones solo se vende por sus variantes.
      .where((eb) => eb.or([eb('v.id', 'is not', null), eb(sql`cardinality(${sql.ref('p.option_names')})`, '=', 0)]));
    if (productId) query = query.where('p.id', '=', productId);
    if (q) {
      const term = searchTerm(schema, q);
      query = query.where((eb) =>
        eb.or([
          sql<boolean>`${sql.id(schema, 'search_text')}(${sql.ref('p.name')} || ' ' || ${sql.ref('p.code')}) like ${term}`,
          sql<boolean>`${sql.id(schema, 'search_text')}(coalesce(${sql.ref('v.code')}, '')) like ${term}`,
        ]),
      );
    }
    const rows = await query
      .orderBy(sql`lower(${sql.ref('p.name')})`)
      .orderBy('v.position')
      // Un solo producto viene entero (colores × tallas).
      .limit(productId ? 200 : 30)
      .execute();

    const needsRate = rows.some((r) => r.priceCurrency === 'USD');
    const rate = needsRate ? (await this.rates.usdBob()).rate : 1;
    return rows.map((r) => {
      const price = Number(r.variantPrice ?? r.price);
      const stock = r.variantId ? Number(r.variantStock) : r.stock;
      return {
        productId: r.productId,
        variantId: r.variantId,
        code: r.variantCode ?? r.code,
        name: r.name,
        variantLabel: r.optionValues ? r.optionValues.join(' / ') : null,
        price,
        currency: r.priceCurrency,
        priceBob: r.priceCurrency === 'USD' ? fromCents(Math.round(price * rate * 100)) : price,
        stock: r.madeToOrder ? null : stock,
        status: r.status as 'draft' | 'active',
        coverUrl: photoAt(this.config.publicAssetUrl(r.images[0] ?? null), 640),
      };
    });
  }

  // ---- Escritura ----

  async create(storeId: string, input: OrderInput, user: AuthUser): Promise<OrderDto> {
    const tenant = await this.tenants.forStore(storeId);
    const orderId = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const { items, rate } = await this.resolveItems(db, input.items, 'admin', tenant.storeId);
      const taken = await this.takeStock(db, items);
      const customerId = await this.customerFor(db, input);
      const subtotalCents = sumCents(items);
      const delivery = await this.resolveDelivery(db, input, subtotalCents, 'admin');
      const totals = orderTotals(subtotalCents, { discount: input.discount, deliveryCost: delivery.deliveryCostCents / 100 });
      const paid = input.paymentMethod !== null;

      const order = await db
        .insertInto('orders')
        .values({
          ...this.orderValues(input),
          ...deliveryValues(delivery),
          customerId,
          status: paid ? 'paid' : 'pending_payment',
          channel: 'admin',
          ...totals,
          exchangeRate: rate,
          paymentMethod: input.paymentMethod,
          paidAt: paid ? new Date() : null,
          createdBy: user.id,
        })
        .returning(['id', 'number'])
        .executeTakeFirstOrThrow();
      await this.insertItems(db, order.id, items);
      await recordStock(db, taken, { reason: 'sale', orderId: order.id, actor: user, origin: 'admin' });
      await this.event(db, order.id, user, { type: 'created', toStatus: 'pending_payment', message: 'Pedido registrado en el admin' }, 'admin');
      if (paid) {
        await this.event(db, order.id, user, { type: 'status', fromStatus: 'pending_payment', toStatus: 'paid' }, 'admin');
      }
      return order.id;
    });
    return this.load(tenant.db, orderId);
  }

  /**
   * Venta en mostrador: pagada en el acto. Si nada es bajo pedido queda
   * entregada; si algo lo es, queda pagada para prepararla. Con nombre se
   * crea o se usa la ficha del cliente; sin nombre, «Cliente de mostrador».
   */
  async createCounterSale(storeId: string, input: CounterSaleInput, user: AuthUser): Promise<OrderDto> {
    const tenant = await this.tenants.forStore(storeId);
    const orderId = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const lines = input.items.map((i) => ({ ...i, notes: null, designs: [] }));
      const { items, rate } = await this.resolveItems(db, lines, 'admin', tenant.storeId);
      const taken = await this.takeStock(db, items);

      let customer: { id: string | null; name: string; phone: string | null } = {
        id: null,
        name: input.customerName ?? COUNTER_CUSTOMER_NAME,
        phone: input.customerPhone,
      };
      if (input.customerId) {
        const found = await db.selectFrom('customers').select(['id', 'name', 'phone']).where('id', '=', input.customerId).executeTakeFirst();
        if (!found) throw new BadRequestException(fieldError('customerId', 'Ese cliente ya no existe; elige otro'));
        customer = { id: found.id, name: input.customerName ?? found.name ?? COUNTER_CUSTOMER_NAME, phone: input.customerPhone ?? found.phone };
      } else if (input.customerName) {
        customer.id = await this.customerFor(db, {
          customerId: null,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          customerEmail: null,
          billingDocument: null,
          billingName: null,
        });
      }

      const totals = orderTotals(sumCents(items), { discount: input.discount, deliveryCost: 0 });
      const toPrepare = items.some((i) => !i.stockTracked);
      const order = await db
        .insertInto('orders')
        .values({
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phone,
          customerEmail: null,
          billingDocument: null,
          billingName: null,
          deliveryType: 'pickup',
          deliveryMethodId: null,
          deliveryMethodName: null,
          deliveryZoneName: null,
          deliveryCarrier: null,
          deliveryCity: null,
          deliveryAddress: null,
          customerNote: null,
          notes: input.notes,
          status: toPrepare ? 'paid' : 'delivered',
          channel: 'counter',
          ...totals,
          exchangeRate: rate,
          paymentMethod: input.paymentMethod,
          paidAt: new Date(),
          createdBy: user.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.insertItems(db, order.id, items);
      await recordStock(db, taken, { reason: 'sale', orderId: order.id, actor: user, origin: 'counter' });
      await this.event(db, order.id, user, { type: 'created', toStatus: 'pending_payment', message: 'Venta en mostrador' }, 'counter');
      await this.event(db, order.id, user, { type: 'status', fromStatus: 'pending_payment', toStatus: 'paid' }, 'counter');
      if (!toPrepare) {
        await this.event(db, order.id, user, { type: 'status', fromStatus: 'paid', toStatus: 'delivered', message: 'Entregado en el momento' }, 'counter');
      }
      return order.id;
    });
    return this.load(tenant.db, orderId);
  }

  async update(storeId: string, orderId: string, input: OrderUpdateInput, user: AuthUser): Promise<OrderDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const current = await this.lock(db, orderId, input.version);
      if (current.status === 'delivered' || current.status === 'cancelled') {
        throw new ConflictException('Un pedido entregado o cancelado ya no se edita');
      }

      let rate = current.exchangeRate === null ? null : Number(current.exchangeRate);
      let subtotalCents: number;
      if (input.items) {
        if (current.status !== 'pending_payment') {
          throw new ConflictException(
            fieldError('items', 'Los productos solo se cambian mientras el pedido espera el pago'),
          );
        }
        // Devuelve el stock de las líneas anteriores y toma el de las nuevas.
        const edit = { reason: 'order_edit', orderId, actor: user, origin: 'admin' } as const;
        await recordStock(db, await this.releaseStock(db, await this.itemRows(db, orderId)), edit);
        await db.deleteFrom('orderItems').where('orderId', '=', orderId).execute();
        const resolved = await this.resolveItems(db, input.items, 'admin', tenant.storeId);
        await recordStock(db, await this.takeStock(db, resolved.items), edit);
        await this.insertItems(db, orderId, resolved.items);
        rate = resolved.rate;
        subtotalCents = sumCents(resolved.items);
      } else {
        subtotalCents = cents(current.subtotal);
      }

      const delivery = await this.resolveDelivery(db, input, subtotalCents, 'admin');
      const totals = orderTotals(subtotalCents, { discount: input.discount, deliveryCost: delivery.deliveryCostCents / 100 });
      await db
        .updateTable('orders')
        .set({
          ...this.orderValues(input),
          ...deliveryValues(delivery),
          customerId: input.customerId,
          ...totals,
          exchangeRate: rate,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where('id', '=', orderId)
        .execute();
      await this.event(db, orderId, user, {
        type: 'updated',
        message: input.items ? 'Datos y productos editados' : 'Datos del pedido editados',
      }, 'admin');
    });
    return this.load(tenant.db, orderId);
  }

  /**
   * Compra desde la tienda pública, con o sin cuenta. Los precios, el envío y el
   * stock los decide la API, nunca el navegador. Devuelve el enlace privado del
   * pedido: es la única vez que existe en claro.
   *
   * Con `attemptKey`, repetir el envío (la red se cortó antes de recibir la respuesta)
   * devuelve el pedido que ya se creó, sin descontar stock otra vez.
   */
  async checkout(storeId: string, input: CheckoutInput): Promise<CheckoutResultDto> {
    const tenant = await this.tenants.forStore(storeId, { public: true });
    const token = input.attemptKey ?? randomBytes(24).toString('base64url');
    if (input.attemptKey) {
      const placed = await this.placedOrder(tenant.db, token);
      if (placed) return placed;
    }
    try {
      const orderId = await this.placeOnlineOrder(tenant, input, token);
      return { order: await this.publicLoad(tenant.db, { id: orderId }), accessToken: token };
    } catch (error) {
      // Dos envíos del mismo intento a la vez: el segundo choca con lo que guardó el
      // primero (el enlace único o el stock ya apartado) y recibe ese mismo pedido.
      const placed = input.attemptKey ? await this.placedOrder(tenant.db, token) : null;
      if (placed) return placed;
      throw error;
    }
  }

  /** El pedido que ya creó un intento de compra anterior; null si no llegó a crearse. */
  private async placedOrder(db: Db, token: string): Promise<CheckoutResultDto | null> {
    const row = await db.selectFrom('orders').select('id').where('accessTokenHash', '=', tokenHash(token)).executeTakeFirst();
    return row ? { order: await this.publicLoad(db, { id: row.id }), accessToken: token } : null;
  }

  private async placeOnlineOrder(tenant: Tenant, input: CheckoutInput, token: string): Promise<string> {
    const channel = input.origin === 'whatsapp' ? 'whatsapp' : 'online';
    return tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const { items, rate } = await this.resolveItems(db, input.items, 'online', tenant.storeId);
      const taken = await this.takeStock(db, items);
      const subtotalCents = sumCents(items);
      const delivery = await this.resolveDelivery(db, input, subtotalCents, 'online');
      const totals = orderTotals(subtotalCents, { discount: 0, deliveryCost: delivery.deliveryCostCents / 100 });
      const contact = {
        customerId: null,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail: input.customerEmail,
        billingDocument: input.billingDocument,
        billingName: input.billingName,
      };
      const customerId = await this.customerFor(db, contact);
      const order = await db
        .insertInto('orders')
        .values({
          ...contact,
          ...deliveryValues(delivery),
          customerId,
          deliveryCity: input.deliveryCity,
          deliveryAddress: delivery.deliveryType === 'delivery' ? input.deliveryAddress : null,
          customerNote: input.customerNote,
          notes: null,
          status: 'pending_payment',
          channel,
          ...totals,
          exchangeRate: rate,
          accessTokenHash: tokenHash(token),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.insertItems(db, order.id, items);
      await recordStock(db, taken, { reason: 'sale', orderId: order.id, origin: channel });
      await this.event(
        db,
        order.id,
        null,
        { type: 'created', toStatus: 'pending_payment', message: channel === 'whatsapp' ? 'Pedido hecho con el enlace de Ota' : 'Pedido hecho en la tienda online' },
        channel,
      );
      return order.id;
    });
  }

  /** El pedido tal como lo ve el cliente, con su enlace privado. */
  async publicOrder(storeId: string, token: string): Promise<PublicOrderDto> {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    return this.publicLoad(db, { hash: tokenHash(token) });
  }

  /** Pedidos que esperan algo del equipo y lo que hicieron los clientes desde `since`. */
  async attention(storeId: string, since?: string): Promise<OrderAttentionDto> {
    const { db } = await this.tenants.forStore(storeId);
    const row = await db
      .selectFrom('orders')
      .select([
        sql<string>`count(*) filter (where status = 'pending_payment' and payment_proof_at is not null)`.as('toReview'),
        sql<string>`count(*) filter (where status in ('paid', 'preparing'))`.as('toPrepare'),
        // La hora de la base, la misma que llevan los eventos.
        sql<Date>`now()`.as('now'),
      ])
      .executeTakeFirstOrThrow();
    const now = new Date(row.now);
    const from = Math.max(since ? Date.parse(since) : now.getTime(), now.getTime() - NEWS_MAX_MS) - NEWS_OVERLAP_MS;
    const events = await db
      .selectFrom('orderEvents as e')
      .innerJoin('orders as o', 'o.id', 'e.orderId')
      .select(['e.id', 'e.type', 'e.orderId', 'o.number', 'o.customerName', 'o.total'])
      .where('e.createdAt', '>', new Date(from))
      // Solo lo que hizo el cliente: crear el pedido o (única nota suya) enviar el comprobante.
      .where('e.actorId', 'is', null)
      .where('e.origin', 'in', [...STORE_CHANNELS])
      .where('e.type', 'in', ['created', 'note'])
      .where('o.status', '!=', 'cancelled')
      .orderBy('e.seq', 'desc')
      .limit(NEWS_LIMIT)
      .execute();
    return {
      toReview: Number(row.toReview),
      toPrepare: Number(row.toPrepare),
      checkedAt: now.toISOString(),
      news: events.reverse().map((e) => ({
        id: e.id,
        kind: e.type === 'created' ? 'order' : 'proof',
        orderId: e.orderId,
        number: e.number,
        customerName: e.customerName,
        total: Number(e.total),
      })),
    };
  }

  /**
   * Resúmenes de los pedidos de un invitado a partir de sus enlaces privados.
   * Los enlaces que no corresponden a ningún pedido se omiten sin avisar.
   */
  async lookup(storeId: string, tokens: string[]): Promise<OrderSummaryDto[]> {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const byHash = new Map(tokens.map((t) => [tokenHash(t), t]));
    const orders = await db
      .selectFrom('orders')
      .select(['id', 'number', 'status', 'total', 'channel', 'accessTokenHash', 'paymentProofAt', 'holdUntil', 'createdAt'])
      .where('accessTokenHash', 'in', [...byHash.keys()])
      .orderBy('createdAt', 'desc')
      .execute();
    if (!orders.length) return [];
    const [items, hours] = await Promise.all([
      db
        .selectFrom('orderItems as i')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .select(['i.orderId', 'i.quantity', 'i.position', 'p.images'])
        .where('i.orderId', 'in', orders.map((o) => o.id))
        .orderBy('i.position')
        .execute(),
      this.unpaidHours(db),
    ]);
    return orders.map((o) => {
      const lines = items.filter((i) => i.orderId === o.id);
      return {
        token: byHash.get(o.accessTokenHash ?? '') ?? '',
        number: o.number,
        status: o.status,
        total: Number(o.total),
        itemCount: lines.reduce((n, i) => n + i.quantity, 0),
        coverUrl: photoAt(this.config.publicAssetUrl(lines[0]?.images?.[0] ?? null), 640),
        proofSent: o.status === 'pending_payment' && o.paymentProofAt !== null,
        expiresAt: expiryOf(o, hours)?.toISOString() ?? null,
        createdAt: o.createdAt.toISOString(),
      };
    });
  }

  /** URL firmada para que el cliente suba su comprobante (solo mientras espera el pago). */
  async proofUpload(storeId: string, token: string, extension: DesignExtension): Promise<DesignUploadDto> {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const o = await this.waitingForPayment(db, token);
    return this.designs.createProofUpload(storeId, o.id, extension);
  }

  /**
   * Guarda el comprobante subido y su n.º de transacción; se puede reemplazar mientras
   * el pedido espera el pago. Ni el número ni el mismo archivo (su huella) pueden estar
   * en otro pedido vivo de la tienda: así un comprobante no sirve para dos compras.
   */
  async submitProof(storeId: string, token: string, path: string, reference: string): Promise<PublicOrderDto> {
    const tenant = await this.tenants.forStore(storeId, { public: true });
    const o = await this.waitingForPayment(tenant.db, token);
    const prefix = DesignFilesService.proofPrefix(storeId, o.id);
    if (!path.startsWith(prefix) || path.includes('..') || !/\.(png|jpe?g|webp|pdf)$/.test(path)) {
      throw new BadRequestException(fieldError('path', 'Ese archivo no es de este pedido. Vuelve a subir el comprobante'));
    }
    const sha256 = (await this.designs.sha256?.(path)) ?? null;
    await this.withUniquePayment(async () => {
      await tenant.conn.transaction().execute(async (trx) => {
        const db = trx.withSchema(tenant.schema);
        const current = await db.selectFrom('orders').select(['status', 'version', 'paymentProofAt']).where('id', '=', o.id).forUpdate().executeTakeFirstOrThrow();
        if (current.status !== 'pending_payment') throw new ConflictException('Este pedido ya no espera el pago');
        await this.assertPaymentUnused(db, o.id, { reference, sha256 });
        await db
          .updateTable('orders')
          .set({
            paymentProofPath: path,
            paymentProofAt: new Date(),
            paymentReference: reference,
            paymentProofSha256: sha256,
            version: current.version + 1,
            updatedAt: new Date(),
          })
          .where('id', '=', o.id)
          .execute();
        await this.event(db, o.id, null, {
          type: 'note',
          message: `${current.paymentProofAt ? 'El cliente cambió el comprobante de pago' : 'El cliente envió el comprobante de pago'} (n.º de transacción ${reference})`,
        }, 'online');
      });
    });
    return this.publicLoad(tenant.db, { id: o.id });
  }

  /** Ni el n.º de transacción ni el archivo pueden estar en otro pedido vivo de la tienda. */
  private async assertPaymentUnused(db: Db, orderId: string, payment: { reference?: string | null; sha256?: string | null }): Promise<void> {
    const used = (column: 'paymentReference' | 'paymentProofSha256', value: string) =>
      db
        .selectFrom('orders')
        .select('number')
        .where(column, '=', value)
        .where('id', '!=', orderId)
        .where('status', '!=', 'cancelled')
        .executeTakeFirst();
    if (payment.reference && (await used('paymentReference', payment.reference))) {
      throw new BadRequestException(fieldError('reference', 'Ese n.º de transacción ya se usó en otro pedido. Revisa que sea el de este pago'));
    }
    if (payment.sha256 && (await used('paymentProofSha256', payment.sha256))) {
      throw new BadRequestException(fieldError('path', 'Este comprobante ya se envió para otro pedido. Sube el comprobante de este pago'));
    }
  }

  /** Dos envíos a la vez con el mismo número los frena el índice único de la base (0015). */
  private async withUniquePayment<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const e = error as { code?: string; constraint?: string; message?: string };
      if (e.code !== '23505') throw error;
      const isFile = (e.constraint ?? e.message ?? '').includes('sha256');
      throw new BadRequestException(
        isFile
          ? fieldError('path', 'Este comprobante ya se envió para otro pedido. Sube el comprobante de este pago')
          : fieldError('reference', 'Ese n.º de transacción ya se usó en otro pedido. Revisa que sea el de este pago'),
      );
    }
  }

  /** URL firmada para subir la foto de la guía de un pedido. */
  async shipmentUpload(storeId: string, orderId: string, extension: 'png' | 'jpg' | 'webp'): Promise<DesignUploadDto> {
    const { db } = await this.tenants.forStore(storeId);
    const exists = await db.selectFrom('orders').select('id').where('id', '=', orderId).executeTakeFirst();
    if (!exists) throw new NotFoundException('Pedido no encontrado');
    return this.designs.createShipmentUpload(storeId, orderId, extension);
  }

  /** La foto de la guía solo vale si es de la carpeta de este pedido. */
  private checkShipmentPhoto(storeId: string, orderId: string, path: string | null | undefined): void {
    if (!path) return;
    const prefix = DesignFilesService.shipmentPrefix(storeId, orderId);
    if (!path.startsWith(prefix) || path.includes('..') || !/\.(png|jpe?g|webp)$/.test(path)) {
      throw new BadRequestException(fieldError('shipmentPhotoPath', 'Esa foto no es de este pedido. Vuelve a subirla'));
    }
  }

  /** Corrige la guía de un pedido enviado: número, foto y mensaje para el cliente. */
  async updateShipment(storeId: string, orderId: string, input: OrderShipmentInput, user: AuthUser): Promise<OrderDto> {
    this.checkShipmentPhoto(storeId, orderId, input.shipmentPhotoPath);
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const current = await this.lock(db, orderId, input.version);
      if (current.deliveryType !== 'delivery' || !['shipped', 'delivered'].includes(current.status)) {
        throw new ConflictException('La guía se anota cuando el pedido ya se envió');
      }
      await db
        .updateTable('orders')
        .set({
          shipmentReference: input.shipmentReference,
          ...(input.shipmentPhotoPath !== undefined ? { shipmentPhotoPath: input.shipmentPhotoPath } : {}),
          shipmentNote: input.shipmentNote,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where('id', '=', orderId)
        .execute();
      await this.event(db, orderId, user, { type: 'note', message: 'Se actualizó la guía del envío' }, 'admin');
    });
    return this.load(tenant.db, orderId);
  }

  private async waitingForPayment(db: Db, token: string) {
    const o = await db
      .selectFrom('orders')
      .select(['id', 'status'])
      .where('accessTokenHash', '=', tokenHash(token.slice(0, 64)))
      .executeTakeFirst();
    if (!o) throw new NotFoundException('Pedido no encontrado; revisa el enlace');
    if (o.status !== 'pending_payment') throw new ConflictException('Este pedido ya no espera el pago');
    return o;
  }

  private async proofDto(o: { paymentProofPath: string | null; paymentProofAt: Date | null }): Promise<PaymentProofDto | null> {
    if (!o.paymentProofPath || !o.paymentProofAt) return null;
    return {
      url: await this.designs.readUrl(o.paymentProofPath),
      isImage: !o.paymentProofPath.endsWith('.pdf'),
      at: o.paymentProofAt.toISOString(),
    };
  }

  /**
   * Cancela los pedidos de la tienda online (también los que llegan con un enlace de
   * Ota) que no se pagaron a tiempo y devuelve su stock. Los registrados desde el admin no vencen. Devuelve cuántos canceló.
   */
  async expireUnpaid(storeId: string, now = new Date()): Promise<number> {
    const tenant = await this.tenants.forStore(storeId);
    const hours = await this.unpaidHours(tenant.db);
    if (!hours) return 0;
    const due = await tenant.db
      .selectFrom('orders')
      .select('id')
      .where('status', '=', 'pending_payment')
      .where('channel', 'in', [...STORE_CHANNELS])
      .where(expirySql('orders', hours), '<', now)
      // Un pedido con comprobante espera a que la tienda lo revise.
      .where('paymentProofAt', 'is', null)
      .execute();
    let cancelled = 0;
    for (const { id } of due) {
      await tenant.conn.transaction().execute(async (trx) => {
        const db = trx.withSchema(tenant.schema);
        const current = await db.selectFrom('orders').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
        // Pudo pagarse, cancelarse o recibir más tiempo mientras tanto.
        const expires = current && expiryOf(current, hours);
        if (!expires || expires >= now) return;
        await recordStock(db, await this.releaseStock(db, await this.itemRows(db, id)), { reason: 'cancel', orderId: id, origin: 'system' });
        await db
          .updateTable('orders')
          .set({ status: 'cancelled', version: current.version + 1, updatedAt: new Date() })
          .where('id', '=', id)
          .execute();
        await this.event(db, id, null, {
          type: 'status',
          fromStatus: 'pending_payment',
          toStatus: 'cancelled',
          message: current.holdUntil
            ? 'Cancelado solo: no se pagó en el tiempo extra que se le dio'
            : `Cancelado solo: no se pagó en ${hours} ${hours === 1 ? 'hora' : 'horas'}`,
        }, 'system');
        cancelled++;
      });
    }
    if (cancelled) this.logger.log(`Tienda ${storeId}: ${cancelled} pedidos sin pagar cancelados`);
    return cancelled;
  }

  async setStatus(storeId: string, orderId: string, input: OrderStatusInput, user: AuthUser): Promise<OrderDto> {
    if (input.status === 'shipped') this.checkShipmentPhoto(storeId, orderId, input.shipmentPhotoPath);
    const tenant = await this.tenants.forStore(storeId);
    await this.withUniquePayment(() => tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const current = await this.lock(db, orderId, input.version);
      const to = input.status;
      if (!canTransition(current, to)) {
        throw new ConflictException(
          `Un pedido «${ORDER_STATUS_LABELS[current.status]}» no puede pasar a «${ORDER_STATUS_LABELS[to]}»`,
        );
      }
      if (to === 'cancelled') {
        await recordStock(db, await this.releaseStock(db, await this.itemRows(db, orderId)), { reason: 'cancel', orderId, actor: user, origin: 'admin' });
      }
      const confirming = to === 'paid' && current.status === 'pending_payment';
      // El n.º de transacción visto en el banco reemplaza al del cliente; tampoco puede repetirse.
      const reference = confirming ? (input.paymentReference ?? current.paymentReference) : current.paymentReference;
      if (confirming && input.paymentReference) await this.assertPaymentUnused(db, orderId, { reference: input.paymentReference });
      const payment = confirming
        ? { paymentMethod: input.paymentMethod ?? null, paidAt: new Date(), paymentReference: reference }
        : to === 'pending_payment'
          ? { paymentMethod: null, paidAt: null }
          : {};
      await db
        .updateTable('orders')
        .set({
          status: to,
          ...payment,
          // La guía (número, foto y mensaje) se anota al enviar; después se corrige con updateShipment.
          ...(to === 'shipped'
            ? {
                shipmentReference: input.shipmentReference,
                ...(input.shipmentPhotoPath !== undefined ? { shipmentPhotoPath: input.shipmentPhotoPath } : {}),
                shipmentNote: input.shipmentNote,
              }
            : {}),
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where('id', '=', orderId)
        .execute();
      const verified = confirming && reference ? `Pago verificado en el banco, n.º de transacción ${reference}` : null;
      await this.event(db, orderId, user, {
        type: 'status',
        fromStatus: current.status,
        toStatus: to,
        message: [verified, input.note].filter(Boolean).join('. ') || null,
      }, 'admin');
    }));
    const order = await this.load(tenant.db, orderId);
    // Con Ota activo, el cliente recibe el aviso por WhatsApp sin que nadie lo envíe a mano.
    this.assistant?.orderStatusChanged(storeId, order);
    return order;
  }

  /** Se le recordó el pago por WhatsApp (se abrió el chat con el mensaje escrito). No sube la versión. */
  async markReminded(storeId: string, orderId: string, user: AuthUser): Promise<OrderDto> {
    return this.beforeExpiry(storeId, orderId, async (db) => {
      await db.updateTable('orders').set({ paymentRemindedAt: new Date() }).where('id', '=', orderId).execute();
      await this.event(db, orderId, user, { type: 'note', message: 'Se le recordó el pago por WhatsApp' }, 'admin');
    });
  }

  /** Le da más tiempo a un pedido sin pagar, contado desde que vencía. */
  async extendHold(storeId: string, orderId: string, user: AuthUser): Promise<OrderDto> {
    return this.beforeExpiry(storeId, orderId, async (db, expires) => {
      // Ya vencido pero aún sin cancelar (la tarea pasa cada 10 min): cuenta desde ahora.
      const from = Math.max(expires.getTime(), Date.now());
      await db.updateTable('orders').set({ holdUntil: new Date(from + HOLD_HOURS * 3_600_000) }).where('id', '=', orderId).execute();
      await this.event(db, orderId, user, { type: 'note', message: `Se le dieron ${HOLD_HOURS} horas más para pagar` }, 'admin');
    });
  }

  private async beforeExpiry(storeId: string, orderId: string, act: (db: Db, expires: Date) => Promise<void>): Promise<OrderDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const o = await db.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
      if (!o) throw new NotFoundException('Pedido no encontrado');
      const expires = expiryOf(o, await this.unpaidHours(db));
      if (!expires) throw new ConflictException('Este pedido ya no está por vencer: se pagó, se canceló o el cliente envió su comprobante');
      await act(db, expires);
    });
    return this.load(tenant.db, orderId);
  }

  /** Una nota en el historial no cambia el pedido: no sube la versión. */
  async addNote(storeId: string, orderId: string, input: OrderNoteInput, user: AuthUser): Promise<OrderDto> {
    const { db } = await this.tenants.forStore(storeId);
    const exists = await db.selectFrom('orders').select('id').where('id', '=', orderId).executeTakeFirst();
    if (!exists) throw new NotFoundException('Pedido no encontrado');
    await this.event(db, orderId, user, { type: 'note', message: input.message }, 'admin');
    return this.load(db, orderId);
  }

  // ---- Interno ----

  /** Bloquea la fila hasta el final de la transacción y comprueba la versión. */
  private async lock(db: Db, orderId: string, version: number): Promise<OrderRow> {
    const current = await db
      .selectFrom('orders')
      .selectAll()
      .where('id', '=', orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) throw new NotFoundException('Pedido no encontrado');
    if (current.version !== version) throw new ConflictException(CONFLICT);
    return current;
  }

  /** Comprueba cada línea contra el catálogo y calcula su precio en BOB. */
  private async resolveItems(
    db: Db,
    inputs: OrderItemInput[],
    mode: 'admin' | 'online',
    storeId: string,
  ): Promise<{ items: ResolvedItem[]; rate: number | null }> {
    const productIds = [...new Set(inputs.map((i) => i.productId))];
    const variantIds = inputs.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const products = new Map(
      (
        await db
          .selectFrom('products')
          .select(['id', 'code', 'name', 'price', 'priceCurrency', 'status', 'madeToOrder', 'optionNames'])
          .where('id', 'in', productIds)
          .execute()
      ).map((p) => [p.id, p]),
    );
    const variants = new Map(
      variantIds.length
        ? (
            await db
              .selectFrom('productVariants')
              .select(['id', 'productId', 'code', 'optionValues', 'price'])
              .where('id', 'in', variantIds)
              .execute()
          ).map((v) => [v.id, v])
        : [],
    );

    const fail = (index: number, message: string) =>
      new BadRequestException(fieldError(`items.${index}`, message));
    // Desde el admin no hay tope: los pedidos grandes se registran ahí.
    const over = mode === 'online' ? lineOverLimit(inputs) : -1;
    if (over >= 0) {
      const name = products.get(inputs[over].productId)?.name ?? 'este producto';
      throw fail(over, `Máximo ${MAX_UNITS_PER_PRODUCT} unidades de ${name} por pedido. Si necesitas más, escríbenos por WhatsApp`);
    }
    const needsRate = [...products.values()].some((p) => p.priceCurrency === 'USD');
    const rate = needsRate ? (await this.rates.usdBob()).rate : null;

    const items = inputs.map((input, index): ResolvedItem => {
      const product = products.get(input.productId);
      if (!product) throw fail(index, 'Este producto ya no existe; quítalo del pedido');
      if (product.status === 'archived') {
        throw fail(index, `${product.name} está archivado; restáuralo para venderlo`);
      }
      // En la tienda solo se vende lo publicado; desde el admin, también borradores.
      if (mode === 'online' && product.status !== 'active') {
        throw fail(index, `${product.name} ya no está a la venta; quítalo del carrito`);
      }
      const hasOptions = product.optionNames.length > 0;
      if (hasOptions && !input.variantId) throw fail(index, `Elige la variante de ${product.name}`);
      const variant = input.variantId ? variants.get(input.variantId) : undefined;
      if (input.variantId && (!hasOptions || !variant || variant.productId !== product.id)) {
        throw fail(index, `Esa variante de ${product.name} ya no existe; elígela otra vez`);
      }
      // Solo diseños subidos a la carpeta de esta tienda.
      const prefix = DesignFilesService.prefix(storeId);
      if (input.designs.some((d) => !d.path.startsWith(prefix) || d.path.includes('..'))) {
        throw fail(index, 'Algún diseño no pertenece a esta tienda; vuelve a subirlo');
      }
      const originalPrice = Number(variant?.price ?? product.price);
      const unitCents =
        product.priceCurrency === 'USD'
          ? Math.round(originalPrice * (rate ?? 0) * 100)
          : cents(originalPrice);
      return {
        index,
        productId: product.id,
        variantId: variant?.id ?? null,
        code: variant?.code ?? product.code,
        name: product.name,
        variantLabel: variant ? variant.optionValues.join(' / ') : null,
        originalPrice,
        originalCurrency: product.priceCurrency,
        unitCents,
        quantity: input.quantity,
        stockTracked: !product.madeToOrder,
        notes: input.notes,
        designs: input.designs,
      };
    });
    return { items, rate };
  }

  /**
   * Descuenta el stock solo si alcanza: "where stock >= cantidad" en la misma
   * sentencia, así dos ventas a la vez no pueden dejarlo en negativo.
   */
  private async takeStock(db: Db, items: ResolvedItem[]): Promise<StockChange[]> {
    const changes: StockChange[] = [];
    for (const item of items) {
      if (!item.stockTracked) continue;
      const q = item.quantity;
      const result = item.variantId
        ? await db
            .updateTable('productVariants')
            .set((eb) => ({ stock: eb('stock', '-', q) }))
            .where('id', '=', item.variantId)
            .where('stock', '>=', q)
            .returning('stock')
            .executeTakeFirst()
        : await db
            .updateTable('products')
            .set((eb) => ({ stock: eb('stock', '-', q) }))
            .where('id', '=', item.productId)
            .where('stock', '>=', q)
            .returning('stock')
            .executeTakeFirst();
      if (result) {
        changes.push({ productId: item.productId, variantId: item.variantId, variantLabel: item.variantLabel, delta: -q, stockAfter: result.stock });
      } else {
        const left = item.variantId
          ? await db.selectFrom('productVariants').select('stock').where('id', '=', item.variantId).executeTakeFirst()
          : await db.selectFrom('products').select('stock').where('id', '=', item.productId).executeTakeFirst();
        const label = item.variantLabel ? `${item.name} (${item.variantLabel})` : item.name;
        const stock = left?.stock ?? 0;
        throw new ConflictException(
          fieldError(
            `items.${item.index}`,
            stock === 0 ? `${label} está agotado` : `Solo quedan ${stock} de ${label}`,
          ),
        );
      }
    }
    return changes;
  }

  /** Devuelve al stock lo que descontaron estas líneas (al cancelar o al cambiarlas). */
  private async releaseStock(db: Db, rows: ItemRow[]): Promise<StockChange[]> {
    const changes: StockChange[] = [];
    for (const row of rows) {
      if (!row.stockTracked || !row.productId) continue;
      const back = row.variantId
        ? await db
            .updateTable('productVariants')
            .set((eb) => ({ stock: eb('stock', '+', row.quantity) }))
            .where('id', '=', row.variantId)
            .returning('stock')
            .executeTakeFirst()
        : row.variantLabel === null
          ? await db
              .updateTable('products')
              .set((eb) => ({ stock: eb('stock', '+', row.quantity) }))
              .where('id', '=', row.productId)
              .returning('stock')
              .executeTakeFirst()
          : undefined;
      // Si la variante se borró del producto, no hay a dónde devolverlo.
      if (back) {
        changes.push({ productId: row.productId, variantId: row.variantId, variantLabel: row.variantLabel, delta: row.quantity, stockAfter: back.stock });
      }
    }
    return changes;
  }

  private itemRows(db: Db, orderId: string): Promise<ItemRow[]> {
    return db.selectFrom('orderItems').selectAll().where('orderId', '=', orderId).execute();
  }

  private async insertItems(db: Db, orderId: string, items: ResolvedItem[]): Promise<void> {
    await db
      .insertInto('orderItems')
      .values(
        items.map((item, position) => ({
          orderId,
          productId: item.productId,
          variantId: item.variantId,
          code: item.code,
          name: item.name,
          variantLabel: item.variantLabel,
          unitPrice: fromCents(item.unitCents),
          quantity: item.quantity,
          lineTotal: fromCents(item.unitCents * item.quantity),
          originalPrice: item.originalPrice,
          originalCurrency: item.originalCurrency,
          stockTracked: item.stockTracked,
          notes: item.notes,
          designs: JSON.stringify(item.designs),
          position,
        })),
      )
      .execute();
  }

  /**
   * Cliente del pedido: el elegido, uno con el mismo correo, uno con el mismo teléfono o
   * uno nuevo con los datos del pedido, así toda venta queda en Clientes.
   *
   * Quien comparte teléfono comparte ficha (decisión de Oscar 2026-12-22): el pedido guarda
   * el nombre que se escribió al comprar. La ficha encontrada no se cambia: cualquiera puede
   * escribir el teléfono de otra persona en la tienda, y su correo no debe quedar en ella.
   */
  private async customerFor(
    db: Db,
    input: Pick<OrderInput, 'customerId' | 'customerName' | 'customerPhone' | 'customerEmail' | 'billingDocument' | 'billingName'>,
  ): Promise<string> {
    if (input.customerId) {
      const found = await db.selectFrom('customers').select('id').where('id', '=', input.customerId).executeTakeFirst();
      if (!found) throw new BadRequestException(fieldError('customerId', 'Ese cliente ya no existe; elige otro'));
      return found.id;
    }
    if (input.customerEmail) {
      const email = input.customerEmail;
      const same = await db
        .selectFrom('customers')
        .select('id')
        .where(sql<boolean>`lower(${sql.ref('email')}) = ${email}`)
        .executeTakeFirst();
      if (same) return same.id;
    }
    const tail = phoneTail(input.customerPhone);
    if (tail) {
      const same = await db
        .selectFrom('customers')
        .select('id')
        .where(phoneTailOf('phone'), '=', tail)
        // Con fichas repetidas de antes, siempre la misma: la más antigua.
        .orderBy('createdAt')
        .orderBy('id')
        .executeTakeFirst();
      if (same) return same.id;
    }
    const created = await db
      .insertInto('customers')
      .values({
        name: input.customerName,
        phone: input.customerPhone,
        email: input.customerEmail,
        documentNumber: input.billingDocument,
        businessName: input.billingName,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return created.id;
  }

  /**
   * Tipo, forma, zona y costo del envío. Con una forma configurada, el costo sale
   * de ella (zona y envío gratis); desde el admin se respeta el costo escrito, que
   * el formulario propone con la misma regla. Sin forma (solo admin), lo escrito.
   */
  private async resolveDelivery(
    db: Db,
    input: {
      deliveryMethodId: string | null;
      deliveryZoneId: string | null;
      deliveryCity: string | null;
      deliveryCarrier?: string | null;
      deliveryAddress: string | null;
      deliveryType?: DeliveryType;
      deliveryCost?: number;
    },
    subtotalCents: number,
    mode: 'admin' | 'online',
  ): Promise<ResolvedDelivery> {
    if (!input.deliveryMethodId) {
      if (mode === 'online') throw new BadRequestException(fieldError('deliveryMethodId', 'Elige cómo recibir tu pedido'));
      const type = input.deliveryType ?? 'pickup';
      return {
        deliveryType: type,
        deliveryMethodId: null,
        deliveryMethodName: null,
        deliveryZoneName: null,
        deliveryCarrier: type === 'delivery' ? (input.deliveryCarrier ?? null) : null,
        deliveryCostCents: type === 'delivery' ? cents(input.deliveryCost ?? 0) : 0,
      };
    }
    const method = (await loadMethods(db, input.deliveryMethodId))[0];
    if (!method || (mode === 'online' && !method.active)) {
      throw new BadRequestException(fieldError('deliveryMethodId', 'Esa forma de entrega ya no está disponible; elige otra'));
    }
    const zone = method.zones.find((z) => z.id === input.deliveryZoneId) ?? null;
    if (method.zones.length && !zone) {
      throw new BadRequestException(fieldError('deliveryZoneId', 'Elige la zona de entrega'));
    }
    if (method.type === 'delivery') {
      if (method.asksCity && !input.deliveryCity) {
        throw new BadRequestException(fieldError('deliveryCity', 'Elige el departamento de destino'));
      }
      if (method.asksCarrier && !input.deliveryCarrier) {
        throw new BadRequestException(fieldError('deliveryCarrier', 'Escribe la empresa de transporte que prefieres'));
      }
      if (!input.deliveryAddress) {
        throw new BadRequestException(fieldError('deliveryAddress', missingAddressText(method.asksCarrier)));
      }
    }
    const computed = deliveryCost(method, zone?.id ?? null, subtotalCents / 100) ?? 0;
    const costCents = mode === 'admin' && method.type === 'delivery' ? cents(input.deliveryCost ?? computed) : cents(computed);
    return {
      deliveryType: method.type,
      deliveryMethodId: method.id,
      deliveryMethodName: method.name,
      deliveryZoneName: zone?.name ?? null,
      deliveryCarrier: method.type === 'delivery' && method.asksCarrier ? (input.deliveryCarrier ?? null) : null,
      deliveryCostCents: costCents,
    };
  }

  private orderValues(input: OrderInput | OrderUpdateInput) {
    return {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail,
      billingDocument: input.billingDocument,
      billingName: input.billingName,
      deliveryCity: input.deliveryCity,
      deliveryAddress: input.deliveryAddress,
      customerNote: input.customerNote,
      notes: input.notes,
    };
  }

  private async event(
    db: Db,
    orderId: string,
    user: Actor,
    e: { type: 'created' | 'status' | 'updated' | 'note'; fromStatus?: OrderStatus; toStatus?: OrderStatus; message?: string | null },
    origin: ActionOrigin,
  ): Promise<void> {
    await db
      .insertInto('orderEvents')
      .values({
        orderId,
        type: e.type,
        fromStatus: e.fromStatus ?? null,
        toStatus: e.toStatus ?? null,
        message: e.message ?? null,
        actorId: user?.id ?? null,
        actorEmail: user?.email ?? null,
        origin,
        // now() es la hora de inicio de la transacción: varios eventos de una
        // misma escritura empatarían y el historial saldría desordenado.
        createdAt: sql<Date>`clock_timestamp()`,
      })
      .execute();
  }

  private async load(db: Db, orderId: string): Promise<OrderDto> {
    const o = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst();
    if (!o) throw new NotFoundException('Pedido no encontrado');
    const [items, events] = await Promise.all([
      db
        .selectFrom('orderItems as i')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .selectAll('i')
        .select('p.images')
        .where('i.orderId', '=', orderId)
        .orderBy('i.position')
        .execute(),
      db
        .selectFrom('orderEvents')
        .selectAll()
        .where('orderId', '=', orderId)
        .orderBy('createdAt')
        .orderBy('seq')
        .execute(),
    ]);
    const [designs, paymentProof, shipmentPhotoUrl, hours] = await Promise.all([
      Promise.all(items.map((i) => this.designs.withUrls(designList(i.designs)))),
      this.proofDto(o),
      o.shipmentPhotoPath ? this.designs.readUrl(o.shipmentPhotoPath) : Promise.resolve(null),
      this.unpaidHours(db),
    ]);
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      version: o.version,
      channel: o.channel,
      customerId: o.customerId,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      customerEmail: o.customerEmail,
      billingDocument: o.billingDocument,
      billingName: o.billingName,
      deliveryType: o.deliveryType,
      deliveryMethodId: o.deliveryMethodId,
      deliveryMethodName: o.deliveryMethodName,
      deliveryZoneName: o.deliveryZoneName,
      deliveryCity: o.deliveryCity,
      deliveryCarrier: o.deliveryCarrier,
      shipmentReference: o.shipmentReference,
      shipmentPhotoUrl,
      shipmentNote: o.shipmentNote,
      deliveryAddress: o.deliveryAddress,
      deliveryCost: Number(o.deliveryCost),
      subtotal: Number(o.subtotal),
      discount: Number(o.discount),
      total: Number(o.total),
      exchangeRate: o.exchangeRate === null ? null : Number(o.exchangeRate),
      paymentMethod: o.paymentMethod,
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      expiresAt: expiryOf(o, hours)?.toISOString() ?? null,
      remindedAt: o.paymentRemindedAt?.toISOString() ?? null,
      paymentProof,
      paymentReference: o.paymentReference,
      customerNote: o.customerNote,
      notes: o.notes,
      items: items.map((i, n) => ({
        id: i.id,
        productId: i.productId,
        variantId: i.variantId,
        code: i.code,
        name: i.name,
        variantLabel: i.variantLabel,
        unitPrice: Number(i.unitPrice),
        quantity: i.quantity,
        lineTotal: Number(i.lineTotal),
        originalPrice: Number(i.originalPrice),
        originalCurrency: i.originalCurrency,
        stockTracked: i.stockTracked,
        notes: i.notes,
        designs: designs[n],
        coverUrl: photoAt(this.config.publicAssetUrl(i.images?.[0] ?? null), 640),
      })),
      events: events.map((e) => ({
        id: e.id,
        origin: e.origin,
        type: e.type,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        message: e.message,
        actorEmail: e.actorEmail,
        createdAt: e.createdAt.toISOString(),
      })),
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    };
  }

  /** Vista del cliente: sin notas internas, sin datos del equipo. */
  private async publicLoad(db: Db, by: { id: string } | { hash: string }): Promise<PublicOrderDto> {
    let query = db.selectFrom('orders').selectAll();
    query = 'id' in by ? query.where('id', '=', by.id) : query.where('accessTokenHash', '=', by.hash);
    const o = await query.executeTakeFirst();
    if (!o) throw new NotFoundException('Pedido no encontrado; revisa el enlace');
    const [items, events, settings] = await Promise.all([
      db
        .selectFrom('orderItems as i')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .selectAll('i')
        .select('p.images')
        .where('i.orderId', '=', o.id)
        .orderBy('i.position')
        .execute(),
      db
        .selectFrom('orderEvents')
        .select(['toStatus', 'createdAt'])
        .where('orderId', '=', o.id)
        .where('toStatus', 'is not', null)
        .orderBy('createdAt')
        .orderBy('seq')
        .execute(),
      db
        .selectFrom('settings')
        .select(['unpaidOrderHours', 'paymentQrPath', 'paymentInstructions'])
        .executeTakeFirstOrThrow(),
    ]);
    const hours = settings.unpaidOrderHours;
    const [designs, proof, shipmentPhotoUrl] = await Promise.all([
      Promise.all(items.map((i) => this.designs.withUrls(designList(i.designs)))),
      this.proofDto(o),
      o.shipmentPhotoPath ? this.designs.readUrl(o.shipmentPhotoPath) : Promise.resolve(null),
    ]);
    const waiting = o.status === 'pending_payment';
    const qrUrl = this.config.publicAssetUrl(settings.paymentQrPath);
    return {
      number: o.number,
      status: o.status,
      customerName: o.customerName,
      deliveryType: o.deliveryType,
      deliveryMethodName: o.deliveryMethodName,
      deliveryZoneName: o.deliveryZoneName,
      deliveryCity: o.deliveryCity,
      deliveryCarrier: o.deliveryCarrier,
      shipmentReference: o.shipmentReference,
      shipmentPhotoUrl,
      shipmentNote: o.shipmentNote,
      deliveryAddress: o.deliveryAddress,
      items: items.map((i, n) => ({
        name: i.name,
        variantLabel: i.variantLabel,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        lineTotal: Number(i.lineTotal),
        notes: i.notes,
        designs: designs[n],
        coverUrl: photoAt(this.config.publicAssetUrl(i.images?.[0] ?? null), 640),
      })),
      subtotal: Number(o.subtotal),
      discount: Number(o.discount),
      deliveryCost: Number(o.deliveryCost),
      total: Number(o.total),
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      payment: waiting && qrUrl ? { qrUrl, instructions: settings.paymentInstructions } : null,
      proof,
      paymentReference: o.paymentReference,
      expiresAt: expiryOf(o, hours)?.toISOString() ?? null,
      history: events.map((e) => ({ status: e.toStatus as OrderStatus, at: e.createdAt.toISOString() })),
      createdAt: o.createdAt.toISOString(),
    };
  }
}

/** La columna jsonb llega como lista (pg la interpreta); por si acaso, también como texto. */
function designList(value: DesignFile[] | string): DesignFile[] {
  const list = typeof value === 'string' ? (JSON.parse(value) as DesignFile[]) : value;
  return Array.isArray(list) ? list : [];
}

function sumCents(items: ResolvedItem[]): number {
  return items.reduce((sum, i) => sum + i.unitCents * i.quantity, 0);
}

function deliveryValues(d: ResolvedDelivery) {
  return {
    deliveryType: d.deliveryType,
    deliveryMethodId: d.deliveryMethodId,
    deliveryMethodName: d.deliveryMethodName,
    deliveryZoneName: d.deliveryZoneName,
    deliveryCarrier: d.deliveryCarrier,
  };
}

import { Injectable } from '@nestjs/common';
import {
  formatOrderNumber,
  MAX_UNITS_PER_PRODUCT,
  ORDER_STATUS_LABELS,
  type CartLinkInput,
  type CartLinkResultDto,
  type IntegrationInfoDto,
  type IntegrationOrderDto,
} from '@o-stores/contracts';
import { CART_LINK_PARAM, encodeCartLink, type CartLinkItem } from '@o-stores/contracts';
import { sql } from 'kysely';
import { TenantDbService } from '../catalog/tenant-db.service';
import { AppConfig } from '../config/app-config';
import { DatabaseService } from '../database/database.service';

/** Sin tildes y en minúsculas: «negro» encuentra «Negro». */
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/**
 * Lo que el asistente (Ota) pide a O-stores además del catálogo público: datos
 * de la tienda, pedidos de un teléfono y enlaces con el carrito lleno.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenants: TenantDbService,
    private readonly config: AppConfig,
  ) {}

  /** Web de la tienda en su dominio principal (en desarrollo, el puerto de las tiendas). */
  async storeUrl(storeId: string): Promise<{ name: string; url: string } & Record<string, unknown>> {
    const store = await this.database.db
      .selectFrom('platform.stores')
      .selectAll()
      .where('id', '=', storeId)
      .executeTakeFirstOrThrow();
    const primary = await this.database.db
      .selectFrom('platform.storeDomains')
      .select('domain')
      .where('storeId', '=', storeId)
      .where('isPrimary', '=', true)
      .where('verified', '=', true)
      .executeTakeFirst();
    const domain = primary?.domain ?? `${store.slug}.${this.config.platformDomain}`;
    const local = domain === 'localhost' || domain.endsWith('.localhost');
    return { ...store, url: local ? `http://${domain}:${this.config.storefrontDevPort}` : `https://${domain}` };
  }

  async info(storeId: string): Promise<IntegrationInfoDto> {
    const store = (await this.storeUrl(storeId)) as Awaited<ReturnType<IntegrationsService['storeUrl']>> & {
      tagline: string | null;
      whatsapp: string | null;
      instagram: string | null;
      tiktok: string | null;
    };
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const settings = await db.selectFrom('settings').select(['paymentInstructions', 'paymentQrPath']).executeTakeFirst();
    const facts: IntegrationInfoDto['facts'] = [];
    if (store.tagline) facts.push({ label: 'Lema', value: store.tagline });
    facts.push({
      label: 'Pagos',
      value:
        settings?.paymentInstructions ??
        (settings?.paymentQrPath
          ? 'Pago con QR bancario: el QR aparece al hacer el pedido en la web.'
          : 'La tienda confirma el pago por WhatsApp después del pedido.'),
    });
    facts.push({ label: 'Cómo comprar', value: `Se compra en la web (${store.url}) sin crear cuenta; el pedido se paga con QR.` });
    if (store.instagram) facts.push({ label: 'Instagram', value: store.instagram });
    if (store.tiktok) facts.push({ label: 'TikTok', value: store.tiktok });
    return { name: store.name, url: store.url, facts };
  }

  /** Últimos pedidos del teléfono (cruza por los últimos 8 dígitos: con o sin +591). */
  async ordersByPhone(storeId: string, phone: string): Promise<IntegrationOrderDto[]> {
    const tail = phone.replace(/\D/g, '').slice(-8);
    if (tail.length < 7) return [];
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const rows = await db
      .selectFrom('orders')
      .select(['number', 'status', 'total', 'createdAt', 'shipmentReference'])
      .where(sql<string>`right(regexp_replace(coalesce(customer_phone, ''), '\\D', '', 'g'), 8)`, '=', tail)
      .orderBy('createdAt', 'desc')
      .limit(5)
      .execute();
    return rows.map((o) => ({
      code: formatOrderNumber(o.number),
      status: o.status,
      statusText: ORDER_STATUS_LABELS[o.status],
      total: Number(o.total),
      createdAt: o.createdAt.toISOString(),
      shipmentReference: o.shipmentReference,
      // El enlace privado no se guarda (solo su hash): el cliente lo tiene en su correo o en «Mis pedidos».
      url: null,
    }));
  }

  /** Comprueba productos y opciones y arma el enlace «/?carrito=…» de la tienda. */
  async cartLink(storeId: string, input: CartLinkInput): Promise<CartLinkResultDto> {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const items: CartLinkItem[] = [];
    const lines: string[] = [];
    const unitsOf = new Map<string, number>();
    for (const item of input.items) {
      const product = await db
        .selectFrom('products')
        .select(['id', 'name', 'slug'])
        .where('slug', '=', item.ref)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (!product) return { ok: false, error: `No existe el producto «${item.ref}» o no está publicado` };
      const variants = await db
        .selectFrom('productVariants')
        .select(['id', 'optionValues'])
        .where('productId', '=', product.id)
        .execute();
      let variantId: string | null = null;
      let label = '';
      if (variants.length) {
        const wanted = item.options.map(fold).sort().join('|');
        const variant = variants.find((v) => v.optionValues.map(fold).sort().join('|') === wanted);
        if (!variant) {
          const options = variants.map((v) => v.optionValues.join(' / ')).slice(0, 12).join(', ');
          return { ok: false, error: `«${product.name}» no tiene ${item.options.join(' / ') || 'esa opción'}. Opciones: ${options}` };
        }
        variantId = variant.id;
        label = ` (${variant.optionValues.join(' / ')})`;
      }
      const units = (unitsOf.get(product.id) ?? 0) + item.quantity;
      unitsOf.set(product.id, units);
      if (units > MAX_UNITS_PER_PRODUCT) {
        return { ok: false, error: `La tienda online vende hasta ${MAX_UNITS_PER_PRODUCT} unidades de «${product.name}» por pedido (sumando tallas y colores). Un pedido más grande lo coordina una persona de la tienda` };
      }
      items.push({ slug: product.slug, variantId, quantity: item.quantity });
      lines.push(`${item.quantity} × ${product.name}${label}`);
    }
    const { url } = await this.storeUrl(storeId);
    return { ok: true, url: `${url}/?${CART_LINK_PARAM}=${encodeCartLink(items)}`, summary: lines.join('\n') };
  }
}

import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, effect, inject, signal, untracked } from '@angular/core';
import type { DesignFile, OrderItemInput, PromotionQuoteDto, PublicProductDto, PublicVariantDto } from '@o-stores/contracts';
import { CART_LINK_PARAM, decodeCartLink } from '@o-stores/contracts/cart-link';
import { MAX_UNITS_PER_PRODUCT } from '@o-stores/contracts/order-limits';
import { CatalogApi } from './catalog-api';
import { StoreContext } from './store-context';

export interface CartLine {
  /** productId/variantId: una línea por producto y variante. */
  key: string;
  productId: string;
  variantId: string | null;
  slug: string;
  name: string;
  variantLabel: string | null;
  /** Precio al añadirlo, para mostrar; el que se cobra lo decide la API. */
  priceBob: number;
  coverUrl: string | null;
  quantity: number;
  notes: string | null;
  /** Diseños subidos para esta línea (productos personalizables). */
  designs?: DesignFile[];
}

const lineKey = (productId: string, variantId: string | null) => `${productId}/${variantId ?? ''}`;

/**
 * Carrito de la tienda: vive en el navegador (localStorage por tienda), así se
 * conserva al recargar o al volver otro día, sin cuenta.
 */
/** Días que una compra sigue contando como «llegó por WhatsApp». */
const ORIGIN_DAYS = 7;
/** Espera antes de preguntar el descuento, para no hacerlo en cada toque de «Una más». */
const QUOTE_DELAY_MS = 150;
const NO_PROMOTIONS: PromotionQuoteDto = { applied: [], discount: 0, hint: null };

@Injectable({ providedIn: 'root' })
export class Cart {
  private readonly context = inject(StoreContext);
  private readonly catalog = inject(CatalogApi);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private loadedFor: string | null = null;
  private unique = 0;

  readonly lines = signal<CartLine[]>([]);
  /** El panel lateral del carrito. */
  readonly open = signal(false);
  /** Última línea añadida, para animar la respuesta. */
  readonly lastAdded = signal<{ key: string; at: number } | null>(null);

  readonly count = computed(() => this.lines().reduce((n, l) => n + l.quantity, 0));
  /** En centavos para no acumular errores de redondeo. */
  readonly subtotal = computed(
    () => this.lines().reduce((sum, l) => sum + Math.round(l.priceBob * 100) * l.quantity, 0) / 100,
  );

  /** Promociones que la API aplica a este carrito, y lo que falta para la siguiente. */
  readonly promotions = signal<PromotionQuoteDto>(NO_PROMOTIONS);
  readonly discount = computed(() => Math.min(this.promotions().discount, this.subtotal()));
  /** Con promociones, sin envío. */
  readonly total = computed(() => (Math.round(this.subtotal() * 100) - Math.round(this.discount() * 100)) / 100);
  private readonly quoteRequest = signal(0);

  constructor() {
    // Al saber la tienda, se recupera su carrito, sumando lo añadido antes de cargarlo.
    effect(() => {
      const id = this.context.id();
      if (!this.browser || !id || this.loadedFor === id) return;
      this.loadedFor = id;
      const saved = this.read(id);
      untracked(() => {
        const current = this.lines();
        this.lines.set([...saved.filter((l) => !current.some((c) => c.key === l.key)), ...current]);
      });
      void this.applyLink();
    });
    // Cada cambio se guarda en el navegador, por tienda.
    effect(() => {
      const lines = this.lines();
      const id = this.context.id();
      if (!this.browser || !id || this.loadedFor !== id) return;
      localStorage.setItem(this.storageKey(id), JSON.stringify(lines));
    });
    // El descuento lo calcula la API: aquí solo se pregunta cuando cambia lo que se lleva.
    effect((onCleanup) => {
      const items = this.lines().map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
      this.quoteRequest();
      if (!this.browser || !this.context.id()) return;
      let current = true;
      const timer = setTimeout(() => void this.loadPromotions(items, () => current), items.length ? QUOTE_DELAY_MS : 0);
      onCleanup(() => {
        current = false;
        clearTimeout(timer);
      });
    });
  }

  /** Vuelve a preguntar las promociones: una pudo empezar o terminar con el carrito guardado. */
  refreshPromotions(): void {
    this.quoteRequest.update((n) => n + 1);
  }

  /** Sin respuesta no se muestra descuento; al comprar, la API lo aplica igual. */
  private async loadPromotions(items: { productId: string; variantId: string | null; quantity: number }[], current: () => boolean): Promise<void> {
    const quote = !items.length ? NO_PROMOTIONS : await this.catalog.quotePromotions(items).catch(() => NO_PROMOTIONS);
    if (current()) this.promotions.set(quote);
  }

  /**
   * Cuántas unidades más caben de un producto, sumando sus tallas y colores. La API
   * aplica el mismo tope al comprar.
   */
  room(productId: string): number {
    const units = this.lines().reduce((n, l) => (l.productId === productId ? n + l.quantity : n), 0);
    return Math.max(0, MAX_UNITS_PER_PRODUCT - units);
  }

  /** Añade hasta donde permite el tope por producto. */
  add(line: Omit<CartLine, 'key' | 'quantity'>, quantity = 1): void {
    const units = Math.min(quantity, this.room(line.productId));
    if (units <= 0) return;
    // Con diseño propio, cada pedido es distinto aunque sea la misma prenda: línea aparte.
    const key = line.designs?.length
      ? `${lineKey(line.productId, line.variantId)}/${Date.now().toString(36)}-${++this.unique}`
      : lineKey(line.productId, line.variantId);
    this.lines.update((lines) => {
      const existing = lines.find((l) => l.key === key);
      if (existing) {
        return lines.map((l) =>
          l.key === key ? { ...l, ...line, quantity: l.quantity + units } : l,
        );
      }
      return [...lines, { ...line, key, quantity: units }];
    });
    this.lastAdded.set({ key, at: Date.now() });
  }

  setQuantity(key: string, quantity: number): void {
    if (quantity <= 0) return this.remove(key);
    this.lines.update((lines) =>
      lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(quantity, l.quantity + this.room(l.productId)) } : l)),
    );
  }

  remove(key: string): void {
    this.lines.update((lines) => lines.filter((l) => l.key !== key));
  }

  clear(): void {
    this.lines.set([]);
    const id = this.context.id();
    if (this.browser && id) localStorage.removeItem(this.originKey(id));
  }

  /**
   * «whatsapp» si el cliente llegó con un enlace de carrito de Ota en los últimos
   * días: la venta cuenta para WhatsApp aunque termine de pagar en la web.
   */
  origin(): 'whatsapp' | undefined {
    const id = this.context.id();
    if (!this.browser || !id) return undefined;
    const at = Number(localStorage.getItem(this.originKey(id)));
    return at && Date.now() - at < ORIGIN_DAYS * 86_400_000 ? 'whatsapp' : undefined;
  }

  private originKey(storeId: string): string {
    return `o-stores:cart-origin:${storeId}`;
  }

  /** Las líneas como las pide la API al comprar. */
  items(): OrderItemInput[] {
    return this.lines().map((l) => ({
      productId: l.productId,
      variantId: l.variantId,
      quantity: l.quantity,
      notes: l.notes,
      designs: l.designs ?? [],
    }));
  }

  /**
   * Enlace con carrito lleno (lo envía Ota por WhatsApp): añade cada producto con
   * sus datos actuales, salta lo agotado o inexistente y abre el carrito. El
   * parámetro se quita de la dirección para que recargar no lo vuelva a añadir.
   */
  private async applyLink(): Promise<void> {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(CART_LINK_PARAM)) return;
    const items = decodeCartLink(url.searchParams.get(CART_LINK_PARAM));
    url.searchParams.delete(CART_LINK_PARAM);
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    let added = 0;
    for (const item of items) {
      try {
        const p = await this.catalog.product(item.slug);
        const v = item.variantId ? (p.variants.find((x) => x.id === item.variantId) ?? null) : null;
        if (item.variantId && !v) continue;
        if (v ? !v.available : !p.available) continue;
        this.add(
          {
            productId: p.id,
            variantId: v?.id ?? null,
            slug: p.slug,
            name: p.name,
            variantLabel: v ? v.optionValues.join(' / ') : null,
            priceBob: v?.priceBob ?? p.priceBob,
            coverUrl: coverFor(p, v),
            notes: null,
          },
          item.quantity,
        );
        added++;
      } catch {
        // Producto que ya no existe o dejó de publicarse: se salta.
      }
    }
    if (added) {
      this.open.set(true);
      const id = this.context.id();
      if (id) localStorage.setItem(this.originKey(id), String(Date.now()));
    }
  }

  private storageKey(storeId: string): string {
    return `o-stores:cart:${storeId}`;
  }

  private read(storeId: string): CartLine[] {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storageKey(storeId)) ?? '[]') as CartLine[];
      return Array.isArray(raw) ? raw.filter((l) => l && typeof l.productId === 'string' && l.quantity > 0) : [];
    } catch {
      return [];
    }
  }
}

/** Foto del color elegido (si la hay) o la portada. */
function coverFor(p: PublicProductDto, v: PublicVariantDto | null): string | null {
  if (v) {
    const index = p.imageValues.findIndex((value) => value !== null && v.optionValues.includes(value));
    if (index >= 0) return p.images[index] ?? null;
  }
  return p.images[0] ?? null;
}

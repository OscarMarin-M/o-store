import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, effect, inject, signal, untracked } from '@angular/core';
import type { DesignFile, OrderItemInput } from '@o-stores/contracts';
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

export const MAX_LINE_QUANTITY = 20;

const lineKey = (productId: string, variantId: string | null) => `${productId}/${variantId ?? ''}`;

/**
 * Carrito de la tienda: vive en el navegador (localStorage por tienda), así se
 * conserva al recargar o al volver otro día, sin cuenta.
 */
@Injectable({ providedIn: 'root' })
export class Cart {
  private readonly context = inject(StoreContext);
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
    });
    // Cada cambio se guarda en el navegador, por tienda.
    effect(() => {
      const lines = this.lines();
      const id = this.context.id();
      if (!this.browser || !id || this.loadedFor !== id) return;
      localStorage.setItem(this.storageKey(id), JSON.stringify(lines));
    });
  }

  add(line: Omit<CartLine, 'key' | 'quantity'>, quantity = 1): void {
    // Con diseño propio, cada pedido es distinto aunque sea la misma prenda: línea aparte.
    const key = line.designs?.length
      ? `${lineKey(line.productId, line.variantId)}/${Date.now().toString(36)}-${++this.unique}`
      : lineKey(line.productId, line.variantId);
    this.lines.update((lines) => {
      const existing = lines.find((l) => l.key === key);
      if (existing) {
        return lines.map((l) =>
          l.key === key ? { ...l, ...line, quantity: Math.min(MAX_LINE_QUANTITY, l.quantity + quantity) } : l,
        );
      }
      return [...lines, { ...line, key, quantity: Math.min(MAX_LINE_QUANTITY, quantity) }];
    });
    this.lastAdded.set({ key, at: Date.now() });
  }

  setQuantity(key: string, quantity: number): void {
    if (quantity <= 0) return this.remove(key);
    this.lines.update((lines) =>
      lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(MAX_LINE_QUANTITY, quantity) } : l)),
    );
  }

  remove(key: string): void {
    this.lines.update((lines) => lines.filter((l) => l.key !== key));
  }

  clear(): void {
    this.lines.set([]);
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

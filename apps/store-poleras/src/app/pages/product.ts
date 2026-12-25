import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NavigationMemory } from '../navigation-memory';
import { photoAt } from '@o-stores/contracts/photos';
import type { DesignFile, PublicProductDto, PublicVariantDto } from '@o-stores/contracts';
import { APPAREL_MODULE } from '@o-stores/contracts/modules/apparel';
import { promotionDay } from '@o-stores/contracts/promotion-text';
import { Cart, CatalogApi, Seo, SfPhoto, isNotFound, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpDesignSlots, type PrintArea } from '../ui/design-slots';
import { whatsappLink } from '@o-stores/contracts/contact';
import { CUSTOMER_DESIGNS_ENABLED } from '@o-stores/contracts/designs';
import { discountPercent } from '@o-stores/contracts/offers';
import { MAX_UNITS_PER_PRODUCT } from '@o-stores/contracts/order-limits';
import { GARMENT_FABRICS } from '@o-stores/contracts/garments';
import { isSizeOption, photoOptionIndex } from '@o-stores/contracts/variants';
import { SpIcon } from '../ui/icon';

/** Muestras de los colores más comunes; un color sin muestra se ve solo con su nombre. */
const SWATCHES: Record<string, string> = {
  negro: '#151515',
  blanco: '#f7f7f4',
  'gris jaspe': '#9b9ea8',
  gris: '#8a8d96',
  'azul marino': '#1f2a4d',
  azul: '#2d5bb8',
  rojo: '#b3261e',
  beige: '#d9c6a5',
  verde: '#2f6b45',
  'verde militar': '#4b5320',
  rosado: '#f2a7bb',
  amarillo: '#f2c94c',
  morado: '#5b3a8c',
  celeste: '#8cc8ec',
};

const isSize = isSizeOption;

/** Muestra de un color: primero las telas de los emblemas, luego las comunes. */
function swatchOf(value: string): string | null {
  const name = value.trim().toLowerCase();
  return GARMENT_FABRICS.find((f) => f.name.toLowerCase() === name)?.fabric ?? SWATCHES[name] ?? null;
}

/** «Bajo pedido» queda oculto por ahora (ver CLAUDE.md). */
const SHOW_MADE_TO_ORDER = false;

@Component({
  selector: 'sp-product',
  imports: [RouterLink, SfPhoto, SpIcon, SpDesignSlots],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product.html',
  styleUrl: './product.scss',
})
export class ProductPage {
  private readonly catalog = inject(CatalogApi);
  private readonly cart = inject(Cart);
  private readonly context = inject(StoreContext);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly seo = inject(Seo);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  /** De dónde se llegó dentro de la tienda (null si se entró directo a la ficha). */
  private readonly cameFrom = inject(NavigationMemory).cameFrom();
  protected readonly backLabel = computed(() => {
    const from = this.cameFrom;
    if (from === '/') return 'Volver al inicio';
    if (from && (from.startsWith('/productos') || from.startsWith('/categoria'))) return 'Volver a la lista';
    if (from) return 'Volver';
    return 'Ver más prendas';
  });

  /** Atrás del navegador si se vino de la tienda (la lista recupera su punto); si no, al catálogo. */
  protected goBack(): void {
    if (this.cameFrom) this.location.back();
    else void this.router.navigate(['/productos']);
  }

  readonly slug = input.required<string>();

  protected readonly money = formatBs;
  protected readonly promotionDay = promotionDay;
  protected readonly max = MAX_UNITS_PER_PRODUCT;
  protected readonly isSize = isSize;

  protected readonly product = resource({ params: () => this.slug(), loader: ({ params }) => this.catalog.product(params) });
  protected readonly p = computed(() => this.product.value() ?? null);

  /**
   * Fotos que se ven: si cada foto dice qué color muestra, las del color elegido
   * (o, sin elegir, las del color de la portada) más las que valen para todos.
   * Índices sobre p.images.
   */
  protected readonly gallery = computed(() => {
    const p = this.p();
    if (!p) return [];
    const all = p.images.map((_, i) => i);
    const index = photoOptionIndex(p.optionNames);
    if (index < 0 || !p.imageValues.some((v) => v !== null)) return all;
    const value = this.chosen()[index] ?? p.imageValues.find((v) => v !== null) ?? null;
    const shown = all.filter((i) => p.imageValues[i] === null || p.imageValues[i] === value);
    return shown.length ? shown : all;
  });
  /** Foto grande elegida: posición dentro de gallery(); vuelve a la primera al cambiar de color. */
  protected readonly photo = linkedSignal({ source: computed(() => this.gallery().join()), computation: () => 0 });
  /** Índice en p.images de la foto grande. */
  protected readonly photoIndex = computed(() => this.gallery()[this.photo()] ?? 0);
  /** Valor elegido por opción (en el orden de optionNames); null = sin elegir. */
  protected readonly chosen = linkedSignal<(string | null)[]>(() => {
    const p = this.p();
    if (!p) return [];
    // Una opción con un solo valor posible ya viene elegida.
    return p.optionNames.map((_, i) => {
      const values = [...new Set(p.variants.map((v) => v.optionValues[i]))];
      return values.length === 1 ? values[0] : null;
    });
  });
  /** Unidades de este producto que aún caben en el carrito (tope por pedido). */
  protected readonly room = computed(() => {
    const p = this.p();
    return p ? this.cart.room(p.id) : MAX_UNITS_PER_PRODUCT;
  });
  /** Vuelve a 1 al cambiar de producto y baja sola si en el carrito ya no caben tantas. */
  protected readonly quantity = linkedSignal<{ id: string | undefined; room: number }, number>({
    source: () => ({ id: this.p()?.id, room: this.room() }),
    computation: ({ id, room }, previous) => (previous?.source.id === id ? Math.max(1, Math.min(previous?.value ?? 1, room)) : 1),
  });
  protected readonly notes = linkedSignal(() => (this.p() ? '' : ''));
  protected readonly added = signal(false);
  /** Lupa sobre la foto: posición del cursor en %; null = oculta. */
  protected readonly lens = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  protected readonly photoAt = photoAt;
  /** Aumento de la lupa. */
  protected readonly lensZoom = 2.6;
  /** En el móvil (sin cursor): la foto se acerca al emblema. */
  protected readonly zoomed = linkedSignal(() => (this.p() ? false : false));
  protected readonly missing = signal(false);

  protected readonly variant = computed<PublicVariantDto | null>(() => {
    const p = this.p();
    const chosen = this.chosen();
    if (!p?.optionNames.length || chosen.some((c) => c === null)) return null;
    return p.variants.find((v) => v.optionValues.every((value, i) => value === chosen[i])) ?? null;
  });

  /** Opciones con sus valores y si cada uno se puede elegir con lo ya elegido en las demás. */
  protected readonly options = computed(() => {
    const p = this.p();
    if (!p) return [];
    const chosen = this.chosen();
    return p.optionNames.map((name, i) => {
      const values = [...new Set(p.variants.map((v) => v.optionValues[i]))];
      return {
        name,
        index: i,
        size: isSize(name),
        values: values.map((value) => ({
          value,
          swatch: swatchOf(value),
          available: p.variants.some(
            (v) => v.available && v.optionValues[i] === value && v.optionValues.every((x, j) => j === i || chosen[j] === null || chosen[j] === x),
          ),
        })),
      };
    });
  });

  protected readonly price = computed(() => {
    const p = this.p();
    if (!p) return '';
    const v = this.variant();
    if (v) return formatBs(v.priceBob);
    const prices = p.variants.map((x) => x.priceBob);
    if (prices.length && Math.min(...prices) !== Math.max(...prices)) return `Desde ${formatBs(Math.min(...prices))}`;
    return formatBs(prices[0] ?? p.priceBob);
  });

  /** Oferta frente al precio que se ve (el de la variante elegida o el más bajo). */
  protected readonly offer = computed(() => {
    const p = this.p();
    if (!p?.compareAtBob) return null;
    const v = this.variant();
    const now = v ? v.priceBob : Math.min(...(p.variants.length ? p.variants.map((x) => x.priceBob) : [p.priceBob]));
    const percent = discountPercent(now, p.compareAtBob);
    return percent ? { was: formatBs(p.compareAtBob), save: formatBs(p.compareAtBob - now), percent } : null;
  });

  protected readonly available = computed(() => {
    const p = this.p();
    if (!p) return false;
    return p.optionNames.length ? (this.variant()?.available ?? p.available) : p.available;
  });

  protected readonly fewLeft = computed(() => (this.p()?.optionNames.length ? (this.variant()?.fewLeft ?? null) : (this.p()?.fewLeft ?? null)));

  /** Primera opción sin elegir, para decirlo en el botón. */
  protected readonly pending = computed(() => {
    const p = this.p();
    const i = this.chosen().findIndex((c) => c === null);
    return p && i >= 0 ? p.optionNames[i] : null;
  });

  /** La talla elegida, para resaltarla en la guía. */
  protected readonly chosenSize = computed(() => {
    const i = this.p()?.optionNames.findIndex(isSize) ?? -1;
    return i >= 0 ? this.chosen()[i] : null;
  });

  protected readonly showMadeToOrder = SHOW_MADE_TO_ORDER;
  /** Subir el diseño del cliente está en pausa (Oscar, 2026-12-10): vuelve con CUSTOMER_DESIGNS_ENABLED = true. */
  protected readonly customizable = computed(() => CUSTOMER_DESIGNS_ENABLED && this.p()?.modules['apparel']?.['customizable'] === true);

  /** Zonas donde el cliente puede poner su diseño, con su nombre (Frente, Espalda…). */
  protected readonly printAreas = computed<PrintArea[]>(() => {
    const values = this.p()?.modules['apparel']?.['printAreas'];
    const field = APPAREL_MODULE.fields.find((f) => f.key === 'printAreas');
    const options = field && 'options' in field ? field.options : [];
    const list = Array.isArray(values) ? values : [];
    return list.length
      ? list.map((v) => ({ value: v, label: options.find((o) => o.value === v)?.label ?? v }))
      : [{ value: null, label: 'Tu diseño' }];
  });
  protected readonly designs = signal<DesignFile[]>([]);
  protected readonly designBusy = signal(false);
  /** Cambia al añadir al carrito: las zonas vuelven a quedar vacías para otro pedido. */
  protected readonly slotsKey = signal(0);

  private readonly guide = viewChild<ElementRef<HTMLDialogElement>>('guide');
  private readonly buyRef = viewChild<ElementRef<HTMLElement>>('buy');
  /** Si el botón de comprar quedó fuera de la vista (más abajo, leyendo). */
  private readonly buyHidden = signal(false);
  protected readonly dock = computed(() => this.buyHidden() && !!this.p());

  constructor() {
    // Barra de compra fija: aparece cuando el botón principal sale por arriba.
    afterNextRender(() => {
      let observer: IntersectionObserver | undefined;
      effect(
        () => {
          const el = this.buyRef()?.nativeElement;
          observer?.disconnect();
          if (!el) return;
          observer = new IntersectionObserver(([entry]) =>
            this.buyHidden.set(!entry.isIntersecting && entry.boundingClientRect.top < 0),
          );
          observer.observe(el);
        },
        { injector: this.injector },
      );
      this.destroyRef.onDestroy(() => observer?.disconnect());
    });
    // Buscadores y enlaces compartidos: foto del color de portada, precio y disponibilidad.
    effect(() => {
      if (isNotFound(this.product.error())) return this.seo.notFound();
      const p = this.p();
      const store = this.context.store();
      if (!p || !store) return;
      // Dirección vieja de un producto renombrado: la API lo encontró por el código.
      if (p.slug !== untracked(this.slug)) return this.seo.redirect(`/producto/${p.slug}`);
      const prices = p.variants.length ? p.variants.map((v) => v.priceBob) : [p.priceBob];
      const images = untracked(this.gallery).map((i) => p.images[i]);
      this.seo.set({
        title: p.name,
        description: p.description || `${p.name} en ${store.name}. Código ${p.code}.`,
        image: images[0] ?? null,
        type: 'product',
        price: Math.min(...prices),
        jsonLd: productJsonLd(p, store.name, this.seo.absolute(`/producto/${p.slug}`), images, prices),
      });
    });
  }

  /** Chat con la tienda sobre esta prenda (null si no configuró WhatsApp). */
  protected readonly ask = computed(() => {
    const p = this.p();
    return p ? whatsappLink(this.context.store()?.whatsapp ?? null, `Hola, tengo una duda sobre ${p.name} (código ${p.code}).`) : null;
  });

  /** Chat para un pedido más grande que el tope. */
  protected readonly askMore = computed(() => {
    const p = this.p();
    return p ? whatsappLink(this.context.store()?.whatsapp ?? null, `Hola, quiero más de ${MAX_UNITS_PER_PRODUCT} unidades de ${p.name} (código ${p.code}).`) : null;
  });

  /** Dónde va el emblema, si la tienda lo indica en sus datos de prenda. */
  protected readonly placement = computed(() => {
    const garment = this.p()?.modules['apparel']?.['garment'];
    return garment ? 'Emblema pequeño en el pecho, del lado del corazón.' : null;
  });

  protected onLens(event: PointerEvent): void {
    if (event.pointerType !== 'mouse') return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    this.lens.set({ x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)), w: box.width, h: box.height });
  }

  protected choose(index: number, value: string): void {
    this.chosen.update((list) => list.map((c, i) => (i === index ? (c === value ? null : value) : c)));
    this.missing.set(false);
  }

  protected step(delta: number): void {
    this.quantity.update((q) => Math.max(1, Math.min(this.room(), q + delta)));
  }

  protected openGuide(): void {
    this.guide()?.nativeElement.showModal();
  }

  protected closeGuide(): void {
    this.guide()?.nativeElement.close();
  }

  protected add(): void {
    const p = this.p();
    if (!p) return;
    if (this.pending()) {
      this.missing.set(true);
      return;
    }
    const v = this.variant();
    this.cart.add(
      {
        productId: p.id,
        variantId: v?.id ?? null,
        slug: p.slug,
        name: p.name,
        variantLabel: v ? v.optionValues.join(' / ') : null,
        priceBob: v?.priceBob ?? p.priceBob,
        // La foto del color elegido, si cada color tiene la suya.
        coverUrl: p.images[this.gallery()[0] ?? 0] ?? null,
        notes: this.notes().trim() || null,
        designs: this.customizable() ? this.designs() : [],
      },
      this.quantity(),
    );
    if (this.designs().length) {
      this.designs.set([]);
      this.notes.set('');
      this.slotsKey.update((k) => k + 1);
    }
    this.cart.open.set(true);
  }

  /** Desde la barra fija: si falta elegir, lleva al selector; si no, añade. */
  protected dockAdd(): void {
    if (this.pending()) {
      this.missing.set(true);
      this.buyRef()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    this.add();
  }

  protected id(p: PublicProductDto): string {
    return `foto-${p.id}`;
  }
}

/** Producto en schema.org: Google puede mostrar precio, disponibilidad y fotos. */
function productJsonLd(p: PublicProductDto, storeName: string, url: string, images: string[], prices: number[]): object {
  const available = p.variants.length ? p.variants.some((v) => v.available) : p.available;
  const availability = `https://schema.org/${!available ? 'OutOfStock' : p.madeToOrder ? 'MadeToOrder' : 'InStock'}`;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    sku: p.code,
    url,
    image: images.slice(0, 6).map((src) => new URL(src, url).href),
    ...(p.description ? { description: p.description } : {}),
    ...(p.category ? { category: p.category.name } : {}),
    brand: { '@type': 'Brand', name: storeName },
    offers:
      low === high
        ? { '@type': 'Offer', url, price: low.toFixed(2), priceCurrency: 'BOB', availability }
        : { '@type': 'AggregateOffer', url, lowPrice: low.toFixed(2), highPrice: high.toFixed(2), priceCurrency: 'BOB', offerCount: prices.length, availability },
  };
}

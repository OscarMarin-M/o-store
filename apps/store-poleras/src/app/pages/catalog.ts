import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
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
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { ProductCardDto, StorefrontSort } from '@o-stores/contracts';
import { MODULE_FILTERS, type ModuleFilter } from '@o-stores/contracts/modules/definitions';
import { filterOptions } from '@o-stores/contracts/modules/fields';
import { CatalogApi, Seo, StoreContext } from '@o-stores/storefront-core';
import { NavigationMemory, type ListSnapshot } from '../navigation-memory';
import { SpProductCard } from '../ui/product-card';

const SORTS: { value: StorefrontSort; label: string }[] = [
  { value: 'new', label: 'Lo más nuevo' },
  { value: 'price_asc', label: 'Precio: menor a mayor' },
  { value: 'price_desc', label: 'Precio: mayor a menor' },
  { value: 'name', label: 'Nombre' },
];

/** Catálogo completo o de una categoría; los filtros viven en la URL. */
@Component({
  selector: 'sp-catalog',
  imports: [RouterLink, SpProductCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sp-page">
      <header class="head">
        @if (category(); as c) {
          @if (c.parent) {
            <a class="crumb" [routerLink]="['/categoria', c.parent.slug]">{{ c.parent.name }}</a>
          }
          <h1>{{ c.name }}</h1>
        } @else {
          <h1>{{ q() ? 'Resultados para «' + q() + '»' : 'Todo el catálogo' }}</h1>
        }
      </header>

      <form class="filters" role="search" (submit)="$event.preventDefault()">
        <label class="search">
          <span class="visually-hidden">Buscar</span>
          <input class="sp-input" type="search" placeholder="Buscar por nombre o código" [value]="q()" (change)="set('buscar', $any($event.target).value)" />
        </label>
        @for (f of filters(); track f.key) {
          <label>
            <span class="visually-hidden">{{ label(f) }}</span>
            <select class="sp-input" (change)="set(f.param, $any($event.target).value)">
              <option value="" [selected]="!param(f.param)">{{ label(f) }}: todas</option>
              @for (o of options(f); track o.value) {
                <option [value]="o.value" [selected]="param(f.param) === o.value">{{ o.label }}</option>
              }
            </select>
          </label>
        }
        @if (hasSales()) {
          <button type="button" class="sale" [attr.aria-pressed]="sale()" (click)="set('oferta', sale() ? '' : 'si')">En oferta</button>
        }
        <label>
          <span class="visually-hidden">Ordenar</span>
          <select class="sp-input" (change)="set('orden', $any($event.target).value === 'new' ? '' : $any($event.target).value)">
            @for (s of sorts; track s.value) {
              <option [value]="s.value" [selected]="sort() === s.value">{{ s.label }}</option>
            }
          </select>
        </label>
      </form>

      @if (items().length) {
        <div class="grid" [attr.aria-busy]="loadingMore()">
          @for (p of items(); track p.id) {
            <sp-product-card [product]="p" />
          }
        </div>
        @if (next()) {
          <div #more class="more">
            <button type="button" class="sp-button" [disabled]="loadingMore()" (click)="loadMore()">
              {{ loadingMore() ? 'Cargando…' : 'Ver más' }}
            </button>
          </div>
        }
      } @else if (first.status() === 'resolved') {
        <div class="empty">
          <p>{{ filtered() ? 'No hay productos con estos filtros.' : category() ? 'Aún no hay productos en esta categoría.' : 'Aún no hay productos publicados.' }}</p>
          @if (filtered()) {
            <a class="sp-button" [routerLink]="[]">Quitar filtros</a>
          }
        </div>
      } @else if (first.status() === 'error') {
        <p class="empty">No se pudo cargar el catálogo. Vuelve a intentarlo en un momento.</p>
      } @else {
        <p class="empty sp-muted">Cargando…</p>
      }
    </div>
  `,
  styles: `
    .head {
      padding: var(--sp-space-6) 0 var(--sp-space-4);
    }
    .crumb {
      display: inline-block;
      margin-bottom: var(--sp-space-2);
      color: var(--sp-heather);
    }
    h1 {
      font-size: clamp(2rem, 6vw, 3.25rem);
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-space-2);
      margin-bottom: var(--sp-space-5);
    }
    .filters label {
      flex: 1 1 160px;
    }
    .filters .search {
      flex: 2 1 240px;
    }
    /* Filtro de un toque: pastilla que, elegida, toma el color de la tienda (lo elegido). */
    .sale {
      min-height: 48px;
      padding: 0 var(--sp-space-4);
      border: 1px solid var(--sp-seam);
      border-radius: 999px;
      background: var(--sp-ink);
      color: var(--sp-cotton);
      transition: border-color 150ms ease;
    }
    .sale:hover {
      border-color: color-mix(in srgb, var(--sp-heather) 50%, var(--sp-seam));
    }
    .sale[aria-pressed='true'] {
      border-color: var(--sf-store-color);
      background: color-mix(in srgb, var(--sf-store-color) 18%, var(--sp-ink));
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--sp-space-5) var(--sp-space-3);
    }
    @media (min-width: 640px) {
      .grid {
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: var(--sp-space-5) var(--sp-space-4);
      }
    }
    .more {
      display: flex;
      justify-content: center;
      padding: var(--sp-space-6) 0;
    }
    .empty {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--sp-space-3);
      padding: var(--sp-space-6) 0;
    }
  `,
})
export class CatalogPage {
  private readonly catalog = inject(CatalogApi);
  private readonly context = inject(StoreContext);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly seo = inject(Seo);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly memory = inject(NavigationMemory);

  /** De la ruta /categoria/:slug; vacío en /productos. */
  readonly slug = input<string>();

  protected readonly sorts = SORTS;
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  protected readonly q = computed(() => this.params().get('buscar') ?? '');
  protected readonly sort = computed(() => {
    const s = this.params().get('orden') as StorefrontSort | null;
    return s && SORTS.some((x) => x.value === s) ? s : 'new';
  });
  /** Filtros de los módulos activos de la tienda (prenda, corte…). */
  protected readonly filters = computed(() => {
    const modules = this.context.store()?.modules ?? [];
    return MODULE_FILTERS.filter((f) => modules.includes(f.module) && f.field.type !== 'boolean');
  });
  /** Solo en oferta (?oferta=si). */
  protected readonly sale = computed(() => !!this.params().get('oferta'));
  /** El filtro «En oferta» solo aparece si hay alguna: nunca lleva a una lista vacía. */
  private readonly sales = resource({ loader: () => this.catalog.products({ sale: true, limit: 1 }) });
  protected readonly hasSales = computed(() => this.sale() || !!this.sales.value()?.items.length);
  protected readonly filtered = computed(() => !!this.q() || this.sale() || this.filters().some((f) => !!this.param(f.param)));

  private readonly categories = resource({ loader: () => this.catalog.categories() });
  protected readonly category = computed(() => {
    const slug = this.slug();
    const list = this.categories.value() ?? [];
    const c = slug ? list.find((x) => x.slug === slug) : undefined;
    if (!c) return null;
    const parent = c.parentId ? list.find((x) => x.id === c.parentId) : undefined;
    return { name: c.name, parent: parent ? { name: parent.name, slug: parent.slug } : null };
  });

  private readonly query = computed(() => ({
    q: this.q() || undefined,
    category: this.slug() || undefined,
    sort: this.sort(),
    sale: this.sale() || undefined,
    filters: Object.fromEntries(
      this.filters()
        .filter((f) => this.param(f.param))
        .map((f) => [f.key, this.param(f.param) as string]),
    ),
  }));

  /** Identifica la lista (categoría + filtros) para recordarla al volver de una ficha. */
  private readonly key = computed(() => JSON.stringify([this.slug() ?? '', this.query()]));
  /** Lo que ya estaba cargado si se vuelve con «atrás»; al cambiar de filtros se olvida. */
  private readonly restored = linkedSignal<string, ListSnapshot | null>({
    source: this.key,
    // untracked: restore() lee la navegación en curso, que no debe volver a calcular esto al terminar.
    computation: (key, prev) => (prev ? null : untracked(() => this.memory.restore(key))),
  });

  /** Primera página: se pinta en el servidor (no se pide si se recuperó la lista). */
  protected readonly first = resource({
    params: () => (this.restored() ? undefined : this.query()),
    loader: ({ params }) => this.catalog.products(params),
  });
  /** Las siguientes se añaden al final; al cambiar filtros vuelve a la primera. */
  protected readonly items = linkedSignal<ProductCardDto[]>(() => this.restored()?.items ?? this.first.value()?.items ?? []);
  protected readonly next = linkedSignal<string | null>(() => this.restored()?.next ?? this.first.value()?.nextCursor ?? null);
  protected readonly loadingMore = signal(false);
  private readonly more = viewChild<ElementRef<HTMLElement>>('more');

  constructor() {
    // Volver atrás: la lista ya está pintada con lo de antes; se baja al mismo punto.
    const back = this.restored();
    if (back) afterNextRender(() => window.scrollTo({ top: back.scrollY, behavior: 'instant' }));
    if (this.browser) {
      // Copia viva de la lista: al destruirse la página, el resource ya se ha vaciado.
      let shown: Omit<ListSnapshot, 'scrollY'> | null = null;
      effect(() => (shown = { key: this.key(), items: this.items(), next: this.next() }));
      inject(DestroyRef).onDestroy(() => shown && this.memory.save(shown));
    }
    // Buscadores: la categoría con su foto; una categoría que no existe da 404 y
    // una búsqueda no se indexa (los filtros no cambian la canónica, que va sin ?).
    effect(() => {
      const slug = this.slug();
      const store = this.context.store();
      if (!store || (slug && !this.categories.hasValue())) return;
      const category = this.category();
      if (slug && !category) return this.seo.notFound();
      const name = category?.name ?? 'Productos';
      this.seo.set({
        title: this.q() ? `Buscar «${this.q()}»` : name,
        description: category ? `${category.name} en ${store.name}. ${store.tagline ?? ''}` : `Todo el catálogo de ${store.name}. ${store.tagline ?? ''}`,
        image: this.items().find((p) => p.coverUrl)?.coverUrl ?? null,
        noindex: !!this.q(),
      });
    });
    // Al acercarse al final, carga la siguiente página sola (el botón queda por si acaso).
    if (this.browser && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) void this.loadMore();
      }, { rootMargin: '600px' });
      effect(() => {
        observer.disconnect();
        const el = this.more()?.nativeElement;
        if (el) observer.observe(el);
      });
      inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
  }

  protected param(name: string): string | null {
    return this.params().get(name);
  }

  protected label(f: ModuleFilter): string {
    return f.field.filterLabel ?? f.field.label;
  }

  protected options(f: ModuleFilter) {
    return filterOptions(f.field);
  }

  protected set(name: string, value: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [name]: value.trim() || null },
      queryParamsHandling: 'merge',
    });
  }

  protected async loadMore(): Promise<void> {
    const cursor = this.next();
    if (!cursor || this.loadingMore()) return;
    this.loadingMore.set(true);
    try {
      const page = await this.catalog.products({ ...this.query(), cursor });
      this.items.update((list) => [...list, ...page.items]);
      this.next.set(page.nextCursor);
    } finally {
      this.loadingMore.set(false);
    }
  }
}

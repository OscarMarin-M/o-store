import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  MODULE_FILTERS,
  PRODUCT_SORTS,
  filterOptions,
  type CategoryDto,
  type ModuleFilter,
  type ProductStatus,
} from '@o-stores/contracts';
import { CategoriesApi, categoryPath, categoryTree } from '../categories/categories-api';
import { formatDay } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI, injectListState, listData } from '../../ui/ui';
import { ProductsApi, STATUS_LABELS, STATUS_TONES } from './products-api';

type Filter = 'current' | ProductStatus;

/** Filtros de todos los módulos con su nombre en la URL (corte, tecnica…), vacíos por defecto. */
const MODULE_FILTER_DEFAULTS: Record<string, string> = Object.fromEntries(
  MODULE_FILTERS.map((f) => [f.param, '']),
);

@Component({
  selector: 'os-products-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './products-page.html',
  styleUrl: './products-page.scss',
})
export class ProductsPage {
  private readonly api = inject(ProductsApi);
  private readonly categoriesApi = inject(CategoriesApi);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly money = formatMoney;
  protected readonly day = formatDay;

  protected readonly filters: { value: Filter; label: string }[] = [
    { value: 'current', label: 'En uso' },
    { value: 'active', label: 'Publicados' },
    { value: 'draft', label: 'Borradores' },
    { value: 'archived', label: 'Archivados' },
  ];

  /** Búsqueda, filtros, orden y página, guardados en la URL. */
  protected readonly list = injectListState({
    sorts: PRODUCT_SORTS,
    sort: 'updatedAt',
    dir: 'desc',
    // Lo modificado hace poco y lo que tiene más stock, primero.
    firstDir: { updatedAt: 'desc', stock: 'desc' },
    // estado: 'current' = todo menos archivados. categoria: '' = todas, 'none' = sin categoría.
    // Los de módulo (corte, tecnica…) solo se usan si la tienda tiene el módulo.
    filters: { ...MODULE_FILTER_DEFAULTS, estado: 'current', categoria: '' } as Record<string, string> & {
      estado: Filter;
      categoria: string;
    },
  });

  /** En móvil, los filtros de selección se muestran al pulsar «Filtros». */
  protected readonly filtersOpen = signal(false);
  /** Cuántos filtros de selección hay puestos (sin contar búsqueda ni estado). */
  protected readonly activeFilters = computed(
    () => Object.entries(this.list.filters()).filter(([key, value]) => key !== 'estado' && !!value).length,
  );

  /** Filtros de los módulos activos de la tienda. */
  protected readonly moduleFilters = computed(() => {
    const modules = this.store()?.modules ?? [];
    return MODULE_FILTERS.filter((f) => modules.includes(f.module));
  });
  protected readonly filterOptions = (f: ModuleFilter) => filterOptions(f.field);
  protected readonly filterLabel = (f: ModuleFilter) => f.field.filterLabel ?? f.field.label;

  protected readonly products = listData(
    () => {
      const id = this.store()?.id;
      if (!id) return undefined;
      const filters = this.list.filters();
      const { estado, categoria } = filters;
      // Clave de la API (apparel.fit) ← parámetro de la URL (corte).
      const moduleQuery = Object.fromEntries(
        this.moduleFilters()
          .filter((f) => filters[f.param])
          .map((f) => [f.key, filters[f.param]]),
      );
      return {
        storeId: id,
        query: {
          q: this.list.q() || undefined,
          status: estado === 'current' ? undefined : estado,
          categoryId: categoria || undefined,
          page: this.list.page(),
          pageSize: this.list.pageSize(),
          sort: this.list.sort(),
          dir: this.list.dir(),
          ...moduleQuery,
        },
      };
    },
    ({ storeId, query }) => this.api.list(storeId, query),
    { state: this.list },
  );

  protected readonly categories = signal<CategoryDto[]>([]);
  protected readonly categoryTree = computed(() => categoryTree(this.categories()));
  protected readonly categoryName = (id: string | null) => categoryPath(this.categories(), id);

  constructor() {
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.loadCategories(id));
    });
  }

  protected open(id: string): void {
    void this.router.navigate(['/tienda', this.store()?.id, 'productos', id]);
  }

  private async loadCategories(storeId: string): Promise<void> {
    try {
      const list = await this.categoriesApi.list(storeId);
      this.categories.set(list);
      // Un filtro de otra tienda (al cambiar de tienda) no tiene sentido aquí.
      const current = this.list.filters().categoria;
      if (current && current !== 'none' && !list.some((c) => c.id === current)) {
        this.list.set({ filters: { categoria: '' } }, { replaceUrl: true });
      }
    } catch {
      // Sin categorías la lista sigue sirviendo; solo falta el filtro.
      this.categories.set([]);
    }
  }
}

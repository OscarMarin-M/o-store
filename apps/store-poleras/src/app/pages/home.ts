import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogApi, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from '../ui/icon';
import { SpProductCard } from '../ui/product-card';
import { SpValueBand } from '../ui/value-band';

const DEFAULT_TAGLINE = 'Guiños para los que entienden.';

@Component({
  selector: 'sp-home',
  imports: [RouterLink, SpProductCard, SpValueBand, SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class HomePage {
  private readonly catalog = inject(CatalogApi);
  private readonly context = inject(StoreContext);
  protected readonly money = formatBs;

  protected readonly tagline = computed(() => this.context.store()?.tagline || DEFAULT_TAGLINE);

  protected readonly news = resource({ loader: () => this.catalog.products({ sort: 'new', limit: 8 }) });

  /** Colecciones (categorías con productos), cada una con la foto de cerca de su primer emblema. */
  protected readonly collections = resource({
    loader: async () => {
      const list = (await this.catalog.categories()).filter((c) => !c.parentId && c.productCount > 0).slice(0, 4);
      return Promise.all(
        list.map(async (c) => {
          const first = (await this.catalog.products({ category: c.slug, limit: 1 })).items[0];
          return { ...c, image: first?.hoverUrl ?? first?.coverUrl ?? null };
        }),
      );
    },
  });

  /** Nombres para la cinta: las colecciones, repetidas para que no se note el corte. */
  protected readonly ribbon = computed(() => {
    const names = (this.collections.value() ?? []).map((c) => c.name);
    const base = names.length ? names : ['Anime', 'Música', 'Series', 'Memes'];
    return [...base, ...base, ...base, ...base];
  });

  /** La novedad que se pone en grande: la primera con foto y disponible. */
  protected readonly featured = computed(
    () => (this.news.value()?.items ?? []).find((p) => p.coverUrl && p.available) ?? null,
  );
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogApi, Seo, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from '../ui/icon';
import { SpProductCard } from '../ui/product-card';
import { SpValueBand } from '../ui/value-band';

const DEFAULT_TAGLINE = 'Lo que te gusta, en pequeño.';
/** Lo mismo que dice la portada bajo el lema. */
const LEAD = 'Poleras y sudaderas con un emblema pequeño, del lado del corazón. Lo que te gusta, dicho en voz baja.';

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
  private readonly seo = inject(Seo);
  protected readonly money = formatBs;
  protected readonly lead = LEAD;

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

  constructor() {
    // Al compartir la tienda sale la novedad destacada; Google recibe nombre, redes y buscador.
    effect(() => {
      const store = this.context.store();
      if (!store) return;
      const url = this.seo.absolute('/');
      const social = [
        store.instagram && `https://www.instagram.com/${store.instagram}`,
        store.tiktok && `https://www.tiktok.com/@${store.tiktok}`,
      ].filter((x): x is string => !!x);
      this.seo.set({
        description: `${this.tagline()} ${LEAD}`,
        image: this.featured()?.coverUrl ?? null,
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'OnlineStore',
            name: store.name,
            url,
            ...(store.logoUrl ? { logo: store.logoUrl } : {}),
            ...(social.length ? { sameAs: social } : {}),
          },
          {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: store.name,
            url,
            potentialAction: {
              '@type': 'SearchAction',
              target: `${this.seo.absolute('/productos')}?buscar={search_term_string}`,
              'query-input': 'required name=search_term_string',
            },
          },
        ],
      });
    });
  }
}

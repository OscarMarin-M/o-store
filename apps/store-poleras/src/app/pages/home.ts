import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogApi, formatBs } from '@o-stores/storefront-core';
import { SpProductCard } from '../ui/product-card';
import { SpValueBand } from '../ui/value-band';

@Component({
  selector: 'sp-home',
  imports: [RouterLink, SpProductCard, SpValueBand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let latest = news.value()?.items ?? [];
    <section class="hero sp-page">
      <div class="copy">
        <h1>Poleras y sudaderas con diseño</h1>
        <p class="lead">Elige el diseño, encuentra tu talla con la guía de medidas y recíbelo en casa o recógelo.</p>
        <div class="actions">
          <a class="sp-button sp-button-buy" routerLink="/productos">Ver el catálogo</a>
          @for (c of categories.value() ?? []; track c.id) {
            <a class="sp-button" [routerLink]="['/categoria', c.slug]">{{ c.name }}</a>
          }
        </div>
      </div>
      @if (featured(); as f) {
        <a class="feature sp-proof" [routerLink]="['/producto', f.slug]">
          <img [src]="f.coverUrl" [alt]="f.name" fetchpriority="high" />
          <span class="feature-label">
            <span>{{ f.name }}</span>
            <span class="sp-price">{{ money(f.priceFrom) }}</span>
          </span>
        </a>
      }
    </section>

    <section class="sp-page values" aria-label="Por qué comprar aquí">
      <sp-value-band />
    </section>

    @if (latest.length) {
      <section class="sp-page news" aria-labelledby="news-title">
        <div class="head">
          <h2 id="news-title">Recién estampado</h2>
          <a routerLink="/productos">Ver todo</a>
        </div>
        <div class="grid">
          @for (p of latest; track p.id) {
            <sp-product-card [product]="p" />
          }
        </div>
      </section>
    } @else if (news.status() === 'resolved') {
      <p class="sp-page sp-muted">Pronto habrá diseños nuevos por aquí.</p>
    }

    <section class="sp-page how" aria-labelledby="how-title">
      <h2 id="how-title">Cómo comprar</h2>
      <ol>
        <li><span class="n">1</span><strong>Elige diseño y talla.</strong> La guía de medidas está en cada prenda.</li>
        <li><span class="n">2</span><strong>Haz tu pedido.</strong> Sin crear cuenta: solo tu nombre y tu celular.</li>
        <li><span class="n">3</span><strong>Paga con QR.</strong> Te escribimos por WhatsApp para confirmar y te enviamos el QR.</li>
        <li><span class="n">4</span><strong>Recíbelo.</strong> Recógelo en La Paz o en la terminal de tu ciudad.</li>
      </ol>
    </section>
  `,
  styles: `
    .hero {
      display: grid;
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
      align-items: center;
      gap: var(--sp-space-6);
      padding: var(--sp-space-6) 0 var(--sp-space-7);
    }
    @media (max-width: 760px) {
      .hero {
        grid-template-columns: 1fr;
        padding-top: var(--sp-space-5);
      }
    }
    h1 {
      max-width: 11ch;
      font-size: var(--sp-text-2xl);
      font-stretch: 62%;
      font-weight: 850;
      line-height: 0.92;
      text-transform: uppercase;
    }
    .lead {
      max-width: 40ch;
      margin-top: var(--sp-space-4);
      color: var(--sp-heather);
      font-size: var(--sp-text-lg);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-space-2);
      margin-top: var(--sp-space-5);
    }
    .feature {
      display: block;
      width: min(100%, 560px);
      justify-self: center;
      text-decoration: none;
      // El único momento de entrada: la prenda se asienta al cargar.
      animation: settle 520ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    @keyframes settle {
      from {
        opacity: 0;
        transform: translateY(16px) rotate(-1.5deg);
      }
    }
    .feature img {
      width: 100%;
      aspect-ratio: 4 / 5;
      object-fit: cover;
      border-radius: var(--sp-radius);
    }
    .feature-label {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-space-3);
      margin-top: var(--sp-space-2);
      font-size: var(--sp-text-lg);
    }
    .values {
      margin-bottom: var(--sp-space-7);
    }
    .news .head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      margin-bottom: var(--sp-space-4);
    }
    h2 {
      font-size: var(--sp-text-xl);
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
    @media (max-width: 760px) {
      .feature {
        width: min(100%, 320px);
      }
    }
    .how {
      margin-top: var(--sp-space-7);
    }
    .how h2 {
      margin-bottom: var(--sp-space-4);
    }
    .how ol {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: var(--sp-space-4);
      margin: 0;
      padding: 0;
      list-style: none;
      counter-reset: none;
    }
    .how li {
      color: var(--sp-heather);
      line-height: 1.5;
    }
    .how strong {
      display: block;
      color: var(--sp-cotton);
      font-size: var(--sp-text-lg);
      font-stretch: var(--sp-condensed);
    }
    .how .n {
      display: inline-grid;
      place-items: center;
      width: 32px;
      height: 32px;
      margin-bottom: var(--sp-space-2);
      border: 1px solid var(--sf-store-color);
      border-radius: 3px;
      color: var(--sp-cotton);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class HomePage {
  private readonly catalog = inject(CatalogApi);
  protected readonly money = formatBs;

  protected readonly news = resource({ loader: () => this.catalog.products({ sort: 'new', limit: 8 }) });
  protected readonly categories = resource({
    loader: async () => (await this.catalog.categories()).filter((c) => !c.parentId && c.productCount > 0).slice(0, 3),
  });
  /** La novedad con foto que se pone en grande. */
  protected readonly featured = computed(() => (this.news.value()?.items ?? []).find((p) => p.coverUrl && p.available) ?? null);
}

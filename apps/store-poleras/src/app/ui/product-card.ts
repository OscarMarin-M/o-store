import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductCardDto } from '@o-stores/contracts';
import { formatBs } from '@o-stores/storefront-core';

/** Tarjeta del catálogo: foto (la segunda al pasar el cursor), nombre y precio. */
@Component({
  selector: 'sp-product-card',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = product();
    <a class="card" [routerLink]="['/producto', p.slug]" [class.sold-out]="!p.available">
      <span class="media" [style.view-transition-name]="'foto-' + p.id">
        @if (p.coverUrl) {
          <img class="cover" [src]="p.coverUrl" [alt]="p.name" loading="lazy" />
          @if (p.hoverUrl) {
            <img class="hover" [src]="p.hoverUrl" alt="" loading="lazy" />
          }
        } @else {
          <span class="no-photo" aria-hidden="true">{{ initial() }}</span>
        }
        @if (!p.available) {
          <span class="tag">Agotado</span>
        }
      </span>
      <span class="name">{{ p.name }}</span>
      <span class="sp-price">{{ price() }}</span>
    </a>
  `,
  styles: `
    .card {
      display: flex;
      flex-direction: column;
      gap: var(--sp-space-1);
      text-decoration: none;
    }
    .media {
      position: relative;
      display: block;
      aspect-ratio: 4 / 5;
      overflow: hidden;
      border-radius: var(--sp-radius);
      background: var(--sp-loom);
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      transition: transform 400ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    @media (hover: hover) {
      .card:hover img {
        transform: scale(1.04);
      }
    }
    .hover {
      position: absolute;
      inset: 0;
      opacity: 0;
      transition: opacity 200ms ease;
    }
    @media (hover: hover) {
      .card:hover .hover {
        opacity: 1;
      }
    }
    .no-photo {
      display: grid;
      place-items: center;
      height: 100%;
      color: var(--sp-seam);
      font-size: 4rem;
      font-stretch: var(--sp-condensed);
      font-weight: 800;
    }
    .tag {
      position: absolute;
      top: var(--sp-space-2);
      left: var(--sp-space-2);
      padding: 2px var(--sp-space-2);
      border-radius: var(--sp-radius);
      background: var(--sp-ink);
      font-size: var(--sp-text-sm);
      font-weight: 600;
    }
    .sold-out img {
      opacity: 0.55;
    }
    .name {
      margin-top: var(--sp-space-1);
      line-height: 1.25;
    }
    .sp-price {
      font-size: var(--sp-text-lg);
    }
  `,
})
export class SpProductCard {
  readonly product = input.required<ProductCardDto>();
  protected readonly initial = computed(() => this.product().name.charAt(0));
  protected readonly price = computed(() => {
    const p = this.product();
    return p.priceFrom === p.priceTo ? formatBs(p.priceFrom) : `Desde ${formatBs(p.priceFrom)}`;
  });
}

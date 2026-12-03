import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductCardDto } from '@o-stores/contracts';
import { formatBs } from '@o-stores/storefront-core';

/**
 * Tarjeta del catálogo. Al pasar el cursor, la foto se funde con la segunda (el
 * emblema de cerca): lo que de verdad se quiere ver de una prenda sutil.
 */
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
      <span class="row">
        <span class="name">{{ p.name }}</span>
        <span class="sp-price">{{ price() }}</span>
      </span>
    </a>
  `,
  styles: `
    :host {
      display: block;
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: var(--sp-space-3);
      text-decoration: none;
    }
    .media {
      position: relative;
      display: block;
      aspect-ratio: 4 / 5;
      overflow: hidden;
      border-radius: var(--sp-radius-lg);
      background: var(--sp-studio);
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      transition: transform 900ms var(--sp-ease), opacity 500ms ease;
    }
    .hover {
      position: absolute;
      inset: 0;
      opacity: 0;
      transform: scale(1.12);
    }
    @media (hover: hover) {
      .card:hover .cover {
        transform: scale(1.06);
      }
      .card:hover .hover {
        opacity: 1;
        transform: scale(1);
      }
    }
    .no-photo {
      display: grid;
      place-items: center;
      height: 100%;
      color: #8f8a96;
      font-family: var(--sp-display);
      font-size: 4rem;
      font-weight: 300;
    }
    .tag {
      position: absolute;
      top: var(--sp-space-3);
      left: var(--sp-space-3);
      padding: 2px var(--sp-space-3);
      border-radius: 999px;
      background: rgb(21 18 26 / 0.86);
      color: #eee8dc;
      font-size: var(--sp-text-sm);
    }
    .sold-out img {
      opacity: 0.55;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 2px var(--sp-space-3);
    }
    .name {
      line-height: 1.3;
    }
    .sp-price {
      color: var(--sp-heather);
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

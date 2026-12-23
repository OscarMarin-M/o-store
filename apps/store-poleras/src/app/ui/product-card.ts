import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductCardDto } from '@o-stores/contracts';
import { discountPercent } from '@o-stores/contracts/offers';
import { SfPhoto, formatBs } from '@o-stores/storefront-core';

/**
 * Tarjeta del catálogo. Al pasar el cursor, la foto se funde con la segunda (el
 * emblema de cerca): lo que de verdad se quiere ver de una prenda sutil.
 */
@Component({
  selector: 'sp-product-card',
  imports: [RouterLink, SfPhoto],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = product();
    <a class="card" [routerLink]="['/producto', p.slug]" [class.sold-out]="!p.available">
      <span class="media" [style.view-transition-name]="morph() ? 'foto-' + p.id : null">
        @if (p.coverUrl) {
          <img class="cover" [sfPhoto]="p.coverUrl" sizes="(max-width: 800px) 47vw, 315px" [alt]="p.name" loading="lazy" />
          @if (p.hoverUrl) {
            <img class="hover" [sfPhoto]="p.hoverUrl" sizes="(max-width: 800px) 47vw, 315px" alt="" loading="lazy" />
          }
        } @else {
          <span class="no-photo" aria-hidden="true">{{ initial() }}</span>
        }
        @if (!p.available) {
          <span class="tag">Agotado</span>
        } @else if (discount()) {
          <span class="tag">−{{ discount() }} %</span>
        }
      </span>
      <span class="row">
        <span class="name">{{ p.name }}</span>
        <span class="prices">
          <span class="sp-price" [class.now]="discount()">{{ price() }}</span>
          @if (discount()) {
            <s class="was"><span class="visually-hidden">Antes </span>{{ was() }}</s>
          }
        </span>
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
    /* Oferta: el precio que se paga sube al color del texto y el de antes queda tachado y menor. */
    .prices {
      display: flex;
      align-items: baseline;
      gap: var(--sp-space-2);
    }
    .sp-price.now {
      color: var(--sp-cotton);
    }
    .was {
      color: var(--sp-heather);
      font-size: var(--sp-text-sm);
    }
  `,
})
export class SpProductCard {
  readonly product = input.required<ProductCardDto>();
  /** La foto viaja a la ficha al abrirla; false si la misma prenda ya está en otra lista de la página. */
  readonly morph = input(true);
  protected readonly initial = computed(() => this.product().name.charAt(0));
  protected readonly discount = computed(() => discountPercent(this.product().priceFrom, this.product().compareAtBob));
  protected readonly was = computed(() => formatBs(this.product().compareAtBob ?? 0));
  protected readonly price = computed(() => {
    const p = this.product();
    return p.priceFrom === p.priceTo ? formatBs(p.priceFrom) : `Desde ${formatBs(p.priceFrom)}`;
  });
}

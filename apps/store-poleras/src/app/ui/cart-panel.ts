import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PLATFORM_ID,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MAX_UNITS_PER_PRODUCT } from '@o-stores/contracts/order-limits';
import { promotionLabel } from '@o-stores/contracts/promotion-text';
import { Cart, SfPhoto, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from './icon';

/** Carrito como panel lateral: se abre al añadir algo, sin salir de la página. */
@Component({
  selector: 'sp-cart-panel',
  imports: [RouterLink, SfPhoto, SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Clic en el fondo: atajo de ratón; con teclado se cierra con Escape (dialog nativo). -->
    <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
    <dialog #dialog class="drawer" aria-labelledby="cart-title" (close)="cart.open.set(false)" (click)="onBackdrop($event)">
      <div class="inner">
        <header>
          <h2 id="cart-title">Tu carrito</h2>
          <button type="button" class="icon" (click)="cart.open.set(false)" aria-label="Cerrar el carrito">
            <sp-icon name="close" />
          </button>
        </header>

        @if (cart.lines().length) {
          <ul class="lines">
            @for (line of cart.lines(); track line.key) {
              <li [class.fresh]="cart.lastAdded()?.key === line.key">
                <a class="thumb" [routerLink]="['/producto', line.slug]" (click)="cart.open.set(false)" tabindex="-1">
                  @if (line.coverUrl) {
                    <img [sfPhoto]="line.coverUrl" sizes="80px" alt="" />
                  }
                </a>
                <div class="info">
                  <a class="name" [routerLink]="['/producto', line.slug]" (click)="cart.open.set(false)">{{ line.name }}</a>
                  @if (line.variantLabel) {
                    <span class="sp-muted">{{ line.variantLabel }}</span>
                  }
                  @if (line.designs?.length) {
                    <span class="sp-muted note">Con tu diseño: {{ designNames(line.designs!) }}</span>
                  }
                  @if (line.notes) {
                    <span class="sp-muted note">{{ line.notes }}</span>
                  }
                  <div class="row">
                    <div class="stepper" role="group" [attr.aria-label]="'Cantidad de ' + line.name">
                      <button type="button" (click)="cart.setQuantity(line.key, line.quantity - 1)" [attr.aria-label]="line.quantity === 1 ? 'Quitar ' + line.name : 'Una menos'">
                        <sp-icon [name]="line.quantity === 1 ? 'trash' : 'minus'" />
                      </button>
                      <span aria-live="polite">{{ line.quantity }}</span>
                      <button type="button" [disabled]="!cart.room(line.productId)" (click)="cart.setQuantity(line.key, line.quantity + 1)" aria-label="Una más">
                        <sp-icon name="plus" />
                      </button>
                    </div>
                    <span class="sp-price">{{ money(line.priceBob * line.quantity) }}</span>
                  </div>
                  @if (!cart.room(line.productId)) {
                    <span class="sp-muted note">Es el máximo por pedido: {{ max }}, sumando tallas y colores.</span>
                  }
                </div>
              </li>
            }
          </ul>
          <footer>
            @if (cart.promotions().hint; as hint) {
              <p class="hint" role="status"><sp-icon name="tag" />{{ hint }}</p>
            }
            @if (cart.promotions().applied.length) {
              <p class="part"><span>Subtotal</span> <span class="sp-price">{{ money(cart.subtotal()) }}</span></p>
              @for (a of cart.promotions().applied; track a.id) {
                <p class="part promo"><span>{{ promotionLabel(a) }}</span> <span class="sp-price">−{{ money(a.saving) }}</span></p>
              }
            }
            <p class="subtotal"><span>{{ cart.discount() ? 'Total sin envío' : 'Subtotal' }}</span> <span class="sp-price">{{ money(cart.total()) }}</span></p>
            <p class="sp-muted small">El envío se calcula al elegir cómo lo recibes.</p>
            <button type="button" class="sp-button sp-button-buy" (click)="checkout()">Ir a pagar</button>
            <button type="button" class="sp-link-button keep" (click)="cart.open.set(false)">Seguir mirando</button>
          </footer>
        } @else {
          <div class="empty">
            <p>Tu carrito está vacío.</p>
            <a class="sp-button" routerLink="/productos" (click)="cart.open.set(false)">Ver el catálogo</a>
          </div>
        }
      </div>
    </dialog>
  `,
  styles: `
    .drawer {
      width: min(420px, 100vw);
      max-width: none;
      height: 100dvh;
      max-height: none;
      margin: 0 0 0 auto;
      padding: 0;
      border: 0;
      border-left: 1px solid var(--sp-seam);
      background: var(--sp-ink);
      color: var(--sp-cotton);
    }
    .drawer[open] {
      animation: slide-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .drawer::backdrop {
      background: rgb(10 12 22 / 0.6);
    }
    @keyframes slide-in {
      from {
        transform: translateX(100%);
      }
    }
    .inner {
      display: flex;
      flex-direction: column;
      height: 100%;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: var(--sp-space-4);
      border-bottom: 1px solid var(--sp-seam);
    }
    h2 {
      font-size: var(--sp-text-xl);
    }
    .icon {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      border: 0;
      border-radius: var(--sp-radius);
      background: none;
      cursor: pointer;
    }
    .lines {
      flex: 1;
      margin: 0;
      padding: var(--sp-space-2) var(--sp-space-4);
      overflow-y: auto;
      list-style: none;
    }
    li {
      display: grid;
      grid-template-columns: 72px 1fr;
      gap: var(--sp-space-3);
      padding: var(--sp-space-3) 0;
      border-bottom: 1px solid var(--sp-seam);
    }
    li.fresh .thumb {
      animation: drop 240ms ease-out;
    }
    @keyframes drop {
      from {
        transform: translateY(-12px) scale(0.9);
        opacity: 0;
      }
    }
    .thumb {
      display: block;
      aspect-ratio: 4 / 5;
      overflow: hidden;
      border-radius: var(--sp-radius);
      background: var(--sp-loom);
    }
    .thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .name {
      font-weight: 600;
      text-decoration: none;
    }
    .note {
      font-size: var(--sp-text-sm);
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: var(--sp-space-2);
    }
    .stepper {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--sp-seam);
      border-radius: var(--sp-radius);
    }
    .stepper button {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border: 0;
      background: none;
      cursor: pointer;
    }
    .stepper button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .stepper span {
      min-width: 28px;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
    footer {
      display: flex;
      flex-direction: column;
      gap: var(--sp-space-2);
      padding: var(--sp-space-4);
      border-top: 1px solid var(--sp-seam);
    }
    .subtotal {
      display: flex;
      justify-content: space-between;
      font-size: var(--sp-text-lg);
    }
    .part {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-space-3);
      margin: 0;
    }
    .promo {
      color: var(--sp-ok);
    }
    .promo .sp-price {
      white-space: nowrap;
    }
    .hint {
      display: flex;
      align-items: center;
      gap: var(--sp-space-2);
      margin: 0;
      padding: var(--sp-space-2) var(--sp-space-3);
      border: 1px solid var(--sf-store-color);
      border-radius: var(--sp-radius);
      font-size: var(--sp-text-sm);
    }
    .small {
      font-size: var(--sp-text-sm);
    }
    .keep {
      align-self: center;
      margin-top: var(--sp-space-1);
    }
    .empty {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--sp-space-4);
      padding: var(--sp-space-5) var(--sp-space-4);
    }
  `,
})
export class SpCartPanel {
  protected readonly cart = inject(Cart);
  private readonly router = inject(Router);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly max = MAX_UNITS_PER_PRODUCT;
  protected readonly money = formatBs;
  protected readonly promotionLabel = promotionLabel;
  protected readonly designNames = (list: { name: string }[]) => list.map((d) => d.name).join(', ');

  constructor() {
    effect(() => {
      const open = this.cart.open();
      if (!this.browser) return;
      const dialog = this.dialog().nativeElement;
      if (open && !dialog.open) dialog.showModal();
      if (!open && dialog.open) dialog.close();
    });
  }

  /** Clic fuera del panel (en el fondo oscuro) lo cierra. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.cart.open.set(false);
  }

  protected checkout(): void {
    this.cart.open.set(false);
    void this.router.navigate(['/pagar']);
  }
}

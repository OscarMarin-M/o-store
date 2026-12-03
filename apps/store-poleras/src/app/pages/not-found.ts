import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { whatsappLink } from '@o-stores/contracts/contact';
import { StoreContext } from '@o-stores/storefront-core';

/** Dirección que no existe: se queda en ella, dice qué pasó y ofrece por dónde seguir. */
@Component({
  selector: 'sp-not-found',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sp-page missing">
      <p class="sp-muted code">404</p>
      <h1>Esta página no existe</h1>
      <p class="sp-muted">Puede que el enlace esté incompleto o que el producto ya no esté a la venta.</p>
      <div class="ways">
        <a class="sp-button sp-button-buy" routerLink="/productos">Ver todo el catálogo</a>
        <a class="sp-link-button" routerLink="/">Ir al inicio</a>
        @if (contact(); as wa) {
          <a class="sp-link-button" [href]="wa" target="_blank" rel="noopener">Preguntar por WhatsApp</a>
        }
      </div>
    </div>
  `,
  styles: `
    .missing {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--sp-space-3);
      max-width: 640px;
      padding-block: var(--sp-space-7);
    }
    .code {
      font-variant-numeric: tabular-nums;
    }
    h1 {
      font-size: clamp(2.25rem, 7vw, 3.5rem);
    }
    .ways {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-space-4);
      margin-top: var(--sp-space-3);
    }
  `,
})
export class NotFoundPage {
  private readonly context = inject(StoreContext);
  protected readonly contact = computed(() =>
    whatsappLink(this.context.store()?.whatsapp ?? null, 'Hola, busqué algo en la tienda y no lo encontré: '),
  );
}

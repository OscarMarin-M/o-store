import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  afterNextRender,
  computed,
  effect,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { whatsappNumber } from '@o-stores/contracts/contact';
import { Cart, CatalogApi, MyOrders, StoreContext } from '@o-stores/storefront-core';
import { SpCartPanel } from './ui/cart-panel';
import { SpIcon } from './ui/icon';

const THEME_KEY = 'o-stores:theme';

@Component({
  selector: 'sp-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, SpCartPanel, SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly context = inject(StoreContext);
  protected readonly cart = inject(Cart);
  protected readonly myOrders = inject(MyOrders);
  private readonly catalog = inject(CatalogApi);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly store = this.context.store;
  /** Categorías de primer nivel con productos: el menú. */
  protected readonly menu = resource({
    params: () => (this.context.status() === 'ready' ? this.context.id() : undefined),
    loader: async () => (await this.catalog.categories()).filter((c) => !c.parentId && c.productCount > 0),
  });
  protected readonly theme = signal<'dark' | 'light'>('dark');
  /** Rebote del contador al añadir algo. */
  protected readonly bump = computed(() => this.cart.lastAdded()?.at ?? 0);
  protected readonly year = new Date().getFullYear();
  /** Enlace a WhatsApp de la tienda, si lo configuró. */
  protected readonly whatsapp = computed(() => {
    const number = whatsappNumber(this.store()?.whatsapp ?? null);
    return number ? `https://wa.me/${number}` : null;
  });

  constructor() {
    // Los pedidos guardados en el navegador se leen ya hidratada la página.
    afterNextRender(() => this.myOrders.load());
    if (this.browser) {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') this.theme.set(saved);
    }
    effect(() => {
      const theme = this.theme();
      if (theme === 'light') this.document.documentElement.setAttribute('data-theme', 'light');
      else this.document.documentElement.removeAttribute('data-theme');
      if (this.browser) localStorage.setItem(THEME_KEY, theme);
    });
  }

  protected toggleTheme(): void {
    this.theme.update((t) => (t === 'dark' ? 'light' : 'dark'));
  }
}

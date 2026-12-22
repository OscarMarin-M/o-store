import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AttentionService } from '../core/attention.service';
import { AuthService } from '../core/auth.service';
import { ListMemory } from '../core/list-memory';
import { OrderAlerts } from '../core/order-alerts.service';
import { ROLE_ICONS, ROLE_LABELS } from '../core/roles';
import { AdminTitleStrategy } from '../core/title.strategy';
import { StoresService } from '../core/stores.service';
import { ThemeService } from '../core/theme.service';
import { STORE_SECTION_GROUPS, STORE_SECTIONS } from '../store/store-sections';
import { OsToaster } from '../ui/toaster';

/** La barra de progreso solo aparece si la página tarda: evita parpadeos. */
const PROGRESS_DELAY_MS = 150;

/**
 * Marco del admin: menú lateral con las tiendas y las secciones de la activa
 * (agrupadas, con lo pendiente de Pedidos), franja con el color de la tienda,
 * barra de progreso al navegar y los avisos flotantes.
 */
@Component({
  selector: 'os-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIcon, MatMenuModule, OsToaster],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  host: { '(document:keydown.escape)': 'menuOpen.set(false)' },
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly stores = inject(StoresService);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly title = inject(AdminTitleStrategy);
  private readonly document = inject(DOCUMENT);

  protected readonly menuOpen = signal(false);
  protected readonly navigating = signal(false);
  protected readonly attention = inject(AttentionService);
  protected readonly alerts = inject(OrderAlerts);

  protected readonly roleLabels = ROLE_LABELS;
  protected readonly roleIcons = ROLE_ICONS;
  /** Tu rol en la tienda activa (super_admin en todas). */
  protected readonly role = computed(() => {
    if (this.auth.isSuperAdmin()) return 'super_admin' as const;
    const store = this.stores.active();
    return store ? this.auth.roleIn(store.id) : null;
  });

  /** Secciones de la tienda activa que el rol del usuario puede ver, por bloques. */
  protected readonly groupedSections = computed(() => {
    const store = this.stores.active();
    if (!store) return [];
    const role = this.auth.roleIn(store.id);
    const visible = STORE_SECTIONS.filter(
      (s) =>
        (!s.module || store.modules.includes(s.module)) &&
        (!s.feature || role === 'super_admin' || store.features.includes(s.feature)) &&
        (role === 'super_admin' || (role !== null && s.roles.includes(role))),
    );
    return STORE_SECTION_GROUPS.map((group) => ({ group, sections: visible.filter((s) => s.group === group) })).filter(
      (g) => g.sections.length,
    );
  });

  /** Quien no ve Pedidos no recibe sus avisos ni el botón del sonido. */
  protected readonly seesOrders = computed(() => this.sees('pedidos'));

  constructor() {
    const stopWatching = this.attention.watch();
    // La pestaña lleva el mismo número que «Pedidos» en el menú.
    effect(() => this.title.setCount(this.attention.total()));
    // Al cerrar sesión: ni se sigue preguntando ni queda el número en la pestaña.
    inject(DestroyRef).onDestroy(() => {
      stopWatching();
      this.title.setCount(0);
    });
    // Empieza a recordar los filtros de las listas desde la primera página.
    inject(ListMemory);
    void this.stores.load();
    // Cuando llegan las tiendas, el título de la pestaña ya puede llevar su nombre.
    effect(() => {
      this.stores.stores();
      untracked(() => this.title.apply());
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationStart) {
        clearTimeout(timer);
        timer = setTimeout(() => this.navigating.set(true), PROGRESS_DELAY_MS);
      } else if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) {
        clearTimeout(timer);
        this.navigating.set(false);
      }
    });
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.menuOpen.set(false);
        void this.refreshAttention();
      });

    // Con el menú abierto en móvil, la página de fondo no se desplaza.
    effect(() => {
      this.document.body.style.overflow = this.menuOpen() ? 'hidden' : '';
    });
    // Al cambiar de tienda, lo pendiente se cuenta de nuevo.
    effect(() => {
      this.stores.active();
      untracked(() => void this.refreshAttention());
    });
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/entrar');
  }

  private sees(path: string): boolean {
    return this.groupedSections().some((g) => g.sections.some((s) => s.path === path));
  }

  /** Cuenta lo pendiente de Pedidos y de la Bandeja, solo si el rol las ve. */
  private refreshAttention(): Promise<void> {
    const store = this.stores.active();
    const scope = { orders: this.sees('pedidos'), whatsapp: this.sees('whatsapp') };
    if (!store || (!scope.orders && !scope.whatsapp)) {
      this.attention.clear();
      return Promise.resolve();
    }
    return this.attention.refresh(store.id, false, scope);
  }
}

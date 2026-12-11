import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { ROLES, type Role } from '@o-stores/contracts';
import { AuthService } from '../core/auth.service';
import { ROLE_CAPABILITIES, ROLE_ICONS, ROLE_LABELS } from '../core/roles';
import { StoresService } from '../core/stores.service';

/** Qué puede hacer cada rol; el tuyo (en la tienda activa) va primero y marcado. */
@Component({
  selector: 'os-roles-page',
  imports: [MatIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './roles-page.html',
  styleUrl: './roles-page.scss',
})
export class RolesPage {
  private readonly auth = inject(AuthService);
  private readonly stores = inject(StoresService);
  protected readonly labels = ROLE_LABELS;
  protected readonly icons = ROLE_ICONS;
  protected readonly capabilities = ROLE_CAPABILITIES;

  protected readonly mine = computed<Role | null>(() => {
    const store = this.stores.active();
    if (this.auth.isSuperAdmin()) return 'super_admin';
    return store ? this.auth.roleIn(store.id) : null;
  });

  protected readonly storeName = computed(() => this.stores.active()?.name ?? null);

  /** El tuyo primero; el resto en orden de más a menos permisos. */
  protected readonly ordered = computed(() => {
    const mine = this.mine();
    return mine ? [mine, ...ROLES.filter((r) => r !== mine)] : [...ROLES];
  });
}

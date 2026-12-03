import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { addMemberSchema, issuesToFields, type MemberDto, type StoreRole } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { apiFields, apiMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ConfirmService } from '../../core/confirm.service';
import { formatDay } from '../../core/dates';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';

const ROLES: { value: StoreRole; label: string; description: string }[] = [
  { value: 'store_staff', label: 'Personal', description: 'El día a día: productos y pedidos. Sin pagos, clientes, equipo ni ajustes.' },
  { value: 'store_owner', label: 'Dueño', description: 'Todo: también pagos, clientes, equipo, logo y ajustes.' },
];
const ROLE_LABEL: Record<StoreRole, string> = { store_staff: 'Personal', store_owner: 'Dueño' };

/**
 * Equipo de una tienda: quién más la administra. Es una opción que activa la
 * plataforma (Plataforma › Tiendas); sin ella, el dueño no ve esta sección y solo
 * el super_admin asigna quién administra.
 */
@Component({
  selector: 'os-team-page',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store(); as store) {
      <header class="os-page-header">
        <div>
          <h1>Equipo</h1>
          <p class="os-muted lead">Las personas que administran {{ store.name }} y lo que puede hacer cada una.</p>
        </div>
      </header>

      @if (!enabled()) {
        @if (auth.isSuperAdmin()) {
          <os-notice kind="info" class="message">
            La opción Equipo no está activada en esta tienda: su dueño no ve esta sección. Tú sí puedes asignar quién la administra;
            actívala en Plataforma › Tiendas si quieres que el dueño invite a su personal.
          </os-notice>
        } @else {
          <os-empty icon="badge" heading="Equipo no está activado">
            Esta tienda la administran las personas que asignó la plataforma. Si necesitas dar acceso a alguien más, pídelo.
          </os-empty>
        }
      }

      @if (enabled() || auth.isSuperAdmin()) {
        <div class="layout">
          <form (submit)="$event.preventDefault(); invite()" novalidate>
            <os-form-section heading="Invitar a alguien" icon="person_add" description="Si aún no tiene cuenta, le llega un correo para crear su contraseña.">
              <os-field label="Correo" hint="Ej.: ana@gmail.com" [error]="emailError()">
                <input osControl type="email" maxlength="160" autocomplete="off" [value]="email()" (input)="email.set($any($event.target).value)" />
              </os-field>
              <fieldset class="os-fieldset">
                <legend class="os-field-label">Qué puede hacer</legend>
                <div class="os-choices">
                  @for (r of roles; track r.value) {
                    <label class="os-choice">
                      <input type="radio" name="role" [checked]="role() === r.value" (change)="role.set(r.value)" />
                      <strong>{{ r.label }}</strong>
                      <small>{{ r.description }}</small>
                    </label>
                  }
                </div>
              </fieldset>
              <div osFormActions class="os-form-actions">
                <button mat-flat-button class="os-primary" type="submit" [disabled]="inviting()">
                  <mat-icon>send</mat-icon>
                  {{ inviting() ? 'Invitando…' : 'Invitar' }}
                </button>
              </div>
            </os-form-section>
          </form>

          <section class="os-panel members" aria-labelledby="members-title">
            <h2 id="members-title">Con acceso ({{ members().length }})</h2>
            @switch (state()) {
              @case ('loading') { <p class="os-muted">Cargando…</p> }
              @case ('error') { <os-notice kind="error">No se pudo cargar el equipo. Recarga la página.</os-notice> }
              @default {
                <ul>
                  @for (m of members(); track m.id) {
                    <li>
                      <span class="who">
                        <span class="email">{{ m.email ?? 'Sin correo' }}</span>
                        <span class="tags">
                          @if (m.userId === auth.me()?.id) { <os-badge tone="store">Tú</os-badge> }
                          @if (m.pending) { <os-badge tone="warning">Invitación enviada</os-badge> }
                          <span class="os-muted since">Desde el {{ day(m.createdAt) }}</span>
                        </span>
                      </span>
                      <os-field class="role" [label]="'Rol de ' + m.email" labelHidden>
                        <select osControl [value]="m.role" (change)="changeRole(m, $any($event.target).value)">
                          @for (r of roles; track r.value) {
                            <option [value]="r.value" [selected]="m.role === r.value">{{ r.label }}</option>
                          }
                        </select>
                      </os-field>
                      <button type="button" class="os-icon-button" (click)="remove(m)" [attr.aria-label]="'Quitar a ' + m.email" [title]="'Quitar a ' + m.email">
                        <mat-icon>person_remove</mat-icon>
                      </button>
                    </li>
                  } @empty {
                    <li class="os-muted">Nadie más que tú, como plataforma.</li>
                  }
                </ul>
              }
            }
          </section>
        </div>
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .message { margin-bottom: var(--os-space-4); }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
      gap: var(--os-space-4);
      align-items: start;
      max-width: 1100px;
      @media (max-width: 1000px) { grid-template-columns: minmax(0, 1fr); }
    }
    .members {
      padding: var(--os-space-4);
      h2 { margin: 0 0 var(--os-space-3); font-size: var(--os-text-base, 1rem); }
      ul { margin: 0; padding: 0; list-style: none; }
      li {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--os-space-3);
        padding: var(--os-space-3) 0;
        border-top: 1px solid var(--os-color-line);
      }
    }
    .who { display: flex; flex: 1 1 220px; flex-direction: column; gap: var(--os-space-1); min-width: 0; }
    .email { overflow-wrap: anywhere; font-weight: 600; }
    .tags { display: flex; flex-wrap: wrap; align-items: center; gap: var(--os-space-2); }
    .since { font-size: var(--os-text-sm); }
    .role { flex: none; width: 150px; }
  `,
})
export class TeamPage {
  private readonly http = inject(HttpClient);
  private readonly stores = inject(StoresService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);

  protected readonly store = this.stores.active;
  protected readonly enabled = computed(() => this.store()?.features.includes('team') ?? false);
  protected readonly roles = ROLES;
  protected readonly day = formatDay;

  protected readonly members = signal<MemberDto[]>([]);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly email = signal('');
  protected readonly role = signal<StoreRole>('store_staff');
  protected readonly emailError = signal<string | null>(null);
  protected readonly inviting = signal(false);

  constructor() {
    const id = computed(() => this.store()?.id ?? null);
    effect(() => {
      const storeId = id();
      if (storeId) untracked(() => void this.load(storeId));
    });
  }

  protected async invite(): Promise<void> {
    const store = this.store();
    if (!store || this.inviting()) return;
    const parsed = addMemberSchema.safeParse({ email: this.email(), role: this.role() });
    if (!parsed.success) {
      this.emailError.set(issuesToFields(parsed.error.issues)['email'] ?? 'Escribe un correo. Ej.: ana@gmail.com');
      return;
    }
    this.emailError.set(null);
    this.inviting.set(true);
    try {
      const added = await firstValueFrom(this.http.post<MemberDto>(this.base(store.id), parsed.data));
      this.members.update((list) => [...list, added]);
      this.email.set('');
      this.toast.ok(
        added.pending
          ? `Invitación enviada a ${added.email}. Podrá entrar cuando cree su contraseña.`
          : `${added.email} ya puede entrar como ${ROLE_LABEL[added.role].toLowerCase()}.`,
      );
    } catch (error) {
      const field = apiFields(error)['email'];
      if (field) this.emailError.set(field);
      else this.toast.error(apiMessage(error, 'No se pudo invitar. Inténtalo otra vez'));
    } finally {
      this.inviting.set(false);
    }
  }

  protected async changeRole(m: MemberDto, role: StoreRole): Promise<void> {
    const store = this.store();
    if (!store || role === m.role) return;
    try {
      await firstValueFrom(this.http.patch(`${this.base(store.id)}/${m.id}`, { role }));
      this.members.update((list) => list.map((x) => (x.id === m.id ? { ...x, role } : x)));
      this.toast.ok(`${m.email} ahora es ${ROLE_LABEL[role].toLowerCase()}.`);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo cambiar el rol'));
      // El selector vuelve a mostrar el rol que sigue teniendo.
      this.members.update((list) => [...list]);
    }
  }

  protected async remove(m: MemberDto): Promise<void> {
    const store = this.store();
    if (!store) return;
    const self = m.userId === this.auth.me()?.id;
    const ok = await this.confirm.ask({
      title: self ? '¿Quitarte de esta tienda?' : `¿Quitar a ${m.email}?`,
      message: self
        ? `Dejarás de ver ${store.name} en el admin.`
        : `Dejará de ver ${store.name} en el admin. Sus pedidos y cambios se conservan.`,
      confirmLabel: self ? 'Quitarme' : 'Quitar del equipo',
      destructive: true,
    });
    if (!ok) return;
    try {
      await firstValueFrom(this.http.delete(`${this.base(store.id)}/${m.id}`));
      this.members.update((list) => list.filter((x) => x.id !== m.id));
      this.toast.ok(`${m.email} ya no tiene acceso a ${store.name}.`);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo quitar'));
    }
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      this.members.set(await firstValueFrom(this.http.get<MemberDto[]>(this.base(storeId))));
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/members`;
  }
}

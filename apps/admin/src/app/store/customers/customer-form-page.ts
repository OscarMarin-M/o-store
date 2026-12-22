import { INVOICING_ENABLED } from '@o-stores/contracts/invoicing';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { customerInputSchema, issuesToFields } from '@o-stores/contracts';
import { apiFields, apiMessage, formErrors } from '../../core/api-error';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { CustomersApi } from './customers-api';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';

const FIELDS = ['name', 'phone', 'email', 'documentNumber', 'businessName', 'notes'] as const;
type Field = (typeof FIELDS)[number];

@Component({
  selector: 'os-customer-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store(); as store) {
      <a class="os-back" [routerLink]="customerId() ? ['/tienda', store.id, 'clientes', customerId()] : ['/tienda', store.id, 'clientes']">
        <mat-icon aria-hidden="true">arrow_back</mat-icon>
        {{ customerId() ? 'Volver a la ficha' : 'Volver a clientes' }}
      </a>

      @switch (loadState()) {
        @case ('loading') {
          <p class="os-muted">Cargando cliente…</p>
        }
        @case ('error') {
          <h1>No encontramos este cliente</h1>
          <p class="os-muted">Puede que el enlace esté incompleto o que sea de otra tienda.</p>
        }
        @default {
          <header class="os-page-header">
            <h1>{{ customerId() ? 'Editar cliente' : 'Nuevo cliente' }}</h1>
            <div class="actions">
              <button mat-flat-button class="os-primary" type="button" [disabled]="saving()" (click)="save()">
                <mat-icon>check</mat-icon>
                {{ saving() ? 'Guardando…' : customerId() ? 'Guardar cambios' : 'Crear cliente' }}
              </button>
            </div>
          </header>
          @if (message(); as m) {
            <os-notice class="message" kind="error">{{ m }}</os-notice>
          }
          <form class="form" (submit)="$event.preventDefault(); save()" novalidate>
            <os-form-section heading="Contacto" icon="person">
              <os-field label="Nombre" [error]="errors()['name']">
                <input osControl maxlength="120" autocomplete="off" [value]="values().name" (input)="set('name', $any($event.target).value)" />
              </os-field>
              <os-field label="Teléfono" span="half" optional hint="Para escribirle por WhatsApp. Ej.: 71234567" [error]="errors()['phone']">
                <input osControl class="os-mono" inputmode="tel" maxlength="20" autocomplete="off" [value]="values().phone" (input)="set('phone', $any($event.target).value)" />
              </os-field>
              <os-field label="Correo" span="half" optional [error]="errors()['email']">
                <input osControl type="email" maxlength="160" autocomplete="off" [value]="values().email" (input)="set('email', $any($event.target).value)" />
              </os-field>
            </os-form-section>

            @if (invoicing) {
            <os-form-section heading="Factura" icon="request_quote" description="Se proponen al registrar sus pedidos.">
              <os-field label="NIT o CI" span="half" optional hint="Ej.: 1234567 o 1020304050" [error]="errors()['documentNumber']">
                <input osControl class="os-mono" maxlength="20" autocomplete="off" [value]="values().documentNumber" (input)="set('documentNumber', $any($event.target).value)" />
              </os-field>
              <os-field label="Razón social" span="half" optional hint="Ej.: Pérez o Comercial Andina S.R.L." [error]="errors()['businessName']">
                <input osControl maxlength="160" autocomplete="off" [value]="values().businessName" (input)="set('businessName', $any($event.target).value)" />
              </os-field>
            </os-form-section>
            }

            <os-form-section heading="Nota interna" icon="sticky_note_2">
              <os-field label="Nota" optional hint="Solo la ve tu equipo. Ej.: Prefiere que le escriban por la tarde." [error]="errors()['notes']">
                <textarea osControl rows="3" maxlength="1000" [value]="values().notes" (input)="set('notes', $any($event.target).value)"></textarea>
              </os-field>
            </os-form-section>
          </form>
        }
      }
    }
  `,
  styles: `
    .message {
      margin-bottom: var(--os-space-4);
    }
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--os-space-4);
      max-width: 760px;
    }
  `,
})
export class CustomerFormPage {
  /** Factura oculta hasta conectar la del SIN. */
  protected readonly invoicing = INVOICING_ENABLED;
  private readonly api = inject(CustomersApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);

  /** Viene de la URL al editar. */
  readonly customerId = input<string>();
  protected readonly store = computed(() => this.stores.active());

  protected readonly values = signal<Record<Field, string>>(empty());
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('ready');

  /** Cambios sin guardar: se pregunta antes de salir. */
  private readonly unsaved = trackUnsaved(
    () => this.loadState() === 'ready',
    () => this.values(),
    () => this.saving(),
  );

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const customerId = this.customerId();
      if (id) untracked(() => void this.load(id, customerId));
    });
  }

  protected set(field: Field, value: string): void {
    this.values.update((v) => ({ ...v, [field]: value }));
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const parsed = customerInputSchema.safeParse(this.values());
    if (!parsed.success) {
      this.show(issuesToFields(parsed.error.issues, 1));
      return;
    }
    this.saving.set(true);
    this.errors.set({});
    this.message.set(null);
    try {
      const id = this.customerId();
      const saved = id
        ? await this.api.update(store.id, id, parsed.data)
        : await this.api.create(store.id, parsed.data);
      this.toast.ok(id ? 'Cliente guardado.' : `${saved.name} añadido a tus clientes.`);
      await this.router.navigate(['/tienda', store.id, 'clientes', saved.id]);
    } catch (error) {
      const fields = apiFields(error, 1);
      if (Object.keys(fields).length) this.show(fields);
      else this.message.set(apiMessage(error, 'No se pudo guardar el cliente. Inténtalo de nuevo.'));
    } finally {
      this.saving.set(false);
    }
  }

  private show(fields: Record<string, string>): void {
    const { form, ...shown } = formErrors(fields, FIELDS);
    this.errors.set(shown);
    this.message.set(form ? `${form}.` : 'Revisa los datos marcados.');
  }

  private async load(storeId: string, customerId: string | undefined): Promise<void> {
    this.errors.set({});
    this.message.set(null);
    if (!customerId) {
      this.values.set(empty());
      this.loadState.set('ready');
      return;
    }
    this.loadState.set('loading');
    try {
      const c = await this.api.get(storeId, customerId);
      this.values.set({
        name: c.name,
        phone: c.phone ?? '',
        email: c.email ?? '',
        documentNumber: c.documentNumber ?? '',
        businessName: c.businessName ?? '',
        notes: c.notes ?? '',
      });
      this.loadState.set('ready');
    } catch {
      this.loadState.set('error');
    }
  }
}

function empty(): Record<Field, string> {
  return { name: '', phone: '', email: '', documentNumber: '', businessName: '', notes: '' };
}

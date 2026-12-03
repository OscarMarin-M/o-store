import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { issuesToFields, updateStoreSchema, type LogoUploadInput } from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { StoresService } from '../../core/stores.service';
import { uploadWithProgress } from '../../core/upload';
import { OS_UI } from '../../ui/ui';
import { ToastService } from '../../core/toast.service';
import { AuthService } from '../../core/auth.service';

const ICON_TYPES: Record<string, LogoUploadInput['extension']> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

interface Values {
  name: string;
  tagline: string;
  instagram: string;
  tiktok: string;
  whatsapp: string;
}

/**
 * Nombre, lema, redes, WhatsApp e icono de la pestaña: lo que la tienda muestra
 * de sí misma. Se guarda aparte de los colores.
 */
@Component({
  selector: 'os-identity-section',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="$event.preventDefault(); save()" novalidate>
      <os-form-section heading="Nombre, redes e icono" icon="badge" description="Lo que la tienda dice de sí misma en la cabecera, el pie y la pestaña del navegador.">
        <os-field
          label="Nombre de la tienda"
          span="half"
          [hint]="canRename() ? null : 'Lo cambia la plataforma. Si necesitas otro nombre, pídelo.'"
          [error]="errors()['name']"
        >
          <input osControl maxlength="80" autocomplete="off" [readonly]="!canRename()" [value]="values().name" (input)="set('name', $any($event.target).value)" />
        </os-field>
        <os-field label="Lema" span="half" optional hint="Una frase corta. Ej.: Guiños para los que entienden" [error]="errors()['tagline']">
          <input osControl maxlength="120" autocomplete="off" [value]="values().tagline" (input)="set('tagline', $any($event.target).value)" />
        </os-field>
        <os-field label="Instagram" span="third" optional prefix="@" hint="Ej.: o.store" [error]="errors()['instagram']">
          <input osControl maxlength="31" autocomplete="off" spellcheck="false" [value]="values().instagram" (input)="set('instagram', $any($event.target).value)" />
        </os-field>
        <os-field label="TikTok" span="third" optional prefix="@" hint="Ej.: o.store" [error]="errors()['tiktok']">
          <input osControl maxlength="31" autocomplete="off" spellcheck="false" [value]="values().tiktok" (input)="set('tiktok', $any($event.target).value)" />
        </os-field>
        <os-field label="WhatsApp" span="third" optional hint="Tus clientes te escriben desde su pedido. Ej.: 71234567" [error]="errors()['whatsapp']">
          <input osControl class="os-mono" inputmode="tel" maxlength="20" autocomplete="off" [value]="values().whatsapp" (input)="set('whatsapp', $any($event.target).value)" />
        </os-field>

        <div class="icon-row">
          <span class="icon-preview" aria-hidden="true">
            @if (iconPreview(); as src) { <img [src]="src" alt="" /> }
          </span>
          <div class="icon-text">
            <strong>Icono de la pestaña</strong>
            <span class="os-muted">Cuadrado, PNG con fondo propio, al menos 64 px. Sin icono se usa el logo.</span>
            @if (iconError(); as e) { <span class="os-error">{{ e }}</span> }
          </div>
          <label class="pick" mat-button>
            <mat-icon aria-hidden="true">upload</mat-icon>
            {{ iconState() === 'uploading' ? 'Subiendo…' : 'Elegir icono' }}
            <input type="file" accept="image/png,image/jpeg,image/webp" (change)="onIcon($event)" />
          </label>
        </div>

        @if (message(); as m) {
          <os-notice [kind]="m.kind">{{ m.text }}</os-notice>
        }
        <div osFormActions class="os-form-actions">
          <button mat-flat-button class="os-primary" type="submit" [disabled]="!dirty() || saving() || iconState() === 'uploading'">
            <mat-icon>check</mat-icon>{{ saving() ? 'Guardando…' : 'Guardar nombre y redes' }}
          </button>
        </div>
      </os-form-section>
    </form>
  `,
  styles: `
    :host {
      display: block;
    }
    .icon-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--os-space-3);
    }
    .icon-preview {
      display: grid;
      flex: none;
      place-items: center;
      width: 48px;
      height: 48px;
      overflow: hidden;
      border: 1px dashed var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-bg);
    }
    .icon-preview img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .icon-text {
      display: flex;
      flex: 1 1 220px;
      flex-direction: column;
      font-size: var(--os-text-sm);
    }
    .pick {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: var(--os-space-1);
      padding: 6px var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      cursor: pointer;
    }
    .pick input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
    }
    .pick:has(input:focus-visible) {
      outline: 2px solid var(--os-color-focus);
      outline-offset: 2px;
    }
  `,
})
export class OsIdentitySection {
  private readonly stores = inject(StoresService);
  /** El nombre lo decide la plataforma: solo el super_admin lo edita. */
  protected readonly canRename = inject(AuthService).isSuperAdmin;
  private readonly toast = inject(ToastService);
  private readonly store = computed(() => this.stores.active());

  protected readonly values = signal<Values>({ name: '', tagline: '', instagram: '', tiktok: '', whatsapp: '' });
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  protected readonly saving = signal(false);
  protected readonly iconPath = signal<string | null>(null);
  protected readonly iconLocal = signal<string | null>(null);
  protected readonly iconState = signal<'idle' | 'uploading' | 'done'>('idle');
  protected readonly iconError = signal<string | null>(null);

  protected readonly iconPreview = computed(() => this.iconLocal() ?? this.store()?.iconUrl ?? this.store()?.logoUrl ?? null);

  protected readonly dirty = computed(() => {
    const s = this.store();
    if (!s) return false;
    const v = this.values();
    return (
      this.iconState() === 'done' ||
      v.name !== s.name ||
      v.tagline !== (s.tagline ?? '') ||
      v.instagram !== (s.instagram ?? '') ||
      v.tiktok !== (s.tiktok ?? '') ||
      v.whatsapp !== (s.whatsapp ?? '')
    );
  });

  constructor() {
    effect(() => {
      const s = this.store();
      if (!s) return;
      untracked(() => {
        this.values.set({
          name: s.name,
          tagline: s.tagline ?? '',
          instagram: s.instagram ?? '',
          tiktok: s.tiktok ?? '',
          whatsapp: s.whatsapp ?? '',
        });
        this.iconState.set('idle');
        this.iconLocal.set(null);
        this.errors.set({});
      });
    });
  }

  protected set(field: keyof Values, value: string): void {
    this.values.update((v) => ({ ...v, [field]: value }));
    this.message.set(null);
  }

  protected async onIcon(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const store = this.store();
    if (!file || !store) return;
    const extension = ICON_TYPES[file.type];
    if (!extension) return this.iconError.set('El icono debe ser PNG, JPG o WebP.');
    if (file.size > 512 * 1024) return this.iconError.set('El icono pesa demasiado: hasta 512 KB.');
    this.iconError.set(null);
    this.iconLocal.set(URL.createObjectURL(file));
    this.iconState.set('uploading');
    try {
      const target = await this.stores.requestLogoUpload(store.id, extension);
      await uploadWithProgress(target.signedUrl, file, () => undefined).done;
      this.iconPath.set(target.path);
      this.iconState.set('done');
    } catch {
      this.iconState.set('idle');
      this.iconError.set('No se pudo subir el icono. Inténtalo de nuevo.');
    }
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const parsed = updateStoreSchema.safeParse({
      ...this.values(),
      ...(this.iconState() === 'done' ? { iconPath: this.iconPath() } : {}),
    });
    if (!parsed.success) {
      this.errors.set(issuesToFields(parsed.error.issues, 1));
      return;
    }
    this.saving.set(true);
    this.errors.set({});
    try {
      await this.stores.update(store.id, parsed.data);
      this.iconState.set('idle');
      this.message.set(null);
      this.toast.ok('Nombre y redes guardados. La tienda ya los muestra.');
    } catch (error) {
      const fields = apiFields(error, 1);
      if (Object.keys(fields).length) this.errors.set(fields);
      else this.message.set({ kind: 'error', text: apiMessage(error, 'No se pudo guardar. Inténtalo de nuevo.') });
    } finally {
      this.saving.set(false);
    }
  }
}

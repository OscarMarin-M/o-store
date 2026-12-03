import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { PaymentSettingsDto, UpdatePaymentSettingsInput } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { apiFields, apiMessage } from '../../core/api-error';
import { StoresService } from '../../core/stores.service';
import { uploadWithProgress, type UploadHandle } from '../../core/upload';
import { OS_UI } from '../../ui/ui';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload } from '../../core/unsaved';

const QR_TYPES: Record<string, 'png' | 'jpg' | 'webp'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const QR_MAX_BYTES = 2 * 1024 * 1024;

interface QrUpload {
  file: File;
  previewUrl: string;
  state: 'uploading' | 'done' | 'error';
  progress: number;
  path: string | null;
}

/**
 * Admin › Pagos: el QR del banco y las instrucciones que ve el cliente al pagar
 * su pedido. Más adelante, aquí irá la pasarela de pago.
 */
@Component({
  selector: 'os-payments-page',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:paste)': 'onPaste($event)' },
  template: `
    <header class="os-page-header">
      <div>
        <h1>Pagos</h1>
        <p class="os-muted lead">
          Tus clientes pagan escaneando el QR de tu banco y suben el comprobante en la página de su pedido. Tú lo revisas en Pedidos y
          confirmas el pago.
        </p>
      </div>
      <div class="actions">
        <button mat-flat-button class="os-primary" type="button" [disabled]="!dirty() || saving() || qr()?.state === 'uploading'" (click)="save()">
          <mat-icon>check</mat-icon>
          {{ saving() ? 'Guardando…' : 'Guardar' }}
        </button>
      </div>
    </header>

    @if (message(); as m) {
      <os-notice class="message" [kind]="m.kind">{{ m.text }}</os-notice>
    }

    @switch (state()) {
      @case ('loading') { <p class="os-muted">Cargando…</p> }
      @case ('error') { <os-notice kind="error">No se pudieron cargar los pagos. Recarga la página.</os-notice> }
      @default {
        <div class="layout">
          <os-form-section heading="QR de cobro" icon="qr_code_2" description="La imagen del QR que te da tu banco para recibir pagos. Se muestra en la página de cada pedido sin pagar.">
            <label
              class="os-drop"
              [class.dragging]="dragging()"
              (dragover)="$event.preventDefault(); dragging.set(true)"
              (dragleave)="dragging.set(false)"
              (drop)="onDrop($event)"
            >
              <input type="file" accept="image/png,image/jpeg,image/webp" (change)="onPick($event)" />
              <mat-icon class="os-drop-icon" aria-hidden="true">upload</mat-icon>
              <span>Arrastra el QR aquí, pégalo o <u>elige un archivo</u></span>
              <span class="os-muted">PNG, JPG o WebP, hasta 2 MB. Una captura del QR de tu app del banco sirve.</span>
            </label>
            @if (qrError(); as e) {
              <os-notice kind="error">{{ e }}</os-notice>
            }
            @if (qr(); as q) {
              @switch (q.state) {
                @case ('uploading') {
                  <progress [value]="q.progress" max="1" [attr.aria-label]="'Subiendo ' + q.file.name"></progress>
                }
                @case ('error') {
                  <os-notice kind="error">
                    La subida falló. Revisa tu conexión.
                    <button mat-button type="button" (click)="start(q.file)"><mat-icon>refresh</mat-icon>Reintentar</button>
                  </os-notice>
                }
              }
            }
          </os-form-section>

          <os-form-section heading="Instrucciones" icon="info" description="Se muestran debajo del QR.">
            <os-field label="Qué debe saber el cliente" optional hint="Ej.: Banco Unión, a nombre de Oscar Marín. En la glosa pon tu número de pedido." [error]="instructionsError()">
              <textarea osControl rows="4" maxlength="500" [value]="instructions()" (input)="instructions.set($any($event.target).value)"></textarea>
            </os-field>
          </os-form-section>

          <aside class="os-panel preview" aria-label="Así lo ve el cliente">
            <h2>Así lo ve el cliente</h2>
            @if (previewUrl(); as src) {
              <img [src]="src" alt="QR de cobro" />
              @if (qrPath()) {
                <button mat-button type="button" (click)="removeQr()"><mat-icon>delete</mat-icon>Quitar el QR</button>
              }
            } @else {
              <os-empty icon="qr_code_2" heading="Sin QR">
                Mientras no subas uno, la página del pedido dice que le escribirás por WhatsApp para enviarle el QR.
              </os-empty>
            }
            @if (instructions().trim()) {
              <p class="pre os-muted">{{ instructions().trim() }}</p>
            }
          </aside>
        </div>
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .message { margin-bottom: var(--os-space-4); }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 280px;
      grid-template-rows: auto 1fr;
      gap: var(--os-space-4);
      max-width: 1000px;
      @media (max-width: 900px) { grid-template-columns: minmax(0, 1fr); }
    }
    .preview {
      grid-column: 2;
      grid-row: 1 / span 2;
      display: flex;
      flex-direction: column;
      gap: var(--os-space-3);
      align-self: start;
      padding: var(--os-space-4);
      @media (max-width: 900px) { grid-column: 1; grid-row: auto; }
      h2 { margin: 0; font-size: var(--os-text-base, 1rem); }
      img { width: 100%; padding: var(--os-space-2); border-radius: 8px; background: #fff; }
      button { align-self: flex-start; }
    }
    .pre { white-space: pre-line; margin: 0; }
    progress { width: 100%; }
  `,
})
export class PaymentsPage {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly stores = inject(StoresService);

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly saving = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  protected readonly dragging = signal(false);
  protected readonly qr = signal<QrUpload | null>(null);
  protected readonly qrError = signal<string | null>(null);
  protected readonly instructionsError = signal<string | null>(null);

  /** Lo guardado. */
  private readonly saved = signal<PaymentSettingsDto | null>(null);
  /** Lo que se guardará: la ruta del QR (subido, guardado o null) y las instrucciones. */
  protected readonly qrPath = signal<string | null>(null);
  protected readonly instructions = signal('');
  private upload: UploadHandle | null = null;

  protected readonly previewUrl = computed(() => {
    const q = this.qr();
    if (q) return q.previewUrl;
    const s = this.saved();
    return this.qrPath() && s?.qrPath === this.qrPath() ? s.qrUrl : null;
  });

  protected readonly dirty = computed(() => {
    const s = this.saved();
    if (!s) return false;
    return this.qrPath() !== s.qrPath || this.instructions().trim() !== (s.instructions ?? '');
  });

  hasUnsavedChanges(): boolean {
    return (this.dirty() && !this.saving()) || this.qr()?.state === 'uploading';
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.stores.active()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.take(file);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files[0];
    if (file) this.take(file);
  }

  protected onPaste(event: ClipboardEvent): void {
    const file = Array.from(event.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
    if (file) this.take(file);
  }

  protected removeQr(): void {
    this.discardUpload();
    this.qrPath.set(null);
  }

  /** Valida y sube; el QR se aplica al guardar. */
  private take(file: File): void {
    if (!QR_TYPES[file.type]) {
      this.qrError.set(`${file.name}: sube el QR como imagen PNG, JPG o WebP`);
      return;
    }
    if (file.size > QR_MAX_BYTES) {
      this.qrError.set(`${file.name}: pesa ${(file.size / 1048576).toFixed(1)} MB y el máximo es 2 MB. Una captura de pantalla pesa mucho menos`);
      return;
    }
    this.qrError.set(null);
    void this.start(file);
  }

  protected async start(file: File): Promise<void> {
    const store = this.stores.active();
    if (!store) return;
    this.discardUpload();
    const previewUrl = URL.createObjectURL(file);
    this.qr.set({ file, previewUrl, state: 'uploading', progress: 0, path: null });
    try {
      const target = await firstValueFrom(
        this.http.post<{ path: string; signedUrl: string }>(`/api/stores/${store.id}/payments/qr-upload`, { extension: QR_TYPES[file.type] }),
      );
      this.upload = uploadWithProgress(target.signedUrl, file, (progress) => this.qr.update((q) => (q ? { ...q, progress } : q)));
      await this.upload.done;
      this.qr.update((q) => (q ? { ...q, state: 'done', progress: 1, path: target.path } : q));
      this.qrPath.set(target.path);
    } catch {
      this.qr.update((q) => (q && q.previewUrl === previewUrl ? { ...q, state: 'error' } : q));
    }
  }

  protected async save(): Promise<void> {
    const store = this.stores.active();
    if (!store || this.saving()) return;
    this.saving.set(true);
    this.message.set(null);
    this.instructionsError.set(null);
    try {
      const body: UpdatePaymentSettingsInput = { qrPath: this.qrPath(), instructions: this.instructions().trim() || null };
      const saved = await firstValueFrom(this.http.put<PaymentSettingsDto>(`/api/stores/${store.id}/payments`, body));
      this.apply(saved);
      this.message.set(null);
      this.toast.ok(saved.qrPath ? 'Listo. Tus clientes ya ven el QR en sus pedidos sin pagar.' : 'Guardado. Sin QR, los pedidos dicen que les escribirás por WhatsApp.');
    } catch (error) {
      const fields = apiFields(error);
      this.instructionsError.set(fields['instructions'] ?? null);
      this.qrError.set(fields['qrPath'] ?? null);
      this.message.set({ kind: 'error', text: apiMessage(error, 'No se pudo guardar. Inténtalo otra vez') });
    } finally {
      this.saving.set(false);
    }
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    this.message.set(null);
    this.discardUpload();
    try {
      this.apply(await firstValueFrom(this.http.get<PaymentSettingsDto>(`/api/stores/${storeId}/payments`)));
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  private apply(saved: PaymentSettingsDto): void {
    this.saved.set(saved);
    this.qrPath.set(saved.qrPath);
    this.instructions.set(saved.instructions ?? '');
    this.discardUpload();
  }

  private discardUpload(): void {
    this.upload?.abort();
    this.upload = null;
    const q = this.qr();
    if (q) URL.revokeObjectURL(q.previewUrl);
    this.qr.set(null);
  }
}

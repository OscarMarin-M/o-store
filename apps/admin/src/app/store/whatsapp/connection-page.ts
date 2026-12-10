import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { BusinessDto, ConnectionCheckDto } from '@o-stores/contracts';
import { ConfirmService } from '../../core/confirm.service';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { AssistantApi, assistantError } from './assistant-api';

/**
 * WhatsApp › Conexión: los pasos para conectar un número con la WhatsApp Cloud
 * API de Meta y la comprobación de que todo responde (número, datos e IA).
 */
@Component({
  selector: 'os-connection-page',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header">
      <div>
        <h1>Conexión con WhatsApp</h1>
        <p class="os-muted lead">Ota usa la API oficial de WhatsApp de Meta. Mientras no conectes un número, funciona en modo de prueba desde la bandeja.</p>
      </div>
      <div class="actions">
        <button mat-flat-button class="os-primary" type="button" [disabled]="checking()" (click)="check()">
          <mat-icon>fact_check</mat-icon>
          {{ checking() ? 'Comprobando…' : 'Comprobar conexión' }}
        </button>
      </div>
    </header>

    @switch (state()) {
      @case ('loading') { <p class="os-muted">Cargando…</p> }
      @case ('error') { <os-notice kind="error">{{ loadError() }}</os-notice> }
      @default {
        @if (business(); as b) {
          <div class="layout">
            <div class="main">
              @if (result(); as r) {
                <section class="os-panel checks" aria-label="Resultado de la comprobación">
                  <h2>Estado</h2>
                  <dl>
                    <dt>WhatsApp</dt>
                    <dd><os-badge [tone]="r.channel.ok ? 'ok' : 'danger'">{{ r.channel.ok ? 'Responde' : 'Falla' }}</os-badge> {{ r.channel.detail }}</dd>
                    <dt>Datos</dt>
                    <dd><os-badge [tone]="r.dataSource.ok ? 'ok' : 'danger'">{{ r.dataSource.ok ? 'Se leen' : 'Falla' }}</os-badge> {{ r.dataSource.detail }}</dd>
                    <dt>Inteligencia</dt>
                    <dd><os-badge [tone]="r.ai.ok ? 'ok' : 'warning'">{{ r.ai.ok ? 'Lista' : 'Revisar' }}</os-badge> {{ r.ai.detail }}</dd>
                  </dl>
                </section>
              }

              <form (submit)="$event.preventDefault(); connect()">
                <os-form-section heading="Número de WhatsApp" icon="phone_iphone" description="Los datos salen de developers.facebook.com › tu app › WhatsApp › Configuración de la API.">
                  @if (b.channel.type === 'meta') {
                    <os-notice kind="ok" class="span">Conectado{{ b.channel.displayPhone ? ' al ' + b.channel.displayPhone : '' }}. Los mensajes reales llegan a la bandeja.</os-notice>
                  } @else {
                    <os-notice kind="info" class="span">Sin número conectado: Ota solo responde en el simulador de la bandeja.</os-notice>
                  }
                  @if (error(); as e) { <os-notice kind="error" class="span">{{ e }}</os-notice> }
                  <os-field label="Identificador del número" span="half" hint="Ej.: 123456789012345 (Phone number ID)" [error]="fields()['phoneNumberId']">
                    <input osControl class="mono" inputmode="numeric" maxlength="30" [value]="phoneNumberId()" (input)="phoneNumberId.set($any($event.target).value)" />
                  </os-field>
                  <os-field label="Identificador de la cuenta" optional span="half" hint="Ej.: 109876543210987 (WhatsApp Business Account ID)" [error]="fields()['wabaId']">
                    <input osControl class="mono" inputmode="numeric" maxlength="30" [value]="wabaId()" (input)="wabaId.set($any($event.target).value)" />
                  </os-field>
                  <os-field
                    label="Token de acceso"
                    [optional]="b.channel.hasAccessToken"
                    [hint]="b.channel.hasAccessToken ? 'Hay uno guardado (cifrado). Déjalo vacío para conservarlo.' : 'El temporal dura 24 h: sirve para probar. Para quedarse, usa el de un usuario del sistema.'"
                    [error]="fields()['accessToken']"
                  >
                    <input osControl class="mono" type="password" autocomplete="off" maxlength="1000" [value]="token()" (input)="token.set($any($event.target).value)" />
                  </os-field>
                  <div osFormActions class="os-form-actions">
                    @if (b.channel.type === 'meta') {
                      <button mat-button type="button" [disabled]="saving()" (click)="disconnect()"><mat-icon>link_off</mat-icon>Desconectar</button>
                    }
                    <button mat-flat-button class="os-primary" type="submit" [disabled]="saving() || !phoneNumberId().trim()">
                      <mat-icon>link</mat-icon>
                      {{ saving() ? 'Conectando…' : b.channel.type === 'meta' ? 'Guardar cambios' : 'Conectar' }}
                    </button>
                  </div>
                </os-form-section>
              </form>

              <os-form-section heading="Webhook" icon="webhook" description="Meta avisa a Ota de cada mensaje por esta dirección. Pégala en tu app › WhatsApp › Configuración › Webhook y suscríbete a «messages».">
                <os-field label="URL de devolución de llamada" hint="Debe ser pública (https). En pruebas, la de un túnel hacia tu equipo.">
                  <input osControl class="mono" readonly [value]="b.webhook.url" />
                </os-field>
                <os-field label="Token de verificación" span="half">
                  <input osControl class="mono" readonly [value]="b.webhook.verifyToken" />
                </os-field>
                <div osFormActions class="os-form-actions">
                  <button mat-button type="button" (click)="copy(b.webhook.url, 'URL copiada')"><mat-icon>content_copy</mat-icon>Copiar URL</button>
                  <button mat-button type="button" (click)="copy(b.webhook.verifyToken, 'Token copiado')"><mat-icon>content_copy</mat-icon>Copiar token</button>
                </div>
              </os-form-section>
            </div>

            <aside class="os-panel guide" aria-labelledby="guide-title">
              <h2 id="guide-title">Cómo conectar tu número</h2>
              <ol>
                <li>Crea la página de Facebook de tu tienda y un <strong>portafolio comercial</strong> en business.facebook.com.</li>
                <li>En developers.facebook.com, crea una app con el caso de uso <strong>«Conectar con clientes por WhatsApp»</strong> y vincúlala al portafolio.</li>
                <li>En WhatsApp › Configuración de la API, Meta te da un <strong>número de prueba</strong>. Añade tu celular como destinatario y envíate el mensaje de ejemplo.</li>
                <li>Copia aquí el identificador del número y el token, y pulsa Conectar.</li>
                <li>Configura el <strong>webhook</strong> con los datos de abajo y suscríbete a «messages».</li>
                <li>Escribe desde tu celular al número: el mensaje aparece en la bandeja.</li>
              </ol>
              <p class="os-muted">Para clientes reales hace falta un número propio (un chip nuevo, no tu WhatsApp personal: al conectarlo deja de funcionar en la app) y verificar la empresa en Meta.</p>
            </aside>
          </div>
        }
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 300px;
      gap: var(--os-space-4);
      align-items: start;
      max-width: 1100px;
      @media (max-width: 960px) { grid-template-columns: minmax(0, 1fr); }
    }
    .main { display: grid; gap: var(--os-space-4); }
    .span { grid-column: 1 / -1; }
    .mono { font-family: var(--os-font-mono); }
    .checks {
      padding: var(--os-space-4);
      h2 { margin: 0 0 var(--os-space-3); font-size: var(--os-text-base); }
      dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--os-space-2) var(--os-space-4); margin: 0; }
      dt { color: var(--os-color-text-muted); }
      dd { margin: 0; overflow-wrap: anywhere; }
    }
    .guide {
      padding: var(--os-space-4);
      h2 { margin: 0 0 var(--os-space-3); font-size: var(--os-text-base); }
      ol { margin: 0 0 var(--os-space-3); padding-left: var(--os-space-5); display: grid; gap: var(--os-space-2); }
      p { margin: 0; font-size: var(--os-text-sm); }
    }
  `,
})
export class ConnectionPage {
  private readonly api = inject(AssistantApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly loadError = signal('');
  protected readonly business = signal<BusinessDto | null>(null);
  protected readonly result = signal<ConnectionCheckDto | null>(null);
  protected readonly checking = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fields = signal<Record<string, string>>({});
  protected readonly phoneNumberId = signal('');
  protected readonly wabaId = signal('');
  protected readonly token = signal('');

  private readonly storeId = computed(() => this.stores.active()?.id ?? null);

  hasUnsavedChanges(): boolean {
    const b = this.business();
    return !!b && !this.saving() && (this.token().trim() !== '' || this.phoneNumberId().trim() !== (b.channel.phoneNumberId ?? ''));
  }

  constructor() {
    effect(() => {
      const id = this.storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  private apply(b: BusinessDto): void {
    this.business.set(b);
    this.phoneNumberId.set(b.channel.phoneNumberId ?? '');
    this.wabaId.set(b.channel.wabaId ?? '');
    this.token.set('');
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      this.apply(await this.api.business(storeId));
      this.state.set('ready');
    } catch (error) {
      this.loadError.set(assistantError(error, 'No se pudo cargar la conexión'));
      this.state.set('error');
    }
  }

  protected async check(): Promise<void> {
    const storeId = this.storeId();
    if (!storeId) return;
    this.checking.set(true);
    try {
      this.result.set(await this.api.check(storeId));
    } catch (error) {
      this.error.set(assistantError(error, 'No se pudo comprobar'));
    } finally {
      this.checking.set(false);
    }
  }

  protected async connect(): Promise<void> {
    const storeId = this.storeId();
    if (!storeId || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.fields.set({});
    try {
      const b = await this.api.setChannel(storeId, {
        type: 'meta',
        phoneNumberId: this.phoneNumberId().trim(),
        ...(this.wabaId().trim() ? { wabaId: this.wabaId().trim() } : {}),
        ...(this.token().trim() ? { accessToken: this.token().trim() } : {}),
      });
      this.apply(b);
      this.toast.ok('Número conectado. Comprueba la conexión y configura el webhook');
      void this.check();
    } catch (error) {
      this.fields.set(error instanceof HttpErrorResponse ? ((error.error as { fields?: Record<string, string> } | null)?.fields ?? {}) : {});
      this.error.set(assistantError(error, 'No se pudo conectar'));
    } finally {
      this.saving.set(false);
    }
  }

  protected async disconnect(): Promise<void> {
    const storeId = this.storeId();
    const ok = await this.confirm.ask({
      title: 'Desconectar el número',
      message: 'Ota dejará de recibir y enviar mensajes de WhatsApp. Las conversaciones se conservan y el simulador sigue funcionando.',
      confirmLabel: 'Desconectar',
      destructive: true,
    });
    if (!storeId || !ok) return;
    this.saving.set(true);
    try {
      this.apply(await this.api.setChannel(storeId, { type: 'simulator' }));
      this.result.set(null);
      this.toast.ok('Número desconectado');
    } catch (error) {
      this.error.set(assistantError(error, 'No se pudo desconectar'));
    } finally {
      this.saving.set(false);
    }
  }

  protected async copy(text: string, done: string): Promise<void> {
    await navigator.clipboard.writeText(text);
    this.toast.ok(done);
  }
}

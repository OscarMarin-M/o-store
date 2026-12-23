import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { BusinessDto, ChatMessageDto, OwnerLinkCodeDto, OwnerLinkDto, OwnerPanelDto } from '@o-stores/contracts';
import { ConfirmService } from '../../core/confirm.service';
import { formatDateTime } from '../../core/dates';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { AssistantApi, assistantError, chatTime } from './assistant-api';
import { contactReach } from './contact-label';

/** Preguntas de un toque para probar (las mismas que entiende sin IA). */
const SUGGESTIONS = ['Resumen', 'Ventas de hoy', 'Ventas del mes', 'Por preparar', 'Comprobantes', 'Stock bajo'];

/**
 * WhatsApp › Ota para ti: el dueño consulta su tienda escribiéndole a Ota desde
 * su WhatsApp. Aquí vincula su número (con un código que envía él mismo) y prueba
 * las consultas sin WhatsApp.
 */
@Component({
  selector: 'os-owner-ota-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header">
      <div>
        <h1>Ota para ti</h1>
        <p class="os-muted lead">
          Pregúntale a Ota por tu tienda desde tu WhatsApp: ventas, pedidos y stock. Solo consulta; los cambios se hacen aquí, en el admin.
        </p>
      </div>
    </header>

    @if (message(); as m) {
      <os-notice class="message" kind="error">{{ m }}</os-notice>
    }

    @switch (state()) {
      @case ('loading') { <p class="os-muted">Cargando…</p> }
      @case ('error') { <os-notice kind="error">{{ loadError() }}</os-notice> }
      @default {
        @if (panel(); as p) {
          @if (!p.available) {
            <os-notice kind="warning" class="message">
              Ota saca los datos de otra fuente (Google Sheets o demostración), y ahí no hay ventas ni pedidos que consultar.
              Elige «O-stores» en <a routerLink="../ota">Ota › De dónde saca los datos</a>.
            </os-notice>
          }
          <div class="layout">
            <os-card class="chat" heading="Pruébalo aquí" icon="chat">
              <ol class="thread" #thread aria-live="polite" aria-label="Conversación de prueba">
                @for (m of messages(); track m.id) {
                  <li class="bubble" [class.mine]="m.author === 'customer'">
                    <p>{{ m.body }}</p>
                    <span class="meta os-muted">{{ m.author === 'customer' ? 'Tú' : botName() }} · {{ time(m.createdAt) }}</span>
                  </li>
                } @empty {
                  <li class="empty">
                    <os-empty icon="forum" heading="Escribe como lo harías por WhatsApp">
                      Por ejemplo «¿cuánto vendí hoy?», «pedido 12» o «stock polera negra». Usa los datos reales de tu tienda.
                    </os-empty>
                  </li>
                }
                @if (sending()) {
                  <li class="bubble typing os-muted">{{ botName() }} está consultando…</li>
                }
              </ol>
              <div class="suggestions" role="group" aria-label="Preguntas de ejemplo">
                @for (s of suggestions; track s) {
                  <button mat-stroked-button type="button" [disabled]="sending() || !p.available" (click)="send(s)">{{ s }}</button>
                }
              </div>
              <form class="composer" (submit)="$event.preventDefault(); send(draft())">
                <os-field label="Tu pregunta" labelHidden>
                  <input
                    osControl
                    maxlength="1000"
                    autocomplete="off"
                    placeholder="Escribe tu pregunta"
                    [value]="draft()"
                    [disabled]="!p.available"
                    (input)="draft.set($any($event.target).value)"
                  />
                </os-field>
                <button mat-flat-button class="os-primary" type="submit" [disabled]="sending() || !draft().trim() || !p.available">
                  <mat-icon>send</mat-icon>Preguntar
                </button>
              </form>
            </os-card>

            <div class="side">
              <os-card heading="Tu WhatsApp" icon="smartphone">
                @if (p.links.length) {
                  <ul class="links">
                    @for (l of p.links; track l.id) {
                      <li>
                        <span class="link-main">
                          <strong>{{ reach(l) }}</strong>
                          <span class="os-muted">{{ l.mine ? 'Tu WhatsApp' : 'Otro dueño' }} · desde {{ day(l.linkedAt) }}</span>
                        </span>
                        <button
                          type="button"
                          class="os-icon-button"
                          [attr.aria-label]="'Desvincular ' + reach(l)"
                          title="Desvincular"
                          [disabled]="busy()"
                          (click)="unlink(l)"
                        >
                          <mat-icon>link_off</mat-icon>
                        </button>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="os-muted">Aún no hay números vinculados.</p>
                }

                @if (code(); as c) {
                  <div class="code">
                    <p>Desde tu WhatsApp, envía este mensaje {{ storePhone() ? 'al ' + storePhone() : 'al número de tu tienda' }}:</p>
                    <p class="command"><span class="os-mono">{{ c.command }}</span></p>
                    <p class="os-muted small">Sirve una sola vez y vence a las {{ time(c.expiresAt) }}. Ota te responderá para confirmar.</p>
                    <div class="code-actions">
                      <button mat-stroked-button type="button" (click)="copy(c.command)"><mat-icon>content_copy</mat-icon>Copiar</button>
                      <button mat-button type="button" [disabled]="busy()" (click)="refresh()"><mat-icon>refresh</mat-icon>Ya lo envié</button>
                    </div>
                  </div>
                } @else {
                  <button mat-stroked-button type="button" class="link-button" [disabled]="busy() || !p.available" (click)="newCode()">
                    <mat-icon>add_link</mat-icon>{{ p.links.length ? 'Vincular otro número' : 'Vincular mi WhatsApp' }}
                  </button>
                }
                @if (!connected()) {
                  <p class="os-muted small">
                    Tu tienda aún no tiene WhatsApp conectado: puedes vincular cuando esté listo en <a routerLink="../whatsapp-conexion">Conexión</a>. Mientras, pruébalo aquí.
                  </p>
                }
              </os-card>

              <os-card heading="Qué puede responder" icon="help">
                <ul class="can">
                  <li>Ventas de hoy, ayer, la semana o el mes, comparadas con el periodo anterior.</li>
                  <li>El detalle de un pedido por su número.</li>
                  <li>Pedidos por cobrar, por preparar o por entregar.</li>
                  <li>Stock exacto de un producto, o lo que está por agotarse.</li>
                </ul>
                <p class="os-muted small">
                  Solo lee: no cambia pedidos, stock ni precios. Responde solo a los números vinculados aquí y deja de hacerlo si la cuenta deja de ser dueña. Hasta 100 consultas por día.
                </p>
              </os-card>
            </div>
          </div>
        }
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .message { display: block; margin-bottom: var(--os-space-4); }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--os-space-4); align-items: start; }
    .side { display: grid; gap: var(--os-space-4); }
    @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } }

    .thread {
      display: flex;
      flex-direction: column;
      gap: var(--os-space-2);
      min-height: 280px;
      max-height: min(60dvh, 560px);
      overflow-y: auto;
      margin: 0 0 var(--os-space-3);
      padding: 0;
      list-style: none;
    }
    .empty { margin: auto 0; }
    .bubble {
      align-self: flex-start;
      max-width: min(520px, 88%);
      padding: var(--os-space-2) var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-panel);
      background: var(--os-color-surface-raised);
      p { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
      &.mine {
        align-self: flex-end;
        background: color-mix(in srgb, var(--os-store-color) 14%, var(--os-color-surface));
        border-color: color-mix(in srgb, var(--os-store-color) 35%, var(--os-color-line));
      }
      &.typing { font-size: var(--os-text-sm); }
    }
    .meta { display: block; margin-top: 2px; font-size: var(--os-text-sm); text-align: right; }
    .suggestions { display: flex; flex-wrap: wrap; gap: var(--os-space-2); margin-bottom: var(--os-space-3); }
    .composer { display: flex; gap: var(--os-space-2); align-items: flex-start; os-field { flex: 1; } }

    .links { display: grid; gap: var(--os-space-2); margin: 0 0 var(--os-space-3); padding: 0; list-style: none; }
    .links li { display: flex; align-items: center; gap: var(--os-space-2); }
    .link-main { display: grid; flex: 1; min-width: 0; .os-muted { font-size: var(--os-text-sm); } }
    .code {
      padding: var(--os-space-3);
      border: 1px dashed var(--os-color-line);
      border-radius: var(--os-radius-panel);
      p { margin: 0 0 var(--os-space-2); }
    }
    .command { font-size: var(--os-text-lg); font-weight: 600; letter-spacing: 0.04em; }
    .code-actions { display: flex; flex-wrap: wrap; gap: var(--os-space-2); }
    .small { font-size: var(--os-text-sm); margin: var(--os-space-3) 0 0; }
    .can { margin: 0; padding-left: 1.2em; li + li { margin-top: var(--os-space-1); } }
  `,
})
export class OwnerOtaPage {
  private readonly api = inject(AssistantApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');

  protected readonly suggestions = SUGGESTIONS;
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly loadError = signal('');
  protected readonly panel = signal<OwnerPanelDto | null>(null);
  protected readonly business = signal<BusinessDto | null>(null);
  protected readonly messages = signal<ChatMessageDto[]>([]);
  protected readonly code = signal<OwnerLinkCodeDto | null>(null);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);

  protected readonly botName = computed(() => this.business()?.botName ?? 'Ota');
  protected readonly connected = computed(() => this.business()?.channel.type === 'meta');
  protected readonly storePhone = computed(() => this.business()?.channel.displayPhone ?? null);

  constructor() {
    const storeId = computed(() => this.stores.active()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
    // Al llegar mensajes, la conversación baja hasta el último.
    effect(() => {
      this.messages();
      this.sending();
      const el = this.thread()?.nativeElement;
      if (el) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      const [panel, business, messages] = await Promise.all([
        this.api.ownerPanel(storeId),
        this.api.business(storeId),
        this.api.ownerTestHistory(storeId),
      ]);
      this.panel.set(panel);
      this.business.set(business);
      this.messages.set(messages);
      this.code.set(null);
      this.state.set('ready');
    } catch (error) {
      this.loadError.set(assistantError(error, 'No se pudo cargar Ota para ti'));
      this.state.set('error');
    }
  }

  protected async send(text: string): Promise<void> {
    const storeId = this.stores.active()?.id;
    const question = text.trim();
    if (!storeId || !question || this.sending()) return;
    this.sending.set(true);
    this.message.set(null);
    // Se ve enseguida; la respuesta trae la conversación guardada.
    this.messages.update((list) => [...list, pendingMessage(question)]);
    this.draft.set('');
    try {
      this.messages.set(await this.api.ownerTest(storeId, question));
    } catch (error) {
      this.messages.update((list) => list.filter((m) => !m.id.startsWith('pending-')));
      this.draft.set(question);
      this.message.set(assistantError(error, 'Ota no pudo responder. Inténtalo otra vez'));
    } finally {
      this.sending.set(false);
    }
  }

  protected async newCode(): Promise<void> {
    const storeId = this.stores.active()?.id;
    if (!storeId) return;
    await this.run(async () => this.code.set(await this.api.ownerCode(storeId)), 'No se pudo crear el código');
  }

  /** Tras enviar el código: vuelve a leer los números vinculados. */
  protected async refresh(): Promise<void> {
    const storeId = this.stores.active()?.id;
    if (!storeId) return;
    await this.run(async () => {
      const before = this.panel()?.links.length ?? 0;
      const panel = await this.api.ownerPanel(storeId);
      this.panel.set(panel);
      if (panel.links.length > before) {
        this.code.set(null);
        this.toast.ok('Número vinculado. Ya puedes consultar tu tienda por WhatsApp.');
      } else {
        this.message.set('Ota aún no recibió el código. Revisa que lo enviaste al WhatsApp de la tienda y vuelve a intentarlo.');
      }
    }, 'No se pudo comprobar');
  }

  protected async unlink(link: OwnerLinkDto): Promise<void> {
    const storeId = this.stores.active()?.id;
    if (!storeId) return;
    const ok = await this.confirm.ask({
      title: `¿Desvincular ${contactReach(link)}?`,
      message: 'Ota dejará de responder consultas de la tienda a ese WhatsApp; si escribe, lo atenderá como a un cliente. Puedes volver a vincularlo con un código nuevo.',
      confirmLabel: 'Desvincular',
      destructive: true,
    });
    if (!ok) return;
    await this.run(async () => {
      await this.api.ownerUnlink(storeId, link.id);
      this.panel.update((p) => (p ? { ...p, links: p.links.filter((l) => l.id !== link.id) } : p));
      this.toast.ok('Número desvinculado.');
    }, 'No se pudo desvincular');
  }

  protected async copy(text: string): Promise<void> {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    this.toast.ok('Copiado.');
  }

  private async run(task: () => Promise<void>, fallback: string): Promise<void> {
    this.busy.set(true);
    this.message.set(null);
    try {
      await task();
    } catch (error) {
      this.message.set(assistantError(error, fallback));
    } finally {
      this.busy.set(false);
    }
  }

  protected reach = contactReach;
  protected time = chatTime;
  protected day = (iso: string) => formatDateTime(iso).split(',')[0];
}

function pendingMessage(body: string): ChatMessageDto {
  return {
    id: `pending-${Date.now()}`,
    direction: 'in',
    author: 'customer',
    body,
    status: 'received',
    error: null,
    toolCalls: null,
    usage: null, requestContact: false,
    createdAt: new Date().toISOString(),
  };
}

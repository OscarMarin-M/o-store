import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import {
  CONVERSATION_FILTER_LABELS,
  CONVERSATION_FILTERS,
  type ChatMessageDto,
  type ConversationDetailDto,
  type ConversationFilter,
  type ConversationStatus,
  type ConversationSummaryDto,
} from '@o-stores/contracts';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { AttentionService } from '../../core/attention.service';
import { OS_UI, type BadgeTone } from '../../ui/ui';
import { AssistantApi, assistantError, chatTime } from './assistant-api';
import { contactName, contactReach } from './contact-label';
import { describeToolCall } from './tool-calls';

/** Cada cuánto se miran mensajes nuevos con la pestaña visible. */
const POLL_MS = 4000;

const STATUS_LABELS: Record<ConversationStatus, string> = { bot: 'Con Ota', human: 'Con una persona', closed: 'Cerrada' };
const STATUS_TONES: Record<ConversationStatus, BadgeTone> = { bot: 'store', human: 'neutral', closed: 'neutral' };

/**
 * WhatsApp › Bandeja: todas las conversaciones de la tienda. Ota responde o
 * propone; aquí se aprueban sus sugerencias, se toma una conversación y se
 * prueba a Ota escribiendo como cliente (simulador).
 */
@Component({
  selector: 'os-inbox-page',
  imports: [MatButtonModule, NgTemplateOutlet, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header">
      <div>
        <h1>Bandeja de WhatsApp</h1>
        <p class="os-muted lead">Ota atiende y te deja aquí lo que necesita a una persona. Lo marcado «por atender» espera tu respuesta o tu aprobación.</p>
      </div>
      <div class="actions">
        <button mat-stroked-button type="button" (click)="startSimulation()">
          <mat-icon>science</mat-icon>
          Probar como cliente
        </button>
      </div>
    </header>

    @if (loadError(); as e) {
      <os-notice kind="error">
        {{ e }}
        <button mat-button type="button" (click)="refresh()"><mat-icon>refresh</mat-icon>Reintentar</button>
      </os-notice>
    }

    <div class="os-list-toolbar">
      <div class="os-segmented" role="group" aria-label="Mostrar">
        @for (f of filters; track f) {
          <button type="button" [attr.aria-pressed]="filter() === f" (click)="setFilter(f)">
            {{ filterLabels[f] }}@if (f === 'attention' && attentionCount()) { ({{ attentionCount() }})}
          </button>
        }
      </div>
      <os-field label="Buscar por nombre, teléfono o usuario" labelHidden icon="search">
        <input osControl type="search" placeholder="Nombre, teléfono o usuario" [value]="query()" (input)="query.set($any($event.target).value)" />
      </os-field>
    </div>

    <div class="inbox" [class.has-selection]="selectedId() !== null">
      <nav class="os-panel list" aria-label="Conversaciones">
        @if (!loaded()) {
          <p class="os-muted pad">Cargando…</p>
        } @else if (conversations().length === 0) {
          <os-empty icon="forum" [heading]="filter() === 'attention' ? 'Nada por atender' : 'Sin conversaciones'">
            @if (filter() === 'attention') {
              Ota se está encargando. Cuando algo necesite a una persona, aparecerá aquí.
            } @else {
              Cuando un cliente escriba a tu WhatsApp, la conversación aparecerá aquí. Mientras tanto, prueba a Ota escribiendo como cliente.
            }
          </os-empty>
        } @else {
          <ul>
            @for (c of conversations(); track c.id) {
              <li>
                <button type="button" class="row" [class.active]="c.id === selectedId()" [attr.aria-current]="c.id === selectedId()" (click)="select(c.id)">
                  <span class="row-top">
                    <strong class="name">{{ name(c.contact) }}</strong>
                    <time class="os-muted">{{ time(c.lastMessageAt) }}</time>
                  </span>
                  <span class="preview os-muted">
                    @if (c.lastMessage; as m) {
                      @if (m.status === 'suggested') { <mat-icon aria-hidden="true">edit_note</mat-icon> }
                      {{ m.author === 'customer' ? '' : m.author === 'bot' ? 'Ota: ' : m.author === 'agent' ? 'Tú: ' : '' }}{{ m.body }}
                    }
                  </span>
                  <span class="row-tags">
                    @if (c.needsAttention) { <os-badge tone="warning">Por atender</os-badge> }
                    @if (c.channel === 'simulator') { <os-badge tone="neutral">Prueba</os-badge> }
                    @if (c.unread) { <span class="unread" [attr.aria-label]="c.unread + ' sin leer'">{{ c.unread }}</span> }
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </nav>

      <section class="os-panel chat" aria-label="Conversación">
        @if (simulating()) {
          <div class="sim-start">
            <os-empty icon="science" heading="Escribe como si fueras un cliente">
              Los mensajes no salen a WhatsApp: sirven para ver cómo responde Ota con los datos de tu tienda. Prueba «¿tienen poleras negras talla M?» o «¿hacen envíos a Santa Cruz?».
            </os-empty>
            <form class="composer" (submit)="$event.preventDefault(); sendAsCustomer()">
              <os-field label="Mensaje del cliente" labelHidden>
                <textarea osControl rows="2" maxlength="2000" placeholder="Mensaje del cliente" [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown.enter)="onEnter($event, 'customer')"></textarea>
              </os-field>
              <button mat-flat-button class="os-primary" type="submit" [disabled]="!draft().trim() || busy()">
                <mat-icon>send</mat-icon>
                Enviar como cliente
              </button>
            </form>
          </div>
        } @else if (detail(); as d) {
          <header class="chat-head">
            <button type="button" class="os-icon-button back" aria-label="Volver a la lista" title="Volver a la lista" (click)="selectedId.set(null)">
              <mat-icon>arrow_back</mat-icon>
            </button>
            <div class="who">
              <strong>{{ name(d.contact) }}</strong>
              <span class="os-muted" [class.digits]="d.contact.phone">{{ reach(d.contact) }}</span>
            </div>
            <os-badge [tone]="statusTones[d.status]">{{ statusLabels[d.status] }}</os-badge>
            <div class="head-actions">
              @if (d.status === 'human') {
                <button mat-button type="button" (click)="setStatus('bot')"><mat-icon>support_agent</mat-icon>Devolver a Ota</button>
              } @else if (d.status === 'bot') {
                <button mat-button type="button" (click)="setStatus('human')"><mat-icon>front_hand</mat-icon>Atender yo</button>
              }
              @if (d.status !== 'closed') {
                <button mat-button type="button" (click)="setStatus('closed')"><mat-icon>check_circle</mat-icon>Cerrar</button>
              }
            </div>
          </header>

          <ol class="messages" #scroller>
            @for (m of d.messages; track m.id) {
              @if (m.status === 'note') {
                <li class="note"><mat-icon aria-hidden="true">info</mat-icon>{{ m.body }}</li>
              } @else if (m.status === 'suggested') {
                <li class="bubble out suggestion">
                  <span class="by">Ota sugiere · espera tu aprobación</span>
                  <textarea
                    class="suggestion-text"
                    rows="4"
                    maxlength="4096"
                    aria-label="Respuesta sugerida por Ota; puedes corregirla antes de enviarla"
                    [value]="suggestionText(m)"
                    (input)="editSuggestion(m.id, $any($event.target).value)"
                  ></textarea>
                  @if (m.requestContact) { <ng-container *ngTemplateOutlet="askPhone" /> }
                  <ng-container *ngTemplateOutlet="sources; context: { $implicit: m }" />
                  <div class="suggestion-actions">
                    <button mat-flat-button class="os-primary" type="button" [disabled]="busy() || !d.windowOpen" (click)="approve(m)">
                      <mat-icon>send</mat-icon>
                      {{ edits()[m.id] !== undefined && edits()[m.id] !== m.body ? 'Enviar corregida' : 'Enviar' }}
                    </button>
                    <button mat-button type="button" [disabled]="busy()" (click)="regenerate()"><mat-icon>refresh</mat-icon>Otra respuesta</button>
                    <button mat-button type="button" [disabled]="busy()" (click)="discard(m)"><mat-icon>close</mat-icon>Descartar</button>
                  </div>
                </li>
              } @else {
                <li class="bubble" [class.out]="m.direction === 'out'" [class.failed]="m.status === 'failed'">
                  <span class="by">{{ authorLabel(m) }}</span>
                  <p>{{ m.body }}</p>
                  @if (m.requestContact) { <ng-container *ngTemplateOutlet="askPhone" /> }
                  @if (m.author === 'bot') { <ng-container *ngTemplateOutlet="sources; context: { $implicit: m }" /> }
                  <span class="meta os-muted">
                    {{ time(m.createdAt) }}
                    @if (m.direction === 'out') {
                      <mat-icon [attr.aria-label]="deliveryLabel(m)" [title]="deliveryLabel(m)">{{ deliveryIcon(m) }}</mat-icon>
                    }
                  </span>
                  @if (m.error) { <span class="error">{{ m.error }}</span> }
                </li>
              }
            }
          </ol>

          <ng-template #askPhone>
            <span class="ask-phone"><mat-icon aria-hidden="true">contact_phone</mat-icon>Lleva un botón para que comparta su número</span>
          </ng-template>

          <ng-template #sources let-m>
            @if (m.toolCalls?.length) {
              <details class="sources">
                <summary>De dónde salió ({{ m.toolCalls.length }} {{ m.toolCalls.length === 1 ? 'consulta' : 'consultas' }})</summary>
                <ul>
                  @for (t of m.toolCalls; track $index) {
                    @let v = describe(t);
                    <li [class.empty]="v.empty">
                      <strong>{{ v.title }}</strong>
                      @if (v.lines.length) {
                        <ul class="facts">
                          @for (line of v.lines; track $index) { <li>{{ line }}</li> }
                        </ul>
                      }
                      <details class="raw">
                        <summary>Datos técnicos</summary>
                        <pre>{{ t.output }}</pre>
                      </details>
                    </li>
                  }
                </ul>
              </details>
            }
          </ng-template>

          @if (!d.windowOpen) {
            <os-notice kind="info" class="window">
              Pasaron más de 24 horas desde el último mensaje de este cliente. WhatsApp solo deja escribirle con una plantilla aprobada; podrás responder cuando vuelva a escribir.
            </os-notice>
          } @else {
            <form class="composer" (submit)="$event.preventDefault(); submit()">
              @if (d.channel === 'simulator') {
                <div class="os-segmented as" role="group" aria-label="Escribes como">
                  <button type="button" [attr.aria-pressed]="writeAs() === 'customer'" (click)="writeAs.set('customer')">Cliente de prueba</button>
                  <button type="button" [attr.aria-pressed]="writeAs() === 'store'" (click)="writeAs.set('store')">Tienda</button>
                </div>
              }
              <os-field label="Mensaje" labelHidden [error]="sendError()">
                <textarea
                  osControl
                  rows="2"
                  maxlength="4096"
                  [placeholder]="writeAs() === 'customer' && d.channel === 'simulator' ? 'Escribe como cliente' : 'Escribe tu respuesta; Enter envía, Mayús+Enter salta de línea'"
                  [value]="draft()"
                  (input)="draft.set($any($event.target).value)"
                  (keydown.enter)="onEnter($event, writeAs() === 'customer' && d.channel === 'simulator' ? 'customer' : 'store')"
                ></textarea>
              </os-field>
              <button mat-flat-button class="os-primary" type="submit" [disabled]="!draft().trim() || busy()">
                <mat-icon>send</mat-icon>
                {{ writeAs() === 'customer' && d.channel === 'simulator' ? 'Enviar como cliente' : 'Enviar' }}
              </button>
            </form>
            @if (d.status === 'bot' && !(writeAs() === 'customer' && d.channel === 'simulator')) {
              <p class="os-muted hint">Si escribes tú, Ota deja de responder en esta conversación hasta que la devuelvas.</p>
            }
          }
        } @else {
          <os-empty icon="chat" heading="Elige una conversación">
            Verás los mensajes, lo que sugiere Ota y de dónde sacó cada dato.
          </os-empty>
        }
      </section>
    </div>

    <p class="os-muted foot">
      <a routerLink="../ota">Ajustes de Ota</a> · <a routerLink="../whatsapp-conexion">Conexión con WhatsApp</a>
    </p>
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .os-list-toolbar os-field { flex: 1 1 220px; max-width: 320px; }
    .inbox {
      display: grid;
      grid-template-columns: minmax(240px, 320px) minmax(0, 1fr);
      gap: var(--os-space-3);
      height: calc(100dvh - 300px);
      min-height: 460px;
    }
    .list { overflow-y: auto; padding: 0; }
    .list ul { list-style: none; margin: 0; padding: 0; }
    .pad { padding: var(--os-space-4); }
    .row {
      display: grid;
      gap: 2px;
      width: 100%;
      padding: var(--os-space-3);
      border: 0;
      border-bottom: 1px solid var(--os-color-line);
      border-left: 3px solid transparent;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      &:hover { background: var(--os-color-surface-raised); }
      &.active { background: var(--os-color-surface-raised); border-left-color: var(--os-store-color); }
    }
    .row-top { display: flex; justify-content: space-between; gap: var(--os-space-2); }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    time { font-size: var(--os-text-sm); font-variant-numeric: tabular-nums; flex-shrink: 0; }
    .preview {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      font-size: var(--os-text-sm);
      mat-icon { width: 16px; height: 16px; font-size: 16px; vertical-align: -3px; }
    }
    .row-tags { display: flex; flex-wrap: wrap; gap: var(--os-space-1); align-items: center; margin-top: 2px; }
    .unread {
      margin-left: auto;
      min-width: 20px;
      padding: 0 6px;
      border-radius: 999px;
      background: var(--os-color-text);
      color: var(--os-color-bg);
      font-size: var(--os-text-sm);
      font-weight: 700;
      text-align: center;
    }

    .chat { display: flex; flex-direction: column; min-height: 0; padding: 0; }
    .chat > os-empty { margin: auto; }
    .chat-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--os-space-2) var(--os-space-3);
      padding: var(--os-space-3) var(--os-space-4);
      border-bottom: 1px solid var(--os-color-line);
    }
    .who { display: grid; span { font-size: var(--os-text-sm); } .digits { font-family: var(--os-font-mono); } }
    .head-actions { display: flex; flex-wrap: wrap; margin-left: auto; }
    .back { display: none; }

    .messages {
      flex: 1;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: var(--os-space-2);
      margin: 0;
      padding: var(--os-space-4);
      list-style: none;
    }
    .bubble {
      position: relative;
      max-width: min(560px, 85%);
      padding: var(--os-space-2) var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-panel);
      background: var(--os-color-surface-raised);
      p { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
      &.out { align-self: flex-end; background: color-mix(in srgb, var(--os-store-color) 14%, var(--os-color-surface)); border-color: color-mix(in srgb, var(--os-store-color) 35%, var(--os-color-line)); }
      &.failed { border-color: var(--os-color-danger); }
    }
    .by { display: block; font-size: var(--os-text-sm); font-weight: 600; color: var(--os-color-text-muted); margin-bottom: 2px; }
    .meta { display: flex; align-items: center; justify-content: flex-end; gap: 4px; font-size: var(--os-text-sm); mat-icon { width: 16px; height: 16px; font-size: 16px; } }
    .error { display: block; margin-top: var(--os-space-1); color: var(--os-color-danger); font-size: var(--os-text-sm); }
    .note {
      align-self: center;
      display: flex;
      gap: var(--os-space-1);
      align-items: center;
      max-width: 90%;
      color: var(--os-color-text-muted);
      font-size: var(--os-text-sm);
      text-align: center;
      mat-icon { width: 16px; height: 16px; font-size: 16px; flex-shrink: 0; }
    }

    /* La sugerencia es un borrador: borde punteado y texto editable, hasta que alguien la envía. */
    .suggestion {
      width: min(560px, 85%);
      border-style: dashed;
      border-width: 2px;
      background: var(--os-color-surface);
    }
    .suggestion-text {
      width: 100%;
      box-sizing: border-box;
      padding: var(--os-space-2);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-bg);
      color: var(--os-color-text);
      font: inherit;
      resize: vertical;
    }
    .ask-phone { display: flex; align-items: center; gap: 6px; margin-top: var(--os-space-1); font-size: var(--os-text-sm); color: var(--os-color-info); mat-icon { width: 18px; height: 18px; font-size: 18px; flex: none; } }
    .suggestion-actions { display: flex; flex-wrap: wrap; gap: var(--os-space-1); margin-top: var(--os-space-2); }
    .sources {
      margin-top: var(--os-space-1);
      font-size: var(--os-text-sm);
      summary { cursor: pointer; color: var(--os-color-text-muted); }
      ul { margin: var(--os-space-1) 0 0; padding-left: var(--os-space-4); }
      > ul { list-style: none; padding-left: 0; }
      li { margin-bottom: var(--os-space-1); }
      li.empty > strong { color: var(--os-color-text-muted); }
      .facts { margin: 2px 0 0; padding-left: var(--os-space-4); list-style: '– '; }
      .facts li { margin: 0; overflow-wrap: anywhere; }
      .raw summary { font-size: 12px; }
      pre {
        max-height: 140px;
        overflow: auto;
        margin: 2px 0 var(--os-space-2);
        padding: var(--os-space-2);
        border-radius: var(--os-radius-field);
        background: var(--os-color-bg);
        font-family: var(--os-font-mono);
        font-size: 12px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
    }

    .composer {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--os-space-2);
      padding: var(--os-space-3) var(--os-space-4);
      border-top: 1px solid var(--os-color-line);
      os-field { flex: 1 1 260px; }
      .as { flex-basis: 100%; }
    }
    .window { margin: var(--os-space-3) var(--os-space-4); }
    .hint { margin: 0 var(--os-space-4) var(--os-space-3); font-size: var(--os-text-sm); }
    .sim-start { display: flex; flex-direction: column; justify-content: center; flex: 1; .composer { border-top: 0; } }
    .foot { margin-top: var(--os-space-3); font-size: var(--os-text-sm); }

    @media (max-width: 760px) {
      .inbox { grid-template-columns: minmax(0, 1fr); height: auto; min-height: 0; }
      .inbox.has-selection .list, .inbox:not(.has-selection) .chat { display: none; }
      .chat { height: calc(100dvh - 180px); }
      .back { display: inline-flex; }
      .head-actions { margin-left: 0; width: 100%; }
    }
  `,
})
export class InboxPage {
  private readonly api = inject(AssistantApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly attention = inject(AttentionService);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly filters = CONVERSATION_FILTERS;
  protected readonly filterLabels = CONVERSATION_FILTER_LABELS;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;

  protected readonly filter = signal<ConversationFilter>('attention');
  protected readonly query = signal('');
  protected readonly conversations = signal<ConversationSummaryDto[]>([]);
  protected readonly loaded = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly attentionCount = signal(0);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly detail = signal<ConversationDetailDto | null>(null);
  protected readonly simulating = signal(false);
  protected readonly draft = signal('');
  protected readonly writeAs = signal<'customer' | 'store'>('customer');
  protected readonly busy = signal(false);
  protected readonly sendError = signal<string | null>(null);
  /** Correcciones a las sugerencias, por id de mensaje (sobreviven al refresco). */
  protected readonly edits = signal<Record<string, string>>({});

  private readonly storeId = computed(() => this.stores.active()?.id ?? null);
  private lastCount = 0;

  constructor() {
    effect(() => {
      const id = this.storeId();
      this.filter();
      this.query();
      if (id) untracked(() => void this.refresh());
    });
    effect(() => {
      const id = this.selectedId();
      untracked(() => {
        this.detail.set(null);
        this.lastCount = 0;
        if (id) void this.loadDetail(id);
      });
    });
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refresh(true);
    }, POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected setFilter(f: ConversationFilter): void {
    this.filter.set(f);
  }

  protected select(id: string): void {
    this.simulating.set(false);
    this.draft.set('');
    this.sendError.set(null);
    this.selectedId.set(id);
  }

  protected startSimulation(): void {
    this.selectedId.set(null);
    this.draft.set('');
    this.simulating.set(true);
  }

  async refresh(quiet = false): Promise<void> {
    const storeId = this.storeId();
    if (!storeId) return;
    try {
      const [list, summary] = await Promise.all([
        this.api.conversations(storeId, this.filter(), this.query()),
        this.api.summary(storeId),
      ]);
      this.conversations.set(list);
      this.attentionCount.set(summary.attention);
      this.attention.setWhatsapp(storeId, summary.attention);
      this.loadError.set(null);
      const id = this.selectedId();
      if (quiet && id) await this.loadDetail(id);
    } catch (error) {
      if (!quiet) this.loadError.set(assistantError(error, 'No se pudo cargar la bandeja'));
    } finally {
      this.loaded.set(true);
    }
  }

  private async loadDetail(id: string): Promise<void> {
    const storeId = this.storeId();
    if (!storeId) return;
    try {
      const d = await this.api.conversation(storeId, id);
      if (this.selectedId() !== id) return;
      this.detail.set(d);
      if (d.messages.length !== this.lastCount) {
        this.lastCount = d.messages.length;
        requestAnimationFrame(() => {
          const el = this.scroller()?.nativeElement;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    } catch (error) {
      this.sendError.set(assistantError(error, 'No se pudo abrir la conversación'));
    }
  }

  protected onEnter(event: Event, as: 'customer' | 'store'): void {
    const e = event as KeyboardEvent;
    if (e.shiftKey) return;
    e.preventDefault();
    if (as === 'customer') void this.sendAsCustomer();
    else void this.submit();
  }

  protected submit(): void {
    const d = this.detail();
    if (d?.channel === 'simulator' && this.writeAs() === 'customer') void this.sendAsCustomer();
    else void this.sendAsStore();
  }

  protected async sendAsCustomer(): Promise<void> {
    const storeId = this.storeId();
    const text = this.draft().trim();
    if (!storeId || !text || this.busy()) return;
    const d = this.detail();
    await this.run(async () => {
      const { conversationId } = await this.api.simulate(storeId, text, d?.contact.phone ?? undefined, d?.contact.name ?? undefined);
      this.draft.set('');
      this.simulating.set(false);
      if (this.selectedId() === conversationId) await this.loadDetail(conversationId);
      else {
        this.filter.set('all');
        this.selectedId.set(conversationId);
      }
    }, 'Ota no pudo responder');
  }

  private async sendAsStore(): Promise<void> {
    const storeId = this.storeId();
    const d = this.detail();
    const text = this.draft().trim();
    if (!storeId || !d || !text || this.busy()) return;
    await this.run(async () => {
      const sent = await this.api.send(storeId, d.id, text);
      this.draft.set('');
      if (sent.status === 'failed') this.sendError.set(sent.error ?? 'No se pudo enviar');
    }, 'No se pudo enviar');
  }

  protected suggestionText(m: ChatMessageDto): string {
    return this.edits()[m.id] ?? m.body;
  }

  protected editSuggestion(id: string, text: string): void {
    this.edits.update((e) => ({ ...e, [id]: text }));
  }

  protected async approve(m: ChatMessageDto): Promise<void> {
    const storeId = this.storeId();
    if (!storeId) return;
    const edited = this.edits()[m.id];
    const text = edited !== undefined && edited.trim() !== m.body ? edited.trim() : undefined;
    if (edited !== undefined && !edited.trim()) {
      this.sendError.set('La respuesta está vacía. Escríbela o descártala');
      return;
    }
    await this.run(async () => {
      const sent = await this.api.approve(storeId, m.id, text);
      if (sent.status === 'failed') this.sendError.set(sent.error ?? 'No se pudo enviar');
      else this.toast.ok(text ? 'Enviada con tu corrección' : 'Enviada');
    }, 'No se pudo enviar la sugerencia');
  }

  protected async discard(m: ChatMessageDto): Promise<void> {
    const storeId = this.storeId();
    if (!storeId) return;
    await this.run(() => this.api.discard(storeId, m.id), 'No se pudo descartar');
  }

  protected async regenerate(): Promise<void> {
    const storeId = this.storeId();
    const d = this.detail();
    if (!storeId || !d) return;
    await this.run(() => this.api.regenerate(storeId, d.id), 'Ota no pudo preparar otra respuesta');
  }

  protected async setStatus(status: ConversationStatus): Promise<void> {
    const storeId = this.storeId();
    const d = this.detail();
    if (!storeId || !d) return;
    await this.run(async () => {
      await this.api.setStatus(storeId, d.id, status);
      this.toast.ok(status === 'bot' ? 'Ota vuelve a atender esta conversación' : status === 'human' ? 'Ahora la atiendes tú: Ota no responderá' : 'Conversación cerrada');
    }, 'No se pudo cambiar');
  }

  /** Ejecuta una acción, muestra el error si falla y refresca lista y conversación. */
  private async run(action: () => Promise<unknown>, fallback: string): Promise<void> {
    this.busy.set(true);
    this.sendError.set(null);
    try {
      await action();
      await this.refresh(true);
    } catch (error) {
      this.sendError.set(assistantError(error, fallback));
    } finally {
      this.busy.set(false);
    }
  }

  protected authorLabel(m: ChatMessageDto): string {
    switch (m.author) {
      case 'customer':
        return this.detail()?.contact.name || 'Cliente';
      case 'bot':
        return 'Ota';
      case 'agent':
        return 'Tú';
      default:
        return 'Aviso automático';
    }
  }

  protected deliveryIcon(m: ChatMessageDto): string {
    return { sent: 'check', delivered: 'done_all', read: 'done_all', failed: 'error' }[m.status as string] ?? 'schedule';
  }

  protected deliveryLabel(m: ChatMessageDto): string {
    return { sent: 'Enviado', delivered: 'Entregado', read: 'Leído', failed: 'No se envió' }[m.status as string] ?? 'Enviando';
  }

  protected describe = describeToolCall;

  protected time = chatTime;
  protected name = contactName;
  protected reach = contactReach;
}

import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import {
  AI_PROVIDER_INFO,
  BOT_MODE_INFO,
  DATA_SOURCE_INFO,
  type AiConfigDto,
  type AiProviderName,
  type BotMode,
  type BusinessDto,
  type DataSourceConfigDto,
  type UpdateBusinessDto,
} from '@o-stores/contracts';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { AssistantApi, assistantError } from './assistant-api';
import { OtaIntro } from './ota-intro';

interface Draft {
  mode: BotMode;
  botName: string;
  greeting: string;
  instructions: string;
  handoffMessage: string;
  provider: AiProviderName;
  model: string;
  baseUrl: string;
  source: DataSourceConfigDto['type'];
  productsCsvUrl: string;
  faqsCsvUrl: string;
  infoCsvUrl: string;
  deliveryCsvUrl: string;
  templateName: string;
  templateLanguage: string;
}

const MODES = Object.entries(BOT_MODE_INFO) as [BotMode, { label: string; description: string }][];
const PROVIDERS = Object.entries(AI_PROVIDER_INFO) as [AiProviderName, { label: string; description: string }][];
const SOURCES = Object.entries(DATA_SOURCE_INFO) as [DataSourceConfigDto['type'], { label: string; description: string }][];

function draftFrom(b: BusinessDto): Draft {
  const ai = b.ai as AiConfigDto & { model?: string; baseUrl?: string };
  const ds = b.dataSource as DataSourceConfigDto & Partial<Record<'productsCsvUrl' | 'faqsCsvUrl' | 'infoCsvUrl' | 'deliveryCsvUrl', string>>;
  return {
    mode: b.mode,
    botName: b.botName,
    greeting: b.greeting ?? '',
    instructions: b.instructions ?? '',
    handoffMessage: b.handoffMessage ?? '',
    provider: ai.provider,
    model: ai.model ?? '',
    baseUrl: ai.baseUrl ?? '',
    source: ds.type,
    productsCsvUrl: ds.productsCsvUrl ?? '',
    faqsCsvUrl: ds.faqsCsvUrl ?? '',
    infoCsvUrl: ds.infoCsvUrl ?? '',
    deliveryCsvUrl: ds.deliveryCsvUrl ?? '',
    templateName: b.templates.orderStatus?.name ?? '',
    templateLanguage: b.templates.orderStatus?.language ?? 'es',
  };
}

function bodyFrom(d: Draft): UpdateBusinessDto {
  const opt = (v: string) => v.trim() || undefined;
  const ai: AiConfigDto =
    d.provider === 'openai-compatible'
      ? { provider: d.provider, model: d.model.trim(), ...(opt(d.baseUrl) ? { baseUrl: d.baseUrl.trim() } : {}) }
      : d.provider === 'rules'
        ? { provider: 'rules' }
        : { provider: d.provider, ...(opt(d.model) ? { model: d.model.trim() } : {}) };
  const dataSource: DataSourceConfigDto =
    d.source === 'sheets'
      ? {
          type: 'sheets',
          productsCsvUrl: d.productsCsvUrl.trim(),
          ...(opt(d.faqsCsvUrl) ? { faqsCsvUrl: d.faqsCsvUrl.trim() } : {}),
          ...(opt(d.infoCsvUrl) ? { infoCsvUrl: d.infoCsvUrl.trim() } : {}),
          ...(opt(d.deliveryCsvUrl) ? { deliveryCsvUrl: d.deliveryCsvUrl.trim() } : {}),
        }
      : { type: d.source };
  return {
    mode: d.mode,
    botName: d.botName.trim(),
    greeting: d.greeting.trim() || null,
    instructions: d.instructions.trim() || null,
    handoffMessage: d.handoffMessage.trim() || null,
    ai,
    dataSource,
    templates: { orderStatus: d.templateName.trim() ? { name: d.templateName.trim(), language: d.templateLanguage.trim() || 'es' } : null },
  };
}

/** WhatsApp › Ota: cómo atiende el asistente, qué IA usa y de dónde saca los datos. */
@Component({
  selector: 'os-ota-page',
  imports: [MatButtonModule, RouterLink, OS_UI, OtaIntro],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header">
      <div>
        <h1>Ota</h1>
        <p class="os-muted lead">Tu asistente de WhatsApp. Responde solo con datos reales de tu tienda; lo que no sabe, te lo pasa.</p>
      </div>
      <div class="actions">
        <button mat-flat-button class="os-primary" type="button" [disabled]="!dirty() || saving()" (click)="save()">
          <mat-icon>check</mat-icon>
          {{ saving() ? 'Guardando…' : 'Guardar' }}
        </button>
      </div>
    </header>

    <os-ota-intro [storeName]="stores.active()?.name ?? 'tu tienda'" [botName]="business()?.botName || 'Ota'" />

    @if (message(); as m) {
      <os-notice class="message" [kind]="m.kind">{{ m.text }}</os-notice>
    }

    @switch (state()) {
      @case ('loading') { <p class="os-muted">Cargando…</p> }
      @case ('error') { <os-notice kind="error">{{ loadError() }}</os-notice> }
      @default {
        @if (draft(); as d) {
          <div class="layout">
            <os-form-section heading="Cómo atiende" icon="support_agent" description="Puedes cambiarlo cuando quieras; las conversaciones no se pierden.">
              <fieldset class="os-fieldset">
                <legend class="os-field-label">Modo</legend>
                <div class="os-choices">
                  @for (m of modes; track m[0]) {
                    <label class="os-choice">
                      <input type="radio" name="mode" [checked]="d.mode === m[0]" (change)="set('mode', m[0])" />
                      <strong>{{ m[1].label }}</strong>
                      <small>{{ m[1].description }}</small>
                    </label>
                  }
                </div>
              </fieldset>
            </os-form-section>

            <os-form-section heading="Su forma de hablar" icon="record_voice_over" description="Ota tutea, escribe corto y no inventa. Aquí le das tu estilo.">
              <os-field label="Nombre" span="third" hint="Ej.: Ota" [error]="fieldError('botName')">
                <input osControl maxlength="40" [value]="d.botName" (input)="set('botName', $any($event.target).value)" />
              </os-field>
              <os-field label="Saludo" optional span="two-thirds" hint="Solo en el modo sin IA. Ej.: ¡Hola! Soy Ota de O-store, ¿qué estás buscando?" [error]="fieldError('greeting')">
                <input osControl maxlength="500" [value]="d.greeting" (input)="set('greeting', $any($event.target).value)" />
              </os-field>
              <os-field label="Indicaciones" optional hint="Ej.: Recomienda la sudadera cuando pregunten por abrigo. No ofrezcas descuentos. Los pedidos se despachan martes y viernes." [error]="fieldError('instructions')">
                <textarea osControl rows="4" maxlength="2000" [value]="d.instructions" (input)="set('instructions', $any($event.target).value)"></textarea>
              </os-field>
              <os-field label="Al pasar a una persona" optional hint="Ej.: Te paso con Oscar, te escribe en unos minutos. Vacío: Ota lo dice con sus palabras." [error]="fieldError('handoffMessage')">
                <input osControl maxlength="300" [value]="d.handoffMessage" (input)="set('handoffMessage', $any($event.target).value)" />
              </os-field>
            </os-form-section>

            <os-form-section heading="Inteligencia" icon="psychology" description="Qué la hace entender. Puedes empezar gratis y cambiar después sin perder nada.">
              <fieldset class="os-fieldset">
                <legend class="os-field-label">Proveedor</legend>
                <div class="os-choices">
                  @for (p of providers; track p[0]) {
                    <label class="os-choice">
                      <input type="radio" name="provider" [checked]="d.provider === p[0]" (change)="set('provider', p[0])" />
                      <strong>{{ p[1].label }}</strong>
                      <small>
                        {{ p[1].description }}
                        @if (!business()!.providers[p[0]]) { <em>Falta su clave en el servidor: mientras tanto, Ota usa reglas.</em> }
                      </small>
                    </label>
                  }
                </div>
              </fieldset>
              @if (d.provider === 'anthropic' || d.provider === 'gemini') {
                <os-field label="Modelo" optional span="half" [hint]="d.provider === 'anthropic' ? 'Vacío: claude-haiku-5-5 (el más barato). Para conversaciones difíciles: claude-sonnet-5-5' : 'Vacío: gemini-flash-latest'" [error]="fieldError('ai.model')">
                  <input osControl class="mono" maxlength="80" [value]="d.model" (input)="set('model', $any($event.target).value)" />
                </os-field>
              }
              @if (d.provider === 'openai-compatible') {
                <os-field label="Modelo" span="half" hint="Ej.: llama-3.3-70b-versatile (Groq)" [error]="fieldError('ai.model')">
                  <input osControl class="mono" maxlength="120" [value]="d.model" (input)="set('model', $any($event.target).value)" />
                </os-field>
                <os-field label="Dirección del servicio" optional span="half" hint="Ej.: https://api.groq.com/openai/v1. Vacío: la del servidor" [error]="fieldError('ai.baseUrl')">
                  <input osControl class="mono" type="url" maxlength="500" [value]="d.baseUrl" (input)="set('baseUrl', $any($event.target).value)" />
                </os-field>
              }
            </os-form-section>

            <os-form-section heading="De dónde saca los datos" icon="database" description="Ota solo responde con lo que encuentra aquí: productos, precios, tallas, entregas y pedidos.">
              <fieldset class="os-fieldset">
                <legend class="os-field-label">Fuente</legend>
                <div class="os-choices">
                  @for (s of sources; track s[0]) {
                    <label class="os-choice">
                      <input type="radio" name="source" [checked]="d.source === s[0]" (change)="set('source', s[0])" />
                      <strong>{{ s[1].label }}</strong>
                      <small>{{ s[1].description }}</small>
                    </label>
                  }
                </div>
              </fieldset>
              @if (d.source === 'sheets') {
                <os-notice kind="info" class="span">
                  Publica cada pestaña de tu hoja como CSV (Archivo › Compartir › Publicar en la web) y pega aquí los enlaces. Lo publicado lo puede ver cualquiera con el enlace: no pongas costos ni datos internos.
                </os-notice>
                <os-field label="Productos (CSV)" hint="Ej.: https://docs.google.com/spreadsheets/d/e/…/pub?gid=0&single=true&output=csv" [error]="fieldError('dataSource.productsCsvUrl')">
                  <input osControl class="mono" type="url" maxlength="500" [value]="d.productsCsvUrl" (input)="set('productsCsvUrl', $any($event.target).value)" />
                </os-field>
                <os-field label="Preguntas frecuentes (CSV)" optional span="half" [error]="fieldError('dataSource.faqsCsvUrl')">
                  <input osControl class="mono" type="url" maxlength="500" [value]="d.faqsCsvUrl" (input)="set('faqsCsvUrl', $any($event.target).value)" />
                </os-field>
                <os-field label="Datos del negocio (CSV)" optional span="half" hint="Horario, dirección, pagos" [error]="fieldError('dataSource.infoCsvUrl')">
                  <input osControl class="mono" type="url" maxlength="500" [value]="d.infoCsvUrl" (input)="set('infoCsvUrl', $any($event.target).value)" />
                </os-field>
                <os-field label="Entregas (CSV)" optional span="half" [error]="fieldError('dataSource.deliveryCsvUrl')">
                  <input osControl class="mono" type="url" maxlength="500" [value]="d.deliveryCsvUrl" (input)="set('deliveryCsvUrl', $any($event.target).value)" />
                </os-field>
              }
            </os-form-section>

            <os-form-section heading="Avisos de pedidos" icon="notifications" description="Cuando cambias el estado de un pedido, Ota se lo cuenta al cliente por WhatsApp. Si pasaron más de 24 h desde su último mensaje, WhatsApp exige una plantilla aprobada por Meta.">
              <os-field label="Plantilla aprobada" optional span="half" hint="Ej.: estado_pedido. Sus variables: {{ '{{1}}' }} nombre, {{ '{{2}}' }} pedido, {{ '{{3}}' }} estado" [error]="fieldError('templates.orderStatus.name')">
                <input osControl class="mono" maxlength="512" [value]="d.templateName" (input)="set('templateName', $any($event.target).value)" />
              </os-field>
              <os-field label="Idioma" span="third" hint="Ej.: es" [error]="fieldError('templates.orderStatus.language')">
                <input osControl class="mono" maxlength="10" [value]="d.templateLanguage" (input)="set('templateLanguage', $any($event.target).value)" />
              </os-field>
            </os-form-section>
          </div>
          <p class="os-muted foot"><a routerLink="../whatsapp">Ir a la bandeja</a> para probar a Ota como cliente.</p>
        }
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .message { margin-bottom: var(--os-space-4); }
    .layout { display: grid; gap: var(--os-space-4); max-width: 820px; }
    .span { grid-column: 1 / -1; }
    .mono { font-family: var(--os-font-mono); }
    em { display: block; margin-top: 2px; font-style: normal; color: var(--os-color-text); }
    .foot { margin-top: var(--os-space-4); }
  `,
})
export class OtaPage {
  private readonly api = inject(AssistantApi);
  protected readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);

  protected readonly modes = MODES;
  protected readonly providers = PROVIDERS;
  protected readonly sources = SOURCES;

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly loadError = signal('');
  protected readonly business = signal<BusinessDto | null>(null);
  protected readonly draft = signal<Draft | null>(null);
  protected readonly saving = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  protected readonly fields = signal<Record<string, string>>({});

  protected readonly dirty = computed(() => {
    const b = this.business();
    const d = this.draft();
    return !!b && !!d && JSON.stringify(bodyFrom(d)) !== JSON.stringify(bodyFrom(draftFrom(b)));
  });

  hasUnsavedChanges(): boolean {
    return this.dirty() && !this.saving();
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.stores.active()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  protected set<K extends keyof Draft>(key: K, value: Draft[K]): void {
    this.draft.update((d) => (d ? { ...d, [key]: value } : d));
  }

  protected fieldError(path: string): string | null {
    return this.fields()[path] ?? null;
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      const b = await this.api.business(storeId);
      this.business.set(b);
      this.draft.set(draftFrom(b));
      this.state.set('ready');
    } catch (error) {
      this.loadError.set(assistantError(error, 'No se pudo cargar a Ota'));
      this.state.set('error');
    }
  }

  protected async save(): Promise<void> {
    const storeId = this.stores.active()?.id;
    const d = this.draft();
    if (!storeId || !d || this.saving()) return;
    this.saving.set(true);
    this.message.set(null);
    this.fields.set({});
    try {
      const b = await this.api.update(storeId, bodyFrom(d));
      this.business.set(b);
      this.draft.set(draftFrom(b));
      this.toast.ok(`Guardado. Ota atiende en modo «${BOT_MODE_INFO[b.mode].label.toLowerCase()}».`);
    } catch (error) {
      const fields = error instanceof HttpErrorResponse ? ((error.error as { fields?: Record<string, string> } | null)?.fields ?? {}) : {};
      this.fields.set(fields);
      this.message.set({ kind: 'error', text: assistantError(error, 'No se pudo guardar. Inténtalo otra vez') });
    } finally {
      this.saving.set(false);
    }
  }
}

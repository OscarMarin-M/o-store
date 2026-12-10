import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

/** Un paso de la conversación de ejemplo. `tool` = lo que Ota consultó (lo mismo que muestra la Bandeja). */
interface Step {
  from: 'client' | 'ota' | 'tool';
  text: string;
}

const BENEFITS: { icon: string; title: string; text: string }[] = [
  { icon: 'schedule', title: 'Contesta al momento', text: 'También de noche y en feriados, con los precios, tallas y stock reales de tu tienda.' },
  { icon: 'shopping_cart', title: 'Arma el carrito', text: 'Manda un enlace con el carrito listo: el cliente solo paga. Esas ventas salen en Reportes como «WhatsApp (Ota)».' },
  { icon: 'local_shipping', title: 'Responde «¿cómo va mi pedido?»', text: 'Busca los pedidos del número que escribe y le dice en qué paso están.' },
  { icon: 'notifications', title: 'Avisa los cambios', text: 'Cuando confirmas el pago o despachas, el cliente recibe el aviso por WhatsApp.' },
  { icon: 'front_hand', title: 'No inventa', text: 'Si no encuentra el dato o le piden hablar con alguien, te pasa la conversación a «Por atender».' },
  { icon: 'tune', title: 'Tú decides cuánto hace', text: 'Empieza sugiriendo respuestas que apruebas tú; cuando confíes, déjala contestar sola.' },
];

/** Conversación de ejemplo con O-store. Las consultas son las herramientas reales de Ota. */
const SCRIPT: Step[] = [
  { from: 'client', text: 'Hola, ¿tienen la sudadera de las cadenas en talla M?' },
  { from: 'tool', text: 'Buscó «cadenas» en tus productos: 1 resultado' },
  { from: 'tool', text: 'Revisó «Encadenado a la venganza»: negra, talla M, con stock' },
  { from: 'ota', text: '¡Hola! Sí, la sudadera «Encadenado a la venganza» en negro talla M está disponible. Cuesta Bs 300. ¿Te armo el carrito?' },
  { from: 'client', text: 'Sí porfa. ¿Llega a Cochabamba?' },
  { from: 'tool', text: 'Consultó las entregas: recojo en La Paz o encomienda' },
  { from: 'tool', text: 'Armó un enlace de compra: 1 sudadera, talla M' },
  { from: 'ota', text: 'Sí, por encomienda: eliges la empresa y el flete se paga al recoger. Tu carrito está listo aquí 👉 o-store.com.bo/?carrito=… Al terminar pagas con QR.' },
  { from: 'client', text: '(dos días después) ¿Cómo va mi pedido?' },
  { from: 'tool', text: 'Encontró 1 pedido de este número: #1042, enviado' },
  { from: 'ota', text: 'Tu pedido #1042 ya salió por encomienda 📦 Guía 58213. Te llega en 1 o 2 días.' },
];

const HIDDEN_KEY = 'os:ota-intro-hidden';

/**
 * WhatsApp › Ota: qué es Ota y una conversación simulada que se reproduce al pedirla
 * (sin movimiento si la persona lo prefiere así). Se puede ocultar; se recuerda.
 */
@Component({
  selector: 'os-ota-intro',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (hidden()) {
      <button mat-button type="button" class="reopen" (click)="setHidden(false)">
        <mat-icon>help</mat-icon>¿Qué es Ota y cómo atiende?
      </button>
    } @else {
      <section class="os-panel intro" aria-labelledby="ota-intro-title">
        <div class="about">
          <h2 id="ota-intro-title">Qué hace Ota por {{ storeName() }}</h2>
          <p class="os-muted">
            Ota es un asistente que atiende el WhatsApp de tu tienda. Lee lo que escribe el cliente, consulta tu catálogo,
            tus entregas y sus pedidos, y responde con esos datos. Todo queda en la Bandeja, con lo que consultó.
          </p>
          <ul class="benefits">
            @for (b of benefits; track b.title) {
              <li>
                <mat-icon aria-hidden="true">{{ b.icon }}</mat-icon>
                <div><strong>{{ b.title }}</strong><span>{{ b.text }}</span></div>
              </li>
            }
          </ul>
          <button mat-button type="button" class="hide" (click)="setHidden(true)">
            <mat-icon>visibility_off</mat-icon>Ocultar esta explicación
          </button>
        </div>

        <figure class="demo">
          <div class="phone" role="log" aria-live="polite" aria-label="Conversación de ejemplo">
            <div class="phone-head">
              <span class="avatar" aria-hidden="true">{{ botName().charAt(0) }}</span>
              <div><strong>{{ storeName() }}</strong><small>{{ typing() ? 'escribiendo…' : 'en línea' }}</small></div>
            </div>
            <div #chat class="chat">
              @for (s of shown(); track $index) {
                <p class="msg {{ s.from }}">
                  @if (s.from === 'tool') { <mat-icon aria-hidden="true">manage_search</mat-icon> }
                  {{ s.text }}
                </p>
              }
              @if (typing()) {
                <p class="msg ota dots" aria-label="Ota está escribiendo"><span></span><span></span><span></span></p>
              }
              @if (!shown().length) {
                <p class="placeholder os-muted">Mira una conversación de ejemplo: un cliente pregunta, compra y luego sigue su pedido.</p>
              }
            </div>
          </div>
          <figcaption>
            <button mat-flat-button class="os-primary" type="button" (click)="play()" [disabled]="playing()">
              <mat-icon>{{ done() ? 'replay' : 'play_arrow' }}</mat-icon>
              {{ playing() ? 'Reproduciendo…' : done() ? 'Ver de nuevo' : 'Ver la simulación' }}
            </button>
            <small class="os-muted">
              Ejemplo. Las líneas en azul son las consultas de Ota: el cliente no las ve, tú sí, en la Bandeja.
              En el modo «Sugiere», cada respuesta espera tu aprobación antes de enviarse.
            </small>
          </figcaption>
        </figure>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .reopen { margin-bottom: var(--os-space-2); }
    .intro {
      display: grid;
      gap: var(--os-space-5);
      padding: var(--os-space-5);
      margin-bottom: var(--os-space-4);
      border-left: 3px solid var(--os-color-info);
    }
    @media (min-width: 1100px) {
      .intro { grid-template-columns: minmax(0, 1fr) 380px; align-items: start; }
    }
    h2 { margin: 0 0 var(--os-space-2); font-size: var(--os-text-lg); }
    .about > p { margin: 0 0 var(--os-space-4); max-width: 65ch; }
    .benefits {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: var(--os-space-3) var(--os-space-5);
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    }
    .benefits li { display: flex; gap: var(--os-space-3); align-items: flex-start; }
    .benefits mat-icon { color: var(--os-color-info); flex: none; }
    .benefits strong { display: block; }
    .benefits span { color: var(--os-color-text-muted); font-size: var(--os-text-sm); }
    .hide { margin-top: var(--os-space-4); }

    .demo { margin: 0; display: grid; gap: var(--os-space-3); }
    .phone {
      border: 1px solid var(--os-color-line);
      border-radius: 18px;
      background: var(--os-color-bg);
      overflow: hidden;
    }
    .phone-head {
      display: flex;
      align-items: center;
      gap: var(--os-space-3);
      padding: var(--os-space-3) var(--os-space-4);
      background: var(--os-color-surface-raised);
      border-bottom: 1px solid var(--os-color-line);
    }
    .phone-head small { display: block; color: var(--os-color-text-muted); font-size: var(--os-text-sm); }
    .avatar {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: var(--os-store-color, var(--os-color-info));
      color: var(--os-color-bg);
      font-weight: 700;
    }
    .chat {
      display: flex;
      flex-direction: column;
      gap: var(--os-space-2);
      height: 440px;
      overflow-y: auto;
      padding: var(--os-space-4);
      scroll-behavior: smooth;
    }
    .msg {
      margin: 0;
      max-width: 85%;
      padding: var(--os-space-2) var(--os-space-3);
      border-radius: 12px;
      font-size: var(--os-text-sm);
      line-height: 1.45;
      animation: msg-in 180ms ease-out;
    }
    .client { align-self: flex-start; background: var(--os-color-surface-raised); border-bottom-left-radius: 4px; }
    .ota { align-self: flex-end; background: var(--os-color-success); color: var(--os-color-bg); border-bottom-right-radius: 4px; }
    .tool {
      align-self: center;
      display: flex;
      gap: var(--os-space-1);
      align-items: center;
      max-width: 95%;
      padding: 2px var(--os-space-3);
      background: var(--os-color-info-soft);
      color: var(--os-color-info);
      border-radius: 10px;
      font-size: 0.8125rem;
    }
    .tool mat-icon { width: 16px; height: 16px; font-size: 16px; }
    .dots { display: flex; gap: 4px; padding: var(--os-space-3); }
    .dots span { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.5; animation: dot 900ms infinite; }
    .dots span:nth-child(2) { animation-delay: 150ms; }
    .dots span:nth-child(3) { animation-delay: 300ms; }
    .placeholder { margin: auto; text-align: center; max-width: 30ch; font-size: var(--os-text-sm); }
    figcaption { display: grid; gap: var(--os-space-2); justify-items: start; }
    @keyframes msg-in { from { opacity: 0; transform: translateY(6px); } }
    @keyframes dot { 50% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) {
      .msg, .dots span { animation: none; }
      .chat { scroll-behavior: auto; }
    }
  `,
})
export class OtaIntro {
  readonly storeName = input.required<string>();
  readonly botName = input('Ota');

  protected readonly benefits = BENEFITS;
  protected readonly hidden = signal(localStorage.getItem(HIDDEN_KEY) === '1');
  private readonly count = signal(0);
  protected readonly typing = signal(false);
  protected readonly playing = signal(false);
  protected readonly shown = computed(() => SCRIPT.slice(0, this.count()));
  protected readonly done = computed(() => this.count() === SCRIPT.length);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly chat = viewChild<ElementRef<HTMLElement>>('chat');

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  protected setHidden(hidden: boolean): void {
    this.hidden.set(hidden);
    if (hidden) localStorage.setItem(HIDDEN_KEY, '1');
    else localStorage.removeItem(HIDDEN_KEY);
  }

  /** Reproduce la conversación: antes de cada respuesta de Ota, «escribiendo…». */
  protected play(): void {
    this.stop();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.count.set(SCRIPT.length);
      return;
    }
    this.count.set(0);
    this.playing.set(true);
    const advance = () => {
      const i = this.count();
      if (i >= SCRIPT.length) return this.stop();
      const step = SCRIPT[i];
      const wait = step.from === 'ota' ? 1400 : step.from === 'tool' ? 700 : 1100;
      this.typing.set(step.from === 'ota');
      this.timer = setTimeout(() => {
        this.typing.set(false);
        this.count.set(i + 1);
        this.scrollChat();
        this.timer = setTimeout(advance, step.from === 'client' ? 500 : 300);
      }, wait);
    };
    advance();
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.typing.set(false);
    this.playing.set(false);
  }

  private scrollChat(): void {
    // Tras pintar el mensaje nuevo.
    setTimeout(() => {
      const chat = this.chat()?.nativeElement;
      chat?.scrollTo({ top: chat.scrollHeight });
    });
  }
}

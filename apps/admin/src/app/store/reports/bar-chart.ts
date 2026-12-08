import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';

export interface BarPoint {
  /** Etiqueta del eje (corta). */
  label: string;
  /** Nombre completo para el aviso y la tabla. */
  name: string;
  value: number;
  /** Línea extra del aviso: «2 pedidos». */
  detail?: string;
}

const HEIGHT = 200;
const COMPACT_HEIGHT = 96;
const PAD_TOP = 12;
const AXIS_BOTTOM = 24;
const PAD_LEFT = 64;

/** Máximo «redondo» del eje: 1, 2, 2,5 o 5 × 10ⁿ por encima del valor. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}

/**
 * Gráfico de barras de una sola serie (ingresos por día o por mes). Barras finas
 * en tinta secundaria que se aclaran al señalarlas; aviso al pasar el cursor o
 * con las flechas del teclado. Sin librería: SVG medido al ancho real, para que
 * los textos no se escalen.
 */
@Component({
  selector: 'os-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()' },
  template: `
    @if (width()) {
    <svg
      [attr.width]="width()"
      [attr.height]="height()"
      [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
      role="img"
      [attr.aria-label]="label()"
      tabindex="0"
      (keydown)="onKey($event)"
      (blur)="active.set(null)"
      (pointerleave)="active.set(null)"
    >
      @if (!compact()) {
        @for (t of ticks(); track t.value) {
          <line class="grid" [attr.x1]="left()" [attr.x2]="width()" [attr.y1]="t.y" [attr.y2]="t.y" />
          <text class="tick" [attr.x]="left() - 8" [attr.y]="t.y + 4" text-anchor="end">{{ t.text }}</text>
        }
      }
      <line class="base" [attr.x1]="left()" [attr.x2]="width()" [attr.y1]="baseY()" [attr.y2]="baseY()" />
      @for (b of bars(); track $index) {
        <g (pointerenter)="active.set($index)" (pointerdown)="active.set($index)">
          <rect class="hit" [attr.x]="b.slotX" y="0" [attr.width]="b.slotW" [attr.height]="height()" />
          @if (b.h > 0) {
            <path class="bar" [class.on]="active() === $index" [attr.d]="b.path" />
          }
          @if (b.showLabel) {
            <text class="tick" [attr.x]="b.cx" [attr.y]="height() - 6" text-anchor="middle">{{ b.label }}</text>
          }
        </g>
      }
    </svg>
    } @else {
      <div [style.height.px]="height()"></div>
    }
    @if (tip(); as t) {
      <div class="tip" [style.left.px]="t.x" [style.top.px]="t.y" role="status">
        <strong>{{ t.name }}</strong>
        <span>{{ t.value }}</span>
        @if (t.detail) {
          <span class="muted">{{ t.detail }}</span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-width: 0;
      /* Su ancho lo pone el contenedor, nunca el SVG (si no, no encogería). */
      contain: inline-size;
    }
    svg {
      display: block;
      overflow: visible;
      border-radius: var(--os-radius-field);
    }
    svg:focus-visible {
      outline: 2px solid var(--os-color-focus);
      outline-offset: 4px;
    }
    .grid {
      stroke: var(--os-color-line);
      stroke-width: 1;
      stroke-dasharray: 2 4;
    }
    .base {
      stroke: var(--os-color-line);
      stroke-width: 1;
    }
    .tick {
      fill: var(--os-color-text-muted);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .hit {
      fill: transparent;
    }
    .bar {
      fill: var(--os-color-text-muted);
    }
    .bar.on {
      fill: var(--os-color-text);
    }
    .tip {
      position: absolute;
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 140px;
      padding: var(--os-space-2) var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-surface-raised);
      font-size: var(--os-text-sm);
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      transform: translate(-50%, calc(-100% - 8px));
      white-space: nowrap;
    }
    .muted {
      color: var(--os-color-text-muted);
    }
  `,
})
export class OsBarChart {
  readonly points = input.required<BarPoint[]>();
  /** Formato de los valores (eje y aviso). */
  readonly format = input.required<(value: number) => string>();
  /** Formato corto del eje: «Bs 1,2 mil». */
  readonly formatAxis = input<(value: number) => string>();
  /** Descripción para lectores de pantalla. */
  readonly label = input.required<string>();
  /** Sin eje vertical ni líneas guía, más bajo (Inicio). */
  readonly compact = input(false);

  protected readonly width = signal(0);
  protected readonly active = signal<number | null>(null);

  protected readonly height = computed(() => (this.compact() ? COMPACT_HEIGHT : HEIGHT));
  protected readonly left = computed(() => (this.compact() ? 0 : PAD_LEFT));
  protected readonly baseY = computed(() => this.height() - AXIS_BOTTOM);
  private readonly max = computed(() => niceMax(Math.max(0, ...this.points().map((p) => p.value))));

  private y(value: number): number {
    return this.baseY() - (value / this.max()) * (this.baseY() - PAD_TOP);
  }

  protected readonly ticks = computed(() => {
    const max = this.max();
    const axis = this.formatAxis() ?? this.format();
    return [0, 0.25, 0.5, 0.75, 1].map((f) => ({ value: max * f, y: this.y(max * f), text: axis(max * f) }));
  });

  protected readonly bars = computed(() => {
    const points = this.points();
    const plot = this.width() - this.left();
    const slotW = plot / Math.max(points.length, 1);
    const barW = Math.max(2, Math.min(28, slotW * 0.62));
    // Etiquetas del eje sin chocar: una cada `every` barras (~44 px cada una).
    const every = Math.max(1, Math.ceil(44 / slotW));
    return points.map((p, i) => {
      const slotX = this.left() + i * slotW;
      const cx = slotX + slotW / 2;
      const top = this.y(p.value);
      const h = this.baseY() - top;
      const r = Math.min(4, barW / 2, h);
      const x = cx - barW / 2;
      // Extremo de datos redondeado arriba; base recta sobre el eje.
      const path = `M${x},${this.baseY()} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${this.baseY()} Z`;
      return { slotX, slotW, cx, h, path, label: p.label, showLabel: i % every === 0 };
    });
  });

  protected readonly tip = computed(() => {
    const i = this.active();
    if (i === null) return null;
    const p = this.points()[i];
    const b = this.bars()[i];
    if (!p || !b) return null;
    const half = 80;
    return {
      x: Math.min(Math.max(b.cx, half), this.width() - half),
      y: Math.min(this.y(p.value), this.baseY() - 8),
      name: p.name,
      value: this.format()(p.value),
      detail: p.detail,
    };
  });

  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) => this.width.set(Math.max(200, Math.floor(entry.contentRect.width))));
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.points().length;
    if (!count) return;
    const current = this.active();
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = current === null ? 0 : Math.min(count - 1, current + 1);
    else if (event.key === 'ArrowLeft') next = current === null ? count - 1 : Math.max(0, current - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    else if (event.key === 'Escape') next = null;
    else return;
    event.preventDefault();
    this.active.set(next);
  }
}

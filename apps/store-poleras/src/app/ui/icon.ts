import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Trazos de 24×24 de los pocos iconos que usa la tienda. */
const PATHS = {
  // Bolsa de compras: asa arriba y boca ancha (no un basurero).
  bag: 'M6 3 3.5 7v12.5A1.5 1.5 0 0 0 5 21h14a1.5 1.5 0 0 0 1.5-1.5V7L18 3H6ZM3.5 7h17M15.5 10.5a3.5 3.5 0 0 1-7 0',
  close: 'M6 6l12 12M18 6 6 18',
  menu: 'M4 7h16M4 12h16M4 17h10',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  back: 'M15 5l-7 7 7 7',
  ruler: 'M3 15 15 3l6 6L9 21l-6-6Zm4-1 2 2m1-5 2 2m1-5 2 2',
  check: 'M5 12.5 10 17 19 7',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4',
  chat: 'M4 20l1.3-3.9A8 8 0 1 1 8 19.3L4 20Z',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-14v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z',
  instagram: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Zm5 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM17.5 6.5h.01',
  tiktok: 'M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.5 2.5 2.3 4.2 5 4.5',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  needle: 'M18 3 6 15l-2 6 6-2L22 7l-4-4Zm-2 2 3 3M8 13l3 3',
  tape: 'M3 8h18v8H3V8Zm4 0v3m4-3v4m4-4v3m4-3v4',
  parcel: 'M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4m-8 4v8',
  // Ticket de pedido: borde inferior dentado y líneas de texto.
  tag: 'M4 4h7l9 9-7 7-9-9V4Zm4.5 4.5h.01',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6m-6 4h4',
  qr: 'M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h2v2h-2v-2Zm4 0h2v2h-2v-2Zm-4 4h2v2h-2v-2Zm4 0h2v2h-2v-2Z',
} as const;

export type IconName = keyof typeof PATHS;

@Component({
  selector: 'sp-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path [attr.d]="paths[name()]" />
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      width: 20px;
      height: 20px;
      flex: none;
    }
    svg {
      width: 100%;
      height: 100%;
    }
  `,
})
export class SpIcon {
  protected readonly paths = PATHS;
  readonly name = input.required<IconName>();
}

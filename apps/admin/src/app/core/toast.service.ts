import { Injectable, signal } from '@angular/core';

/** Enlace opcional del aviso: «Ver producto» tras guardar y volver a la lista. */
export interface ToastLink {
  label: string;
  commands: readonly unknown[];
}

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
  link?: ToastLink;
}

/** Cuánto se queda cada aviso: los errores, más, para que dé tiempo a leerlos. */
const DURATION = { ok: 5000, info: 5000, error: 9000 } as const;
/** Con enlace se queda más, para que dé tiempo a usarlo. */
const LINK_DURATION = 8000;
const MAX_VISIBLE = 3;

/**
 * Avisos flotantes del admin: confirman lo que pasó tras una acción («Producto
 * guardado») aunque la persona esté al final de la página o haya cambiado de
 * pantalla. Los errores de un campo siguen junto al campo; esto es para el resultado.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private next = 0;
  private readonly list = signal<Toast[]>([]);
  readonly toasts = this.list.asReadonly();

  ok(text: string, link?: ToastLink): void {
    this.show('ok', text, link);
  }

  info(text: string, link?: ToastLink, duration?: number): void {
    this.show('info', text, link, duration);
  }

  error(text: string): void {
    this.show('error', text);
  }

  dismiss(id: number): void {
    this.list.update((all) => all.filter((t) => t.id !== id));
  }

  private show(kind: Toast['kind'], text: string, link?: ToastLink, duration = link ? LINK_DURATION : DURATION[kind]): void {
    const id = ++this.next;
    // El mismo aviso dos veces seguidas no se apila.
    this.list.update((all) => [...all.filter((t) => t.text !== text), { id, kind, text, link }].slice(-MAX_VISIBLE));
    setTimeout(() => this.dismiss(id), duration);
  }
}

import { Injectable } from '@angular/core';

/** Pasado este tiempo, repetir la compra es una compra nueva y no un reintento. */
const RETRY_MS = 60 * 60_000;
const STORAGE_KEY = 'o-stores:checkout-attempt';

interface Attempt {
  key: string;
  at: number;
  /** Lo que se envió: con otros datos u otros productos ya no es el mismo intento. */
  sent: string;
}

/**
 * Evita pedidos repetidos con mala señal. Si la red se corta después de que la API guardó
 * el pedido, el cliente no se entera y vuelve a tocar «Confirmar». Cada compra lleva una
 * clave al azar que se conserva mientras se reintenta lo mismo: la API la reconoce y
 * devuelve el pedido ya creado. Vive en sessionStorage: aguanta una recarga y se borra al
 * cerrar la pestaña, porque lo enviado incluye los datos del cliente.
 */
@Injectable({ providedIn: 'root' })
export class CheckoutAttempt {
  private current: Attempt | null = null;

  /** La clave para enviar esta compra: la misma si es un reintento, otra si algo cambió. */
  keyFor(storeId: string, input: unknown, now = Date.now()): string {
    const sent = `${storeId} ${JSON.stringify(input)}`;
    const last = this.current ?? this.read();
    if (last && last.sent === sent && now - last.at < RETRY_MS) return last.key;
    this.current = { key: randomKey(), at: now, sent };
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch {
      // Sin almacenamiento (modo privado): vale mientras no se recargue la página.
    }
    return this.current.key;
  }

  /** La compra llegó: la siguiente, aunque sea igual, es otra. */
  done(): void {
    this.current = null;
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nada guardado.
    }
  }

  private read(): Attempt | null {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Attempt | null;
      return saved && typeof saved.key === 'string' && typeof saved.at === 'number' ? saved : null;
    } catch {
      return null;
    }
  }
}

/** 24 bytes al azar en base64url (32 letras): será el enlace privado del pedido. */
function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

import { DestroyRef, effect, inject, untracked } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { ConfirmService } from './confirm.service';

/** Pantallas con un formulario que puede quedar a medias. */
export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

/**
 * Antes de salir de un formulario con cambios sin guardar, pregunta. Sirve para
 * cualquier ruta: si la pantalla no implementa `hasUnsavedChanges`, deja pasar.
 */
export const unsavedChangesGuard: CanDeactivateFn<Partial<HasUnsavedChanges>> = (component) => {
  if (!component?.hasUnsavedChanges?.()) return true;
  return inject(ConfirmService).ask({
    title: '¿Salir sin guardar?',
    message: 'Los cambios que hiciste en esta pantalla se perderán.',
    confirmLabel: 'Salir sin guardar',
    destructive: true,
  });
};

/**
 * Al recargar o cerrar la pestaña con cambios sin guardar, el navegador pregunta
 * (con su propio mensaje). Se llama en el constructor de la pantalla.
 */
export function warnBeforeUnload(hasChanges: () => boolean): void {
  const handler = (event: BeforeUnloadEvent) => {
    if (hasChanges()) event.preventDefault();
  };
  window.addEventListener('beforeunload', handler);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('beforeunload', handler));
}

/** Foto comparable de un formulario: dos fotos iguales = sin cambios. */
export function snapshot(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (v === undefined ? null : v));
}

/**
 * Sigue los cambios de un formulario: toma la foto de `state` cuando `ready` pasa
 * a verdadero (terminó de cargar) y compara al salir. Mientras `busy` (guardando,
 * que suele terminar navegando) no avisa. `mark()` vuelve a tomar la foto tras
 * guardar sin salir de la pantalla. Se crea en un campo de la clase.
 */
export function trackUnsaved(ready: () => boolean, state: () => unknown, busy: () => boolean) {
  let baseline: string | null = null;
  effect(() => {
    if (ready()) untracked(() => (baseline = snapshot(state())));
    else baseline = null;
  });
  return {
    changed: () => baseline !== null && !busy() && snapshot(state()) !== baseline,
    mark: () => {
      baseline = snapshot(state());
    },
  };
}

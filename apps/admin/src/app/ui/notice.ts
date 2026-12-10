import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';

export type NoticeKind = 'ok' | 'error' | 'info' | 'warning';

const ICONS: Record<NoticeKind, string> = {
  ok: 'check_circle',
  error: 'error',
  info: 'info',
  warning: 'warning',
};

/**
 * Aviso de una pantalla: resultado de guardar, error o información.
 *
 *   <os-notice kind="ok">Ajustes guardados.</os-notice>
 *
 * Los errores se anuncian al momento a los lectores de pantalla (role="alert");
 * el resto, de forma educada (role="status").
 */
@Component({
  selector: 'os-notice',
  imports: [MatIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'os-notice',
    '[class.os-notice-ok]': "kind() === 'ok'",
    '[class.os-notice-error]': "kind() === 'error'",
    '[class.os-notice-warning]': "kind() === 'warning'",
    '[class.os-notice-info]': "kind() === 'info'",
    '[attr.role]': "kind() === 'error' ? 'alert' : 'status'",
  },
  template: `
    <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
    <div class="os-notice-body"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-start;
      gap: var(--os-space-2);
      max-width: 860px;
      padding: var(--os-space-2) var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-left: 3px solid var(--tone);
      border-radius: var(--os-radius-field);
      background: var(--os-color-surface);
      --tone: var(--os-color-text-muted);
    }
    :host(.os-notice-ok) { --tone: var(--os-color-success); }
    :host(.os-notice-error) { --tone: var(--os-color-danger); }
    :host(.os-notice-warning) { --tone: var(--os-color-accent); }
    :host(.os-notice-info) { --tone: var(--os-color-info); background: linear-gradient(var(--os-color-info-soft), var(--os-color-info-soft)), var(--os-color-surface); }
    mat-icon { flex: none; color: var(--tone); }
    .os-notice-body { min-width: 0; padding-top: 1px; }
  `,
})
export class OsNotice {
  constructor() {
    // Un error que aparece fuera de la vista (tras guardar al final de un formulario
    // largo) se trae a la vista: si no, parece que el botón no hizo nada.
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      if (this.kind() !== 'error') return;
      const box = host.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) host.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }

  readonly kind = input<NoticeKind>('info');
  protected readonly icon = computed(() => ICONS[this.kind()]);
}

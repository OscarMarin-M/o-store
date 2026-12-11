import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { ToastService } from '../core/toast.service';

const ICONS = { ok: 'check_circle', error: 'error', info: 'info' } as const;

/** Dónde aparecen los avisos de `ToastService`; va una vez, en el marco del admin. */
@Component({
  selector: 'os-toaster',
  imports: [MatIcon, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack" aria-live="polite" aria-relevant="additions">
      @for (t of toasts.toasts(); track t.id) {
        <div class="toast" [class]="t.kind" [attr.role]="t.kind === 'error' ? 'alert' : 'status'">
          <mat-icon aria-hidden="true">{{ icons[t.kind] }}</mat-icon>
          <span class="text">{{ t.text }}</span>
          @if (t.link; as l) {
            <a class="toast-link" [routerLink]="l.commands" (click)="toasts.dismiss(t.id)">{{ l.label }}</a>
          }
          <button type="button" class="close" (click)="toasts.dismiss(t.id)" aria-label="Cerrar aviso" title="Cerrar aviso">
            <mat-icon aria-hidden="true">close</mat-icon>
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    .toast-link {
      flex: none;
      color: var(--os-color-accent-ink);
      font-weight: 700;
      white-space: nowrap;
      pointer-events: auto;
    }
    .stack {
      position: fixed;
      right: var(--os-space-5);
      bottom: var(--os-space-5);
      z-index: 60;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: var(--os-space-2);
      pointer-events: none;

      // En móvil, por encima de la barra de acciones fija.
      @media (max-width: 767px) {
        left: var(--os-space-3);
        right: var(--os-space-3);
        bottom: calc(76px + env(safe-area-inset-bottom));
        align-items: stretch;
      }
    }

    .toast {
      display: flex;
      align-items: center;
      gap: var(--os-space-2);
      max-width: 420px;
      padding: var(--os-space-2) var(--os-space-2) var(--os-space-2) var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-left: 3px solid var(--tone);
      border-radius: var(--os-radius-panel);
      background: var(--os-color-surface-raised);
      color: var(--os-color-text);
      pointer-events: auto;
      animation: enter 200ms ease-out;

      > .mat-icon {
        flex: none;
        color: var(--tone);
      }

      @media (max-width: 767px) {
        max-width: none;
      }
    }

    .ok { --tone: var(--os-color-success); }
    .error { --tone: var(--os-color-danger); }
    .info { --tone: var(--os-color-text-muted); }

    .text {
      flex: 1;
      min-width: 0;
    }

    .close {
      display: grid;
      flex: none;
      place-items: center;
      padding: 4px;
      border: 0;
      border-radius: var(--os-radius-field);
      background: none;
      color: var(--os-color-text-muted);
      cursor: pointer;

      &:hover { color: var(--os-color-text); }
      &:focus-visible { outline: 2px solid var(--os-color-focus); }

      .mat-icon { width: 18px; height: 18px; font-size: 18px; }
    }

    @keyframes enter {
      from { opacity: 0; transform: translateY(8px); }
    }
  `,
})
export class OsToaster {
  protected readonly toasts = inject(ToastService);
  protected readonly icons = ICONS;
}

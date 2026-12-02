import { ChangeDetectionStrategy, Component, Directive, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';

/** Acción en la cabecera de una ficha (un enlace o botón de texto). */
@Directive({ selector: '[osCardAction]' })
export class OsCardAction {}

/**
 * Ficha: un bloque con título, acciones opcionales y contenido. Para detalles de
 * solo lectura (pedido, cliente); para editar, os-form-section.
 *
 *   <os-card heading="Cliente" icon="person">
 *     <a mat-button osCardAction [routerLink]="…">Ver ficha</a>
 *     …contenido…
 *   </os-card>
 */
@Component({
  selector: 'os-card',
  imports: [MatIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'os-panel os-card', role: 'region', '[attr.aria-labelledby]': 'headingId' },
  template: `
    <header class="os-card-header">
      @if (icon(); as i) {
        <mat-icon aria-hidden="true">{{ i }}</mat-icon>
      }
      <h2 [id]="headingId">{{ heading() }}</h2>
      <div class="os-card-actions"><ng-content select="[osCardAction]" /></div>
    </header>
    <div class="os-card-body" [class.os-card-flush]="flush()"><ng-content /></div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .os-card-header {
      display: flex;
      align-items: center;
      gap: var(--os-space-2);
      min-height: 48px;
      padding: var(--os-space-2) var(--os-space-3) var(--os-space-2) var(--os-space-4);
      border-bottom: 1px solid var(--os-color-line);

      .mat-icon.material-symbols-outlined {
        width: 20px;
        height: 20px;
        font-size: 20px;
        color: var(--os-color-text-muted);
      }
    }
    h2 {
      flex: 1;
      margin: 0;
      font-size: var(--os-text-base);
      font-weight: 600;
    }
    .os-card-actions {
      display: flex;
      gap: var(--os-space-1);
    }
    .os-card-actions:empty {
      display: none;
    }
    .os-card-body {
      padding: var(--os-space-4);
    }
    .os-card-flush {
      padding: 0;
    }
  `,
})
export class OsCard {
  private static next = 0;
  protected readonly headingId = `os-card-${OsCard.next++}`;
  readonly heading = input.required<string>();
  readonly icon = input<string | null>(null);
  /** Sin relleno: para tablas que llegan al borde. */
  readonly flush = input(false);
}

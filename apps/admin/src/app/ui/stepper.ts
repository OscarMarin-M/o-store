import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIcon } from '@angular/material/icon';

/**
 * Cantidad con botones de menos y más, de `min` a `max`:
 *   <os-stepper of="Polera Kitsune (M)" [value]="n" [max]="stock" (changed)="set($event)" />
 */
@Component({
  selector: 'os-stepper',
  imports: [MatIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': '"Cantidad de " + of()' },
  template: `
    <button type="button" class="os-icon-button" aria-label="Una menos" title="Una menos" [disabled]="value() <= min()" (click)="set(value() - 1)">
      <mat-icon>remove</mat-icon>
    </button>
    <input
      class="num"
      inputmode="numeric"
      [attr.aria-label]="'Cantidad de ' + of()"
      [value]="value()"
      (change)="type($any($event.target))"
    />
    <button type="button" class="os-icon-button" aria-label="Una más" title="Una más" [disabled]="value() >= max()" (click)="set(value() + 1)">
      <mat-icon>add</mat-icon>
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
    }

    input {
      width: 40px;
      padding: 4px;
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-bg);
      color: var(--os-color-text);
      font: inherit;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class OsStepper {
  /** De qué se cuenta (para lectores de pantalla). */
  readonly of = input.required<string>();
  readonly value = input.required<number>();
  readonly min = input(1);
  readonly max = input(999);
  readonly changed = output<number>();

  protected set(n: number): void {
    this.changed.emit(Math.max(this.min(), Math.min(this.max(), n)));
  }

  protected type(box: HTMLInputElement): void {
    const n = Math.floor(Number(box.value)) || this.min();
    this.set(n);
    // Si el valor corregido es el que ya había, Angular no repinta la casilla.
    box.value = String(Math.max(this.min(), Math.min(this.max(), n)));
  }
}

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  fieldApplies,
  type ModuleData,
  type ModuleDefinition,
  type ModuleField,
  type ModuleFieldOption,
  type ModuleFieldValue,
} from '@o-stores/contracts';
import { OS_UI } from '../../ui/ui';

/**
 * Opciones de un campo de referencia (p. ej. las guías de tallas de la tienda) y
 * dónde se gestionan.
 */
export interface ReferenceOptions {
  options: ModuleFieldOption[];
  /** Enlace a la sección donde se crean, relativo a la tienda: ['guias-de-tallas']. */
  manage: { path: string; label: string } | null;
}

/**
 * Valores del formulario: como ModuleData, pero los números se guardan tal como se
 * escriben ('180', '12,5') hasta construir la entrada con moduleInput.
 */
export type ModuleDraft = Record<string, ModuleFieldValue>;

/** Datos guardados → borrador del formulario. */
export function moduleDraft(def: ModuleDefinition, data: ModuleData | undefined): ModuleDraft {
  const draft: ModuleDraft = {};
  for (const field of def.fields) {
    const value = data?.[field.key] ?? null;
    draft[field.key] = field.type === 'number' ? (value === null ? '' : String(value)) : value;
  }
  return draft;
}

/** Borrador → entrada para la API (la valida moduleDataSchema). */
export function moduleInput(def: ModuleDefinition, draft: ModuleDraft): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const field of def.fields) {
    const value = draft[field.key];
    if (field.type === 'number') {
      const text = String(value ?? '').trim();
      input[field.key] = text === '' ? null : Number(text.replace(',', '.'));
    } else {
      input[field.key] = value;
    }
  }
  return input;
}

interface FieldView {
  field: ModuleField;
  options: readonly ModuleFieldOption[];
  /** Opción vacía de un select; null = no se puede dejar vacío. */
  emptyLabel: string | null;
  manage: ReferenceOptions['manage'];
}

/**
 * Sección del formulario de producto con los campos de un módulo, pintada desde su
 * definición: sirve para cualquier módulo sin código propio.
 */
@Component({
  selector: 'os-module-fields',
  imports: [RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'os-module-fields' },
  template: `
    @let def = definition();
    <os-form-section [heading]="def.form.heading" [icon]="def.form.icon" [description]="def.form.description">
      @for (view of views(); track view.field.key) {
        @let field = view.field;
        @switch (field.type) {
          @case ('boolean') {
            <label class="os-check">
              <input type="checkbox" [checked]="data()[field.key] === true" (change)="set(field, $any($event.target).checked)" />
              <strong>{{ field.label }}</strong>
              <small>{{ $any(field).description }}</small>
            </label>
          }
          @case ('multiselect') {
            <fieldset class="os-fieldset" [attr.aria-describedby]="field.hint || errors()[field.key] ? 'mf-' + def.id + '-' + field.key : null">
              <legend class="os-field-label">{{ field.label }}</legend>
              <div class="toggles">
                @for (option of view.options; track option.value) {
                  <label class="toggle">
                    <input type="checkbox" [checked]="has(field, option.value)" (change)="toggle(field, option.value, $any($event.target).checked)" />
                    <mat-icon aria-hidden="true">check</mat-icon>
                    {{ option.label }}
                  </label>
                }
              </div>
              @if (errors()[field.key]; as e) {
                <p class="os-field-message os-field-error" [id]="'mf-' + def.id + '-' + field.key" role="alert">{{ e }}</p>
              } @else if (field.hint) {
                <p class="os-field-message" [id]="'mf-' + def.id + '-' + field.key">{{ field.hint }}</p>
              }
            </fieldset>
          }
          @default {
            <os-field
              [label]="field.label"
              [span]="field.span ?? 'full'"
              [hint]="field.hint"
              [error]="errors()[field.key]"
              [suffix]="$any(field).unit ?? null"
            >
              @switch (field.type) {
                @case ('longtext') {
                  <textarea osControl rows="3" [attr.maxlength]="$any(field).max" [value]="text(field)" (input)="set(field, $any($event.target).value)"></textarea>
                }
                @case ('number') {
                  <input osControl class="num" inputmode="decimal" autocomplete="off" [value]="text(field)" (input)="set(field, $any($event.target).value)" />
                }
                @case ('text') {
                  <input
                    osControl
                    autocomplete="off"
                    [class.os-mono]="$any(field).code"
                    [attr.spellcheck]="$any(field).code ? 'false' : null"
                    [attr.maxlength]="$any(field).max"
                    [value]="text(field)"
                    (input)="set(field, $any($event.target).value)"
                  />
                }
                @default {
                  <select osControl (change)="set(field, $any($event.target).value || null)">
                    @if (view.emptyLabel !== null) {
                      <option value="" [selected]="!data()[field.key]">{{ view.emptyLabel }}</option>
                    }
                    @for (option of view.options; track option.value) {
                      <option [value]="option.value" [selected]="data()[field.key] === option.value">{{ option.label }}</option>
                    }
                  </select>
                }
              }
              @if (view.manage; as manage) {
                <span osHint>
                  @if (!view.options.length) { Aún no hay ninguna. }
                  <a [routerLink]="['/tienda', storeId(), manage.path]">{{ manage.label }}</a>
                </span>
              }
            </os-field>
          }
        }
      }
    </os-form-section>
  `,
  styles: `
    :host {
      display: block;
    }

    // Varias opciones a la vez: botones que se marcan, como los filtros de las listas.
    .toggles {
      display: flex;
      flex-wrap: wrap;
      gap: var(--os-space-2);
    }

    .toggle {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: var(--os-space-1);
      padding: 6px var(--os-space-3);
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-bg);
      color: var(--os-color-text-muted);
      cursor: pointer;

      // La casilla sigue ahí (teclado y lectores) pero la cubre la etiqueta entera.
      input {
        position: absolute;
        inset: 0;
        margin: 0;
        opacity: 0;
        cursor: pointer;
      }

      .mat-icon.material-symbols-outlined {
        display: none;
        width: 18px;
        height: 18px;
        font-size: 18px;
      }

      &:hover {
        color: var(--os-color-text);
      }

      &:has(input:checked) {
        border-color: var(--os-color-text);
        background: var(--os-color-surface-raised);
        color: var(--os-color-text);
        font-weight: 600;

        .mat-icon.material-symbols-outlined {
          display: inline-block;
        }
      }

      &:has(input:focus-visible) {
        outline: 2px solid var(--os-color-focus);
        outline-offset: 2px;
      }
    }

    .os-fieldset .os-field-message {
      margin-top: 6px;
    }
  `,
})
export class OsModuleFields {
  readonly definition = input.required<ModuleDefinition>();
  readonly data = input.required<ModuleDraft>();
  /** Errores por clave de campo (fit, weightGsm…). */
  readonly errors = input<Record<string, string>>({});
  /** Opciones de los campos de referencia, por fuente ('apparel.sizeGuides'). */
  readonly references = input<Record<string, ReferenceOptions>>({});
  readonly storeId = input.required<string>();
  readonly dataChange = output<ModuleDraft>();

  /** Campos que aplican con los datos actuales (los demás se ocultan). */
  protected readonly views = computed<FieldView[]>(() => {
    const data = this.data() as Parameters<typeof fieldApplies>[1];
    const references = this.references();
    return this.definition()
      .fields.filter((field) => fieldApplies(field, data))
      .map((field) => {
        if (field.type === 'reference') {
          const ref = references[field.source];
          return { field, options: ref?.options ?? [], emptyLabel: field.emptyLabel, manage: ref?.manage ?? null };
        }
        if (field.type === 'select') {
          return { field, options: field.options, emptyLabel: field.default ? null : 'Sin especificar', manage: null };
        }
        if (field.type === 'multiselect') {
          return { field, options: field.options, emptyLabel: null, manage: null };
        }
        return { field, options: [], emptyLabel: null, manage: null };
      });
  });

  protected text(field: ModuleField): string {
    const value = this.data()[field.key];
    return value === null || value === undefined ? '' : String(value);
  }

  protected has(field: ModuleField, value: string): boolean {
    const list = this.data()[field.key];
    return Array.isArray(list) && list.includes(value);
  }

  protected toggle(field: ModuleField, value: string, checked: boolean): void {
    const list = (this.data()[field.key] as string[] | null) ?? [];
    this.set(field, checked ? [...list, value] : list.filter((v) => v !== value));
  }

  protected set(field: ModuleField, value: ModuleFieldValue): void {
    this.dataChange.emit({ ...this.data(), [field.key]: value });
  }
}

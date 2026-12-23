import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { DesignFile } from '@o-stores/contracts';
import { DESIGN_MAX_BYTES } from '@o-stores/contracts/designs';
import { DesignUploader, type DesignUpload } from '@o-stores/storefront-core';
import { SpIcon } from './icon';

export interface PrintArea {
  value: string | null;
  label: string;
}

interface Slot {
  area: string | null;
  label: string;
  state: 'empty' | 'uploading' | 'done' | 'error';
  name: string;
  preview: string | null;
  isImage: boolean;
  progress: number;
  path: string | null;
  error: string | null;
  file: File | null;
}

const MB = DESIGN_MAX_BYTES / 1024 / 1024;

/**
 * Un recuadro por zona de estampado (frente, espalda…) donde el cliente deja su
 * diseño: arrastrar, pegar o elegir; vista previa al instante, progreso,
 * cancelar y reintentar. Cada zona va por su cuenta: si una falla, las demás siguen.
 */
@Component({
  selector: 'sp-design-slots',
  imports: [SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="slots">
      @for (slot of slots(); track slot.label; let i = $index) {
        <div
          class="slot"
          [attr.data-state]="slot.state"
          [class.over]="over() === i"
          tabindex="0"
          role="group"
          [attr.aria-label]="'Diseño para ' + slot.label + '. Puedes pegar una imagen aquí.'"
          (dragover)="$event.preventDefault(); over.set(i)"
          (dragleave)="over.set(null)"
          (drop)="onDrop($event, i)"
          (paste)="onPaste($event, i)"
        >
          <span class="zone">{{ slot.label }}</span>
          @if (slot.preview && slot.isImage) {
            <img class="preview" [src]="slot.preview" [alt]="'Tu diseño para ' + slot.label" />
          } @else if (slot.state !== 'empty') {
            <span class="file"><sp-icon name="parcel" /> {{ slot.name }}</span>
          }

          @switch (slot.state) {
            @case ('empty') {
              <p class="hint">
                <span class="pointer">Arrastra, pega o elige tu archivo.</span>
                <span class="touch">Toma una foto o elígela de tu galería.</span>
              </p>
              <label class="sp-button pick">
                Elegir archivo
                <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" (change)="onPick($event, i)" />
              </label>
            }
            @case ('uploading') {
              <div class="bar" role="progressbar" [attr.aria-valuenow]="round(slot.progress * 100)" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'Subiendo ' + slot.name">
                <span [style.transform]="'scaleX(' + slot.progress + ')'"></span>
              </div>
              <button type="button" class="sp-link-button" (click)="cancel(i)">Cancelar</button>
            }
            @case ('done') {
              <p class="ok"><sp-icon name="check" /> Listo</p>
              <div class="actions">
                <label class="sp-link-button">
                  Cambiar
                  <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" (change)="onPick($event, i)" />
                </label>
                <button type="button" class="sp-link-button" (click)="clear(i)">Quitar</button>
              </div>
            }
            @case ('error') {
              <p class="error" role="alert">{{ slot.error }}</p>
              <div class="actions">
                @if (slot.file) {
                  <button type="button" class="sp-link-button" (click)="retry(i)">Reintentar</button>
                }
                <label class="sp-link-button">
                  Elegir otro
                  <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" (change)="onPick($event, i)" />
                </label>
              </div>
            }
          }
        </div>
      }
    </div>
    <p class="note">PNG, JPG o WEBP de buena resolución, o PDF; hasta {{ mb }} MB por archivo. Antes de estampar te mandamos una prueba por WhatsApp.</p>
  `,
  styles: `
    .slots {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: var(--sp-space-3);
    }
    // El área de impresión de la prenda: un recuadro punteado.
    .slot {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--sp-space-2);
      min-height: 190px;
      padding: var(--sp-space-5) var(--sp-space-3) var(--sp-space-3);
      border: 1.5px dashed var(--sp-seam);
      border-radius: var(--sp-radius);
      background: var(--sp-ink);
      text-align: center;
      transition: border-color 150ms ease, background-color 150ms ease;
    }
    .slot.over,
    .slot:focus-visible {
      border-color: var(--sf-store-color);
      background: color-mix(in srgb, var(--sf-store-color) 10%, var(--sp-ink));
    }
    .slot[data-state='done'] {
      border-style: solid;
      border-color: var(--sf-store-color);
    }
    .slot[data-state='error'] {
      border-color: var(--sp-danger);
    }
    .zone {
      position: absolute;
      top: var(--sp-space-2);
      left: var(--sp-space-3);
      color: var(--sp-heather);
      font-size: var(--sp-text-sm);
      font-weight: 600;
    }
    .preview {
      max-width: 100%;
      max-height: 110px;
      object-fit: contain;
      // Aparece como recién estampada.
      animation: press 220ms ease-out;
    }
    @keyframes press {
      from {
        opacity: 0;
        transform: scale(1.08);
      }
    }
    .file {
      display: inline-flex;
      align-items: center;
      gap: var(--sp-space-1);
      max-width: 100%;
      overflow: hidden;
      font-size: var(--sp-text-sm);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hint {
      color: var(--sp-heather);
      font-size: var(--sp-text-sm);
    }
    // Arrastrar y pegar solo tienen sentido con ratón.
    .touch {
      display: none;
    }
    @media (hover: none) {
      .pointer {
        display: none;
      }
      .touch {
        display: inline;
      }
    }
    .pick {
      position: relative;
      min-height: 40px;
      padding: 0 var(--sp-space-4);
    }
    input[type='file'] {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
    }
    label:has(input:focus-visible) {
      outline: 2px solid var(--sp-focus);
      outline-offset: 2px;
    }
    .bar {
      width: 100%;
      height: 6px;
      overflow: hidden;
      border-radius: 3px;
      background: var(--sp-seam);
    }
    .bar span {
      display: block;
      height: 100%;
      background: var(--sf-store-color);
      transform-origin: left;
      transition: transform 150ms linear;
    }
    .ok {
      display: inline-flex;
      align-items: center;
      gap: var(--sp-space-1);
      color: var(--sp-ok);
      font-size: var(--sp-text-sm);
    }
    .error {
      color: var(--sp-danger);
      font-size: var(--sp-text-sm);
    }
    .actions {
      display: flex;
      gap: var(--sp-space-4);
      font-size: var(--sp-text-sm);
    }
    .actions label {
      position: relative;
      cursor: pointer;
    }
    .note {
      margin-top: var(--sp-space-2);
      color: var(--sp-heather);
      font-size: var(--sp-text-sm);
    }
  `,
})
export class SpDesignSlots {
  private readonly uploader = inject(DesignUploader);
  readonly areas = input.required<PrintArea[]>();
  /** Diseños ya subidos, para el carrito. */
  readonly designsChange = output<DesignFile[]>();
  /** Hay alguna subida en curso (no se puede añadir al carrito todavía). */
  readonly busyChange = output<boolean>();

  protected readonly mb = MB;
  protected readonly round = Math.round;
  protected readonly over = signal<number | null>(null);
  protected readonly slots = signal<Slot[]>([]);
  private readonly uploads = new Map<number, DesignUpload>();

  private readonly designs = computed(() =>
    this.slots().flatMap((s) => (s.state === 'done' && s.path ? [{ area: s.area, path: s.path, name: s.name }] : [])),
  );

  constructor() {
    effect(() => {
      this.slots.set(this.areas().map((a) => empty(a)));
    });
    effect(() => this.designsChange.emit(this.designs()));
    effect(() => this.busyChange.emit(this.slots().some((s) => s.state === 'uploading')));
    inject(DestroyRef).onDestroy(() => {
      this.uploads.forEach((u) => u.abort());
      this.slots().forEach((s) => s.preview && URL.revokeObjectURL(s.preview));
    });
  }

  protected onPick(event: Event, index: number): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.start(index, file);
  }

  protected onDrop(event: DragEvent, index: number): void {
    event.preventDefault();
    this.over.set(null);
    const file = event.dataTransfer?.files?.[0];
    if (file) this.start(index, file);
  }

  protected onPaste(event: ClipboardEvent, index: number): void {
    const file = event.clipboardData?.files?.[0];
    if (file) {
      event.preventDefault();
      this.start(index, file);
    }
  }

  protected cancel(index: number): void {
    this.uploads.get(index)?.abort();
  }

  protected retry(index: number): void {
    const file = this.slots()[index].file;
    if (file) this.start(index, file);
  }

  protected clear(index: number): void {
    this.uploads.get(index)?.abort();
    this.patch(index, (s) => {
      if (s.preview) URL.revokeObjectURL(s.preview);
      return empty({ value: s.area, label: s.label });
    });
  }

  private start(index: number, file: File): void {
    this.uploads.get(index)?.abort();
    const problem = this.uploader.check(file);
    const isImage = file.type.startsWith('image/');
    // Vista previa al instante, antes de que termine la subida.
    this.patch(index, (s) => {
      if (s.preview) URL.revokeObjectURL(s.preview);
      return {
        ...s,
        state: problem ? 'error' : 'uploading',
        name: file.name,
        preview: isImage && !problem ? URL.createObjectURL(file) : null,
        isImage,
        progress: 0,
        path: null,
        error: problem,
        file: problem ? null : file,
      };
    });
    if (problem) return;
    const upload = this.uploader.upload(file, (progress) => this.patch(index, (s) => ({ ...s, progress })));
    this.uploads.set(index, upload);
    upload.done.then(
      (path) => this.patch(index, (s) => ({ ...s, state: 'done', path, progress: 1 })),
      (error: unknown) => {
        const cancelled = error instanceof DOMException && error.name === 'AbortError';
        this.patch(index, (s) => {
          if (!cancelled) return { ...s, state: 'error', error: 'No se pudo subir. Revisa tu conexión y reintenta.' };
          if (s.preview) URL.revokeObjectURL(s.preview);
          return empty({ value: s.area, label: s.label });
        });
      },
    );
  }

  private patch(index: number, change: (slot: Slot) => Slot): void {
    this.slots.update((list) => list.map((s, i) => (i === index ? change(s) : s)));
  }
}

function empty(area: PrintArea): Slot {
  return {
    area: area.value,
    label: area.label,
    state: 'empty',
    name: '',
    preview: null,
    isImage: false,
    progress: 0,
    path: null,
    error: null,
    file: null,
  };
}

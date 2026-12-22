import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  type WritableSignal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import {
  DRAWN_GARMENTS,
  GARMENT_FABRICS,
  DRAWN_GARMENT_LABELS,
  EMBLEM_APPROACHES,
  EMBLEM_APPROACH_LABELS,
  detailViewBox,
  emblemBox,
  emblemDocument,
  garmentSvg,
  type DrawnGarment,
  type EmblemApproach,
  type EmblemRequest,
  type SavedEmblemDto,
  type GarmentOptions,
  type SizeGuideDto,
} from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { StoresService } from '../../core/stores.service';
import { uploadWithProgress } from '../../core/upload';
import { OS_UI } from '../../ui/ui';
import { ProductsApi } from '../products/products-api';
import { SizeGuidesApi } from '../size-guides/size-guides-api';
import { chromaResidue, detectBackground, hasTransparency, inkLuminance, isChromaBackground, removeBackground, rgbHex, type Background, type Pixels } from './background-removal';
import {
  EMBLEM_IMAGE_MAX_BYTES,
  EMBLEM_IMAGE_MIN_SIDE,
  EMBLEM_IMAGE_TYPES,
  EmblemsApi,
  containBox,
  loadEmblemImage,
  pixelsToEmblem,
  readPixels,
  parsePastedSvgs,
  svgToJpeg,
  svgUrl,
  titleFromFile,
  type EmblemCleanup,
  type EmblemImage,
  type EmblemItem,
  type EmblemRound,
} from './emblems-api';

/** Generador con Claude y emblemas en SVG: ocultos por ahora (Oscar, 2026-12-10); se sube PNG con croma. */
const AI_GENERATOR = false;
const SVG_UPLOADS = false;

/** Restos del croma visibles tras quitar el fondo, con su máscara para revisarlos de cerca. */
async function residueOf(original: Pixels, result: Pixels, background: Background): Promise<EmblemCleanup['residue']> {
  const { count, mask } = chromaResidue(original, result, background);
  if (!count) return null;
  return { count, maskUrl: (await pixelsToEmblem(mask, 'restos.png')).url };
}

/** Telas habituales (compartidas con la tienda, que pinta su muestra de color). */
const FABRICS = GARMENT_FABRICS;

/**
 * Analiza una imagen subida: si no tiene transparencia y su fondo es liso (o los
 * cuadritos de «transparencia»), se lo quita. Avisa también si el emblema es casi
 * negro, porque en telas oscuras no se vería.
 */
async function prepareImage(name: string, original: EmblemImage): Promise<{ item: EmblemItem; note: string | null }> {
  const title = titleFromFile(name);
  const pixels = await readPixels(original);
  const notes: string[] = [];
  let item: EmblemItem = { title, concept: '', svg: '', image: original };
  let visible = pixels;
  if (!hasTransparency(pixels)) {
    const background = detectBackground(pixels);
    if (background) {
      // Con un fondo croma (verde #00FF00) los huecos de ese color también son fondo.
      const holes = isChromaBackground(background);
      visible = removeBackground(pixels, background, { holes });
      const image = await pixelsToEmblem(visible, name);
      const residue = await residueOf(pixels, visible, background);
      item = { ...item, image, cleanup: { original, background, holes, applied: true, residue } };
      if (residue) notes.push(`${name}: quedan ${residue.count} puntos con algo del verde del fondo; revísalo de cerca`);
      const what = background.colors.length > 1 ? 'los cuadritos del fondo' : `el fondo ${rgbHex(background.colors[0])}`;
      notes.push(
        holes
          ? `${name}: le quitamos ${what}, también entre las formas. Revísalo sobre la tela`
          : `${name}: le quitamos ${what}. Revísalo sobre la tela; si quedan restos entre las formas, marca «Quitar también los huecos»`,
      );
    } else {
      notes.push(`${name}: no tiene fondo transparente y su fondo no es de un color liso, así que se verá su recuadro sobre la tela. Pide a la IA un fondo transparente o de un solo color`);
    }
  }
  if (inkLuminance(visible) < 50) {
    notes.push(`${name}: es casi negro; en telas oscuras apenas se verá. Mejor una versión en tinta clara`);
  }
  return { item, note: notes.length ? notes.join('. ') : null };
}

/** Tallas que se ofrecen al crear el producto; las marcadas por defecto, las habituales. */
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const;
const DEFAULT_SIZES = ['S', 'M', 'L', 'XL'];

interface Picked {
  /** -1 si viene de «Tus emblemas». */
  roundId: number;
  index: number;
  proposal: EmblemItem;
  /** Emblema guardado del que sale (su PNG ya está subido). */
  saved?: SavedEmblemDto;
}

/**
 * Generador de emblemas (módulo apparel): Claude propone emblemas sutiles a partir
 * de referencias; se ven sobre la prenda, se ajustan y el elegido se convierte en
 * un producto en borrador con sus fotos.
 */
@Component({
  selector: 'os-emblems-page',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './emblems-page.html',
  styleUrl: './emblems-page.scss',
  host: { '(document:keydown.escape)': 'reviewing.set(null)' },
})
export class EmblemsPage {
  private readonly api = inject(EmblemsApi);
  private readonly products = inject(ProductsApi);
  private readonly sizeGuidesApi = inject(SizeGuidesApi);
  private readonly stores = inject(StoresService);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  /** Emblemas guardados de la tienda (null mientras carga). */
  protected readonly library = signal<SavedEmblemDto[] | null>(null);
  /** Subidos que ya se guardaron: clave de tarjeta → id guardado. */
  protected readonly savedKeys = signal<Record<string, string>>({});
  protected readonly saving = signal<string | null>(null);

  protected readonly store = computed(() => this.stores.active());
  protected readonly approaches = EMBLEM_APPROACHES;
  protected readonly approachLabels = EMBLEM_APPROACH_LABELS;
  protected readonly garments = DRAWN_GARMENTS;
  protected readonly garmentLabels = DRAWN_GARMENT_LABELS;
  protected readonly fabrics = FABRICS;

  protected readonly aiGenerator = AI_GENERATOR;
  protected readonly svgUploads = SVG_UPLOADS;

  /** «Revisar de cerca»: qué emblema (clave de tarjeta), sobre qué fondo y si se marcan los restos. */
  protected readonly reviewing = signal<{ title: string; url: string; residue: EmblemCleanup['residue'] } | null>(null);
  protected readonly reviewBackground = signal<'fabric' | 'white' | 'black' | 'checker'>('fabric');
  protected readonly showResidue = signal(true);

  protected review(item: EmblemItem): void {
    if (!item.image) return;
    this.reviewing.set({ title: item.title, url: item.image.url, residue: item.cleanup?.applied ? (item.cleanup.residue ?? null) : null });
  }

  /** null mientras se pregunta a la API si hay clave de Claude. */
  protected readonly generator = signal<boolean | null>(null);

  // ---- Pegar SVG ----
  protected readonly pasted = signal('');
  protected readonly pasteError = signal<string | null>(null);
  protected readonly pasteNote = signal<string | null>(null);

  // ---- Pedido ----
  protected readonly references = signal(['', '', '']);
  protected readonly brief = signal('');
  protected readonly approach = signal<EmblemApproach>('any');
  protected readonly working = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  // ---- Prenda de la vista previa ----
  protected readonly kind = signal<DrawnGarment>('hoodie');
  protected readonly oversize = signal(false);
  protected readonly pocket = signal(true);
  protected readonly fabric = signal<string>(FABRICS[0].fabric);
  protected readonly ink = signal<string>(FABRICS[0].ink);

  // ---- Ajustes y producto ----
  protected readonly adjusting = signal<string | null>(null);
  protected readonly feedback = signal('');
  protected readonly picked = signal<Picked | null>(null);
  protected readonly productName = signal('');
  protected readonly productPrice = signal('');
  protected readonly productDescription = signal('');
  protected readonly sizes = SIZES;
  /** Colores de tela (por nombre) y tallas del producto: una variante por combinación. */
  protected readonly productColors = signal<string[]>([]);
  protected readonly productSizes = signal<string[]>(DEFAULT_SIZES);
  protected readonly sizeGuides = signal<SizeGuideDto[]>([]);
  protected readonly productGuideId = signal<string | null>(null);
  protected readonly creating = signal<string | null>(null);
  /** Tarjeta cuyo fondo se está quitando o devolviendo. */
  protected readonly cleaning = signal<string | null>(null);
  protected readonly createError = signal<string | null>(null);

  constructor() {
    effect(() => {
      const store = this.store();
      if (!store) return;
      this.library.set(null);
      this.api.library(store.id).then(
        (list) => this.library.set(list),
        () => this.library.set([]),
      );
      this.generator.set(null);
      this.api.status(store.id).then(
        (on) => this.generator.set(on),
        () => this.generator.set(false),
      );
    });
  }

  protected readonly rounds = computed(() => {
    const store = this.store();
    return store ? this.api.history(store.id)() : [];
  });

  private readonly options = computed(() => ({
    kind: this.kind(),
    oversize: this.oversize(),
    pocket: this.pocket() && this.kind() !== 'tshirt',
    fabric: this.fabric(),
    ink: this.ink(),
  }));

  /** El emblema solo, grande, sobre el color de la tela: lo que más se mira. */
  protected readonly emblemPreviews = computed(() => {
    const { fabric, ink } = this.options();
    return this.previewMap((svg) => svgUrl(emblemDocument(svg, ink, fabric, 400)));
  });

  /** Miniatura de la prenda con el emblema, para ver su tamaño y lugar. */
  protected readonly garmentPreviews = computed(() => {
    const o = this.options();
    return this.previewMap((svg) => svgUrl(garmentSvg({ ...o, emblem: svg }, '0 0 800 1000', { width: 240, height: 300 })));
  });

  private previewMap(render: (svg: string) => string): Map<string, string> {
    const map = new Map<string, string>();
    // Los emblemas en imagen no pasan por aquí: se superponen con HTML (ver `overlay`).
    for (const r of this.rounds()) r.proposals.forEach((p, i) => map.set(this.key(r.id, i), render(p.svg)));
    return map;
  }

  /** La prenda sin emblema, para superponerle encima un emblema en imagen. */
  protected readonly bareGarment = computed(() =>
    svgUrl(garmentSvg({ ...this.options(), emblem: '' }, '0 0 800 1000', { width: 240, height: 300 })),
  );

  /** Posición (en % de la ilustración) de un emblema en imagen sobre la prenda. */
  protected overlay(image: { width: number; height: number }): Record<string, string> {
    const r = containBox(emblemBox(this.options()), image.width, image.height);
    return { left: `${r.x / 8}%`, top: `${r.y / 10}%`, width: `${r.w / 8}%`, height: `${r.h / 10}%` };
  }

  protected readonly canGenerate = computed(
    () =>
      !this.working() && this.references().some((r) => r.trim().length >= 2),
  );

  protected key(roundId: number, index: number): string {
    return `${roundId}-${index}`;
  }

  protected setReference(i: number, value: string): void {
    this.references.update((list) => list.map((r, j) => (j === i ? value : r)));
  }

  protected pickFabric(f: (typeof FABRICS)[number]): void {
    this.fabric.set(f.fabric);
    this.ink.set(f.ink);
  }

  protected generate(): Promise<void> {
    const references = this.references()
      .map((r) => r.trim())
      .filter((r) => r.length >= 2);
    return this.run(
      {
        references,
        brief: this.brief().trim() || null,
        approach: this.approach(),
        base: null,
      },
      'Dibujando 4 propuestas…',
      references.join(' + '),
    );
  }

  /** Añade los `<svg>` pegados como una tanda, con el mismo saneado que la API. */
  protected addPasted(): void {
    if (this.addSvgText(this.pasted(), 'No se encontró ningún dibujo. Pega el código completo, desde <svg hasta </svg>')) {
      this.pasted.set('');
    }
  }

  /**
   * Lee los archivos elegidos: los .svg se sanean como dibujos y las imágenes
   * (PNG, WebP, JPG) se añaden tal cual. Todos van en una misma tanda.
   */
  protected async addFiles(input: HTMLInputElement): Promise<void> {
    const store = this.store();
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!store || !files.length) return;
    const notes: string[] = [];
    const svgFiles = SVG_UPLOADS ? files.filter((f) => f.type === 'image/svg+xml' || f.name.toLowerCase().endsWith('.svg')) : [];
    const imageFiles = files.filter((f) => EMBLEM_IMAGE_TYPES.includes(f.type));
    const other = files.filter((f) => !svgFiles.includes(f) && !imageFiles.includes(f));
    if (other.length) notes.push(`${other.map((f) => f.name).join(', ')}: usa PNG, WebP o JPG`);

    const items: EmblemItem[] = [];
    for (const f of svgFiles) {
      if (f.size > 120_000) {
        notes.push(`${f.name}: pesa más de 120 KB. Un emblema SVG simple pesa mucho menos`);
        continue;
      }
      const { proposals, skipped } = parsePastedSvgs(await f.text());
      items.push(...proposals);
      if (skipped) notes.push(`${f.name}: no tenía formas válidas`);
    }
    for (const f of imageFiles) {
      if (f.size > EMBLEM_IMAGE_MAX_BYTES) {
        notes.push(`${f.name}: pesa ${(f.size / 1048576).toFixed(1)} MB y el límite es 5 MB`);
        continue;
      }
      try {
        const original = await loadEmblemImage(f);
        const { item, note } = await prepareImage(f.name, original);
        items.push(item);
        if (note) notes.push(note);
        const image = original;
        if (Math.max(image.width, image.height) < EMBLEM_IMAGE_MIN_SIDE) {
          notes.push(`${f.name}: mide ${image.width}×${image.height} px. Para imprimir a 9 cm conviene al menos ${EMBLEM_IMAGE_MIN_SIDE} px de lado`);
        }
      } catch (e) {
        notes.push(e instanceof Error ? e.message : `${f.name}: no se pudo abrir`);
      }
    }
    this.pasteError.set(items.length ? null : 'Ninguno de esos archivos se pudo añadir');
    if (items.length) this.api.addPasted(store.id, items);
    this.pasteNote.set(notes.length ? notes.join('. ') : null);
  }

  /** Quita o devuelve el fondo de un emblema en imagen, o cambia si se quitan sus huecos. */
  protected async setCleanup(round: EmblemRound, index: number, changes: { applied?: boolean; holes?: boolean }): Promise<void> {
    const store = this.store();
    const item = round.proposals[index];
    if (!store || !item.cleanup) return;
    const cleanup = { ...item.cleanup, ...changes };
    const key = this.key(round.id, index);
    this.cleaning.set(key);
    try {
      let image = cleanup.original;
      cleanup.residue = null;
      if (cleanup.applied) {
        const source = await readPixels(cleanup.original);
        const result = removeBackground(source, cleanup.background, { holes: cleanup.holes });
        image = await pixelsToEmblem(result, cleanup.original.file.name);
        cleanup.residue = await residueOf(source, result, cleanup.background);
      }
      if (item.image && item.image !== cleanup.original) URL.revokeObjectURL(item.image.url);
      const next: EmblemItem = { ...item, image, cleanup };
      this.api.replace(store.id, round.id, index, next);
      // Si ya estaba elegido para crear el producto, que use la versión nueva.
      const picked = this.picked();
      if (picked?.roundId === round.id && picked.index === index) this.picked.set({ ...picked, proposal: next });
    } catch {
      this.pasteNote.set(`${item.title}: no se pudo cambiar el fondo`);
    } finally {
      this.cleaning.set(null);
    }
  }

  private addSvgText(text: string, emptyMessage: string): boolean {
    const store = this.store();
    if (!store) return false;
    const { proposals, skipped } = parsePastedSvgs(text);
    this.pasteNote.set(null);
    if (!proposals.length) {
      this.pasteError.set(emptyMessage);
      return false;
    }
    this.pasteError.set(null);
    this.api.addPasted(store.id, proposals);
    if (skipped) {
      this.pasteNote.set(`${skipped} ${skipped === 1 ? 'dibujo no tenía' : 'dibujos no tenían'} formas válidas y se omitieron`);
    }
    return true;
  }

  protected startAdjust(roundId: number, index: number): void {
    this.adjusting.set(this.key(roundId, index));
    this.feedback.set('');
  }

  protected adjust(round: EmblemRound, p: EmblemItem): Promise<void> {
    const feedback = this.feedback().trim();
    if (feedback.length < 3) {
      this.error.set('Di qué quieres cambiar del emblema');
      return Promise.resolve();
    }
    this.adjusting.set(null);
    const request = round.request ?? {
      references: [p.title],
      brief: p.concept || null,
      approach: 'any' as const,
    };
    return this.run(
      { ...request, base: { title: p.title, svg: p.svg, feedback } },
      `Ajustando «${p.title}»…`,
      `Ajuste de «${p.title}»: ${feedback}`,
    );
  }

  protected forget(round: EmblemRound): void {
    const store = this.store();
    if (!store) return;
    this.api.forget(store.id, round.id);
    if (this.picked()?.roundId === round.id) this.picked.set(null);
  }

  /** Guarda un emblema subido en «Tus emblemas» (el PNG tal como se ve: limpio o el original). */
  protected async save(round: EmblemRound, index: number): Promise<void> {
    const store = this.store();
    const p = round.proposals[index];
    const k = this.key(round.id, index);
    if (!store || !p.image || this.saving()) return;
    this.saving.set(k);
    try {
      const saved = await this.storeEmblem(store.id, p.title, p.image);
      this.savedKeys.update((m) => ({ ...m, [k]: saved.id }));
      this.toast.ok(`«${saved.name}» guardado en tus emblemas`);
    } catch (e) {
      this.toast.error(apiMessage(e, 'No se pudo guardar el emblema. Inténtalo otra vez'));
    } finally {
      this.saving.set(null);
    }
  }

  private async storeEmblem(storeId: string, title: string, image: EmblemImage, path?: string): Promise<SavedEmblemDto> {
    const imagePath = path ?? (await this.upload(storeId, image.file));
    const saved = await this.api.saveToLibrary(storeId, {
      name: title.trim().slice(0, 80) || 'Emblema',
      imagePath,
      width: image.width,
      height: image.height,
    });
    this.library.update((list) => [saved, ...(list ?? [])]);
    return saved;
  }

  /** Crear producto con un emblema guardado: su PNG se trae como archivo local (el lienzo no acepta imágenes de otro origen). */
  protected async pickSaved(saved: SavedEmblemDto, index: number): Promise<void> {
    try {
      const blob = await fetch(saved.imageUrl).then((r) => (r.ok ? r.blob() : Promise.reject()));
      const file = new File([blob], saved.imagePath.split('/').slice(-1)[0] ?? 'emblema.png', { type: blob.type || 'image/png' });
      const proposal: EmblemItem = {
        title: saved.name,
        concept: '',
        svg: '',
        image: { file, url: URL.createObjectURL(blob), width: saved.width, height: saved.height },
      };
      this.startProduct({ roundId: -1, index, proposal, saved });
    } catch {
      this.toast.error('No se pudo abrir la imagen del emblema. Inténtalo otra vez');
    }
  }

  protected async archive(saved: SavedEmblemDto): Promise<void> {
    const store = this.store();
    if (!store) return;
    const ok = await this.confirm.ask({
      title: `¿Archivar «${saved.name}»?`,
      message: 'Deja de salir en tus emblemas. Los productos que ya creaste con él no cambian.',
      confirmLabel: 'Archivar emblema',
    });
    if (!ok) return;
    try {
      await this.api.archiveFromLibrary(store.id, saved.id);
      this.library.update((list) => (list ?? []).filter((e) => e.id !== saved.id));
      if (this.picked()?.saved?.id === saved.id) this.picked.set(null);
      this.toast.ok(`«${saved.name}» archivado`);
    } catch (e) {
      this.toast.error(apiMessage(e, 'No se pudo archivar. Inténtalo otra vez'));
    }
  }

  protected pick(round: EmblemRound, index: number): void {
    this.startProduct({ roundId: round.id, index, proposal: round.proposals[index] });
  }

  private startProduct(picked: Picked): void {
    const p = picked.proposal;
    this.picked.set(picked);
    this.productName.set(p.title);
    this.productDescription.set(p.concept);
    this.createError.set(null);
    // Por defecto, el color de la vista previa (si es uno de la lista).
    const current = FABRICS.find((f) => f.fabric === this.fabric());
    this.productColors.set([current?.name ?? FABRICS[0].name]);
    this.loadSizeGuides();
    // El formulario aparece arriba de las tandas: llevarlo a la vista (en móvil queda lejos).
    setTimeout(() => document.querySelector('.product')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  protected toggleIn(list: WritableSignal<string[]>, value: string, on: boolean): void {
    list.update((values) => (on ? [...values, value] : values.filter((v) => v !== value)));
  }

  private loadSizeGuides(): void {
    const store = this.store();
    if (!store || this.sizeGuides().length) return;
    this.sizeGuidesApi.list(store.id).then(
      (guides) => this.sizeGuides.set(guides),
      () => undefined, // Sin guías se puede crear igual; se elige luego en el producto.
    );
  }

  protected pickedPreview(): string | null {
    const p = this.picked();
    if (!p) return null;
    return p.proposal.image ? this.bareGarment() : (this.garmentPreviews().get(this.key(p.roundId, p.index)) ?? null);
  }

  /**
   * Crea el producto en borrador, con stock 0 (se carga con una compra en Inventario),
   * y una variante por color y talla.
   * Cada color lleva sus fotos (prenda entera y primer plano) ligadas a ese color,
   * para que la tienda muestre la del color elegido. El archivo original va al final.
   */
  protected async createProduct(): Promise<void> {
    const store = this.store();
    const picked = this.picked();
    if (!store || !picked) return;
    const price = Number(this.productPrice().replace(',', '.'));
    const colors = FABRICS.filter((f) => this.productColors().includes(f.name));
    const sizes = SIZES.filter((s) => this.productSizes().includes(s));
    if (!this.productName().trim()) return this.createError.set('Escribe el nombre del producto');
    if (!this.productPrice().trim() || !Number.isFinite(price) || price <= 0) {
      return this.createError.set('Escribe el precio en bolivianos. Ej.: 180');
    }
    if (!colors.length) return this.createError.set('Elige al menos un color de tela');
    if (!sizes.length) return this.createError.set('Elige al menos una talla');
    this.createError.set(null);
    try {
      const image = picked.proposal.image;
      // La prenda entera a 1,5×: la lupa de la tienda (2,6× sobre la foto en pantalla) necesita
      // píxeles reales para que el emblema se vea nítido. El primer plano ya lo muestra grande.
      const fullSize = { width: 1620, height: 2025 };
      const detailSize = { width: 1080, height: 1350 };
      const total = colors.length * 2 + (image ? 1 : 0);
      const images: string[] = [];
      const imageValues: Record<string, string> = {};
      for (const color of colors) {
        // Un emblema en imagen se pinta encima de la prenda dibujada sin emblema.
        const o: GarmentOptions = { ...this.options(), fabric: color.fabric, ink: color.ink, emblem: image ? '' : picked.proposal.svg };
        const box = emblemBox(o);
        for (const viewBox of ['0 0 800 1000', detailViewBox(o)]) {
          this.creating.set(`Subiendo foto ${images.length + 1} de ${total}…`);
          const size = viewBox === '0 0 800 1000' ? fullSize : detailSize;
          const svg = garmentSvg(o, viewBox, size);
          const blob = await svgToJpeg(svg, size.width, size.height, image ? { image, box, viewBox } : undefined);
          const path = await this.upload(store.id, new File([blob], `emblema-${images.length + 1}.jpg`, { type: 'image/jpeg' }));
          images.push(path);
          imageValues[path] = color.name;
        }
      }
      // El archivo del emblema, como última foto: sirve para imprimir. Si ya estaba guardado, se reusa.
      if (image) {
        this.creating.set(`Subiendo foto ${total} de ${total}…`);
        images.push(picked.saved?.imagePath ?? (await this.upload(store.id, image.file)));
      }
      this.creating.set('Creando el producto…');
      const o = this.options();
      const product = await this.products.create(store.id, {
        name: this.productName().trim(),
        description: this.productDescription().trim() || null,
        price,
        compareAtPrice: null,
        priceCurrency: 'BOB',
        // Stock 0: se carga al registrar la compra del lote (decisión de Oscar 2026-12-10).
        stock: 0,
        madeToOrder: false,
        status: 'draft',
        categoryId: null,
        images,
        imageValues,
        optionNames: ['Color', 'Talla'],
        variants: colors.flatMap((c) => sizes.map((s) => ({ optionValues: [c.name, s], price: null, stock: 0 }))),
        modules: {
          apparel: {
            garment: o.kind,
            fit: o.oversize ? 'oversize' : 'unisex',
            // El bolsillo cuenta para el precio de la prenda lisa (Compras por lote).
            pocket: o.kind !== 'tshirt' && o.pocket,
            sizeGuideId: this.productGuideId(),
          },
        },
      });
      // Un emblema subido que aún no estaba guardado queda también en «Tus emblemas».
      const k = this.key(picked.roundId, picked.index);
      if (image && !picked.saved && picked.roundId >= 0 && !this.savedKeys()[k]) {
        await this.storeEmblem(store.id, picked.proposal.title, image, images[images.length - 1]).then(
          (saved) => this.savedKeys.update((m) => ({ ...m, [k]: saved.id })),
          () => undefined, // El producto ya está creado; guardarlo es un extra.
        );
      }
      this.toast.ok(`Producto «${product.name}» creado en borrador`, { label: 'Ver producto', commands: ['/tienda', store.id, 'productos', product.id] });
      await this.router.navigate(['/tienda', store.id, 'productos', product.id]);
    } catch (e) {
      this.createError.set(apiMessage(e, 'No se pudo crear el producto. Inténtalo otra vez'));
    } finally {
      this.creating.set(null);
    }
  }

  private async upload(storeId: string, file: File): Promise<string> {
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const target = await this.products.requestImageUpload(storeId, ext);
    await uploadWithProgress(target.signedUrl, file, () => undefined).done;
    return target.path;
  }

  private async run(
    request: EmblemRequest,
    label: string,
    roundLabel: string,
  ): Promise<void> {
    const store = this.store();
    if (!store) return;
    this.working.set(label);
    this.error.set(null);
    try {
      await this.api.generate(store.id, request, roundLabel);
    } catch (e) {
      this.error.set(
        apiMessage(
          e,
          'No se pudieron generar los emblemas. Inténtalo otra vez',
        ),
      );
    } finally {
      this.working.set(null);
    }
  }
}

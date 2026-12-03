import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import {
  DRAWN_GARMENTS,
  DRAWN_GARMENT_LABELS,
  EMBLEM_APPROACHES,
  EMBLEM_APPROACH_LABELS,
  detailViewBox,
  emblemDocument,
  garmentSvg,
  type DrawnGarment,
  type EmblemApproach,
  type EmblemProposalDto,
  type EmblemRequest,
  type GarmentOptions,
} from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { StoresService } from '../../core/stores.service';
import { uploadWithProgress } from '../../core/upload';
import { OS_UI } from '../../ui/ui';
import { ProductsApi } from '../products/products-api';
import {
  EmblemsApi,
  parsePastedSvgs,
  svgToJpeg,
  svgUrl,
  type EmblemRound,
} from './emblems-api';

/** Telas habituales con la tinta que mejor contrasta. */
const FABRICS = [
  { name: 'Negro', fabric: '#1c1c1f', ink: '#f4f1ea' },
  { name: 'Hueso', fabric: '#efece6', ink: '#1d1d20' },
  { name: 'Gris jaspeado', fabric: '#9fa1a8', ink: '#1d1d20' },
  { name: 'Azul noche', fabric: '#1f2944', ink: '#f4f1ea' },
  { name: 'Crema', fabric: '#e6dccb', ink: '#1d1d20' },
  { name: 'Oliva', fabric: '#4a4f3a', ink: '#efe9df' },
] as const;

interface Picked {
  roundId: number;
  index: number;
  proposal: EmblemProposalDto;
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
})
export class EmblemsPage {
  private readonly api = inject(EmblemsApi);
  private readonly products = inject(ProductsApi);
  private readonly stores = inject(StoresService);
  private readonly router = inject(Router);

  protected readonly store = computed(() => this.stores.active());
  protected readonly approaches = EMBLEM_APPROACHES;
  protected readonly approachLabels = EMBLEM_APPROACH_LABELS;
  protected readonly garments = DRAWN_GARMENTS;
  protected readonly garmentLabels = DRAWN_GARMENT_LABELS;
  protected readonly fabrics = FABRICS;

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
  protected readonly creating = signal<string | null>(null);
  protected readonly createError = signal<string | null>(null);

  constructor() {
    effect(() => {
      const store = this.store();
      if (!store) return;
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
    for (const r of this.rounds()) r.proposals.forEach((p, i) => map.set(this.key(r.id, i), render(p.svg)));
    return map;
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

  /** Lee los .svg elegidos (uno o varios) y los añade como una tanda. */
  protected async addFiles(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    const tooBig = files.filter((f) => f.size > 120_000);
    const texts = await Promise.all(files.filter((f) => f.size <= 120_000).map((f) => f.text()));
    this.addSvgText(texts.join('\n'), 'Esos archivos no tienen un dibujo SVG válido');
    if (tooBig.length) {
      this.pasteNote.set(`${tooBig.map((f) => f.name).join(', ')}: pesa más de 120 KB. Un emblema simple pesa mucho menos`);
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

  protected adjust(round: EmblemRound, p: EmblemProposalDto): Promise<void> {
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

  protected pick(round: EmblemRound, index: number): void {
    const p = round.proposals[index];
    this.picked.set({ roundId: round.id, index, proposal: p });
    this.productName.set(p.title);
    this.productDescription.set(p.concept);
    this.createError.set(null);
    // El formulario aparece arriba de las tandas: llevarlo a la vista (en móvil queda lejos).
    setTimeout(() => document.querySelector('.product')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  protected pickedPreview(): string | null {
    const p = this.picked();
    return p ? (this.garmentPreviews().get(this.key(p.roundId, p.index)) ?? null) : null;
  }

  /** Crea el producto en borrador con la foto de la prenda y el primer plano del emblema. */
  protected async createProduct(): Promise<void> {
    const store = this.store();
    const picked = this.picked();
    if (!store || !picked) return;
    const price = Number(this.productPrice().replace(',', '.'));
    if (!this.productName().trim())
      return this.createError.set('Escribe el nombre del producto');
    if (!this.productPrice().trim() || !Number.isFinite(price) || price <= 0) {
      return this.createError.set('Escribe el precio en bolivianos. Ej.: 180');
    }
    this.createError.set(null);
    try {
      const o: GarmentOptions = {
        ...this.options(),
        emblem: picked.proposal.svg,
      };
      const size = { width: 1080, height: 1350 };
      const shots = [
        garmentSvg(o, '0 0 800 1000', size),
        garmentSvg(o, detailViewBox(o), size),
      ];
      const images: string[] = [];
      for (const [i, svg] of shots.entries()) {
        this.creating.set(`Subiendo foto ${i + 1} de ${shots.length}…`);
        const blob = await svgToJpeg(svg, size.width, size.height);
        const target = await this.products.requestImageUpload(store.id, 'jpg');
        const file = new File([blob], `emblema-${i + 1}.jpg`, {
          type: 'image/jpeg',
        });
        await uploadWithProgress(target.signedUrl, file, () => undefined).done;
        images.push(target.path);
      }
      this.creating.set('Creando el producto…');
      const product = await this.products.create(store.id, {
        name: this.productName().trim(),
        description: this.productDescription().trim() || null,
        price,
        priceCurrency: 'BOB',
        stock: 0,
        // Se estampa al comprar: no lleva stock.
        madeToOrder: true,
        status: 'draft',
        categoryId: null,
        images,
        optionNames: [],
        variants: [],
        modules: {
          apparel: { garment: o.kind, fit: o.oversize ? 'oversize' : 'unisex' },
        },
      });
      await this.router.navigate([
        '/tienda',
        store.id,
        'productos',
        product.id,
      ]);
    } catch (e) {
      this.createError.set(
        apiMessage(e, 'No se pudo crear el producto. Inténtalo otra vez'),
      );
    } finally {
      this.creating.set(null);
    }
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

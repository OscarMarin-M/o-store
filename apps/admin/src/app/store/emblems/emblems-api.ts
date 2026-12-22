import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import {
  sanitizeEmblemSvg,
  type EmblemProposalDto,
  type EmblemProposalsDto,
  type EmblemRequest,
  type SavedEmblemDto,
  type SavedEmblemInput,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import type { Background, Pixels } from './background-removal';

/** Emblema subido como imagen (PNG, WebP o JPG). */
export interface EmblemImage {
  file: File;
  /** URL local (blob:) para mostrarlo; vive mientras el admin esté abierto. */
  url: string;
  width: number;
  height: number;
}

/** Fondo pintado que se quitó a una imagen subida (ver background-removal.ts). */
export interface EmblemCleanup {
  /** La imagen tal como se subió. */
  original: EmblemImage;
  background: Background;
  /** Si también se quitaron los huecos interiores del color del fondo. */
  holes: boolean;
  /** false = se usa el original. */
  applied: boolean;
  /** Restos del croma que siguen visibles (para «Revisar de cerca»); null si no hay. */
  residue?: { count: number; maskUrl: string } | null;
}

/** Una propuesta: dibujo SVG (generado o pegado) o imagen subida (`svg` vacío). */
export interface EmblemItem extends EmblemProposalDto {
  image?: EmblemImage;
  cleanup?: EmblemCleanup;
}

/** Una tanda de propuestas y lo que se pidió para obtenerla (null si se añadió a mano). */
export interface EmblemRound {
  id: number;
  label: string;
  request: EmblemRequest | null;
  proposals: EmblemItem[];
}

export const EMBLEM_IMAGE_TYPES = ['image/png', 'image/webp', 'image/jpeg'];
export const EMBLEM_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Lado mínimo para imprimir a unos 9 cm a 300 ppp. */
export const EMBLEM_IMAGE_MIN_SIDE = 1100;

/**
 * Generador de emblemas. Las tandas se guardan en memoria por tienda para no
 * perderlas al ir a otra sección y volver (cada tanda cuesta tiempo y dinero).
 */
@Injectable({ providedIn: 'root' })
export class EmblemsApi {
  private readonly http = inject(HttpClient);
  private readonly rounds = new Map<
    string,
    ReturnType<typeof signal<EmblemRound[]>>
  >();
  private next = 0;

  history(storeId: string) {
    let s = this.rounds.get(storeId);
    if (!s) {
      s = signal<EmblemRound[]>([]);
      this.rounds.set(storeId, s);
    }
    return s.asReadonly();
  }

  /** Si la API tiene clave de Claude para generar. */
  async status(storeId: string): Promise<boolean> {
    const res = await firstValueFrom(
      this.http.get<{ generator: boolean }>(
        `/api/stores/${storeId}/apparel/emblems/status`,
      ),
    );
    return res.generator;
  }

  async generate(
    storeId: string,
    request: EmblemRequest,
    label: string,
  ): Promise<EmblemRound> {
    const res = await firstValueFrom(
      this.http.post<EmblemProposalsDto>(
        `/api/stores/${storeId}/apparel/emblems/generate`,
        request,
      ),
    );
    return this.add(storeId, {
      id: 0,
      label,
      request,
      proposals: res.proposals,
    });
  }

  /** Añade emblemas pegados a mano (ya saneados) como una tanda más. */
  addPasted(storeId: string, proposals: EmblemItem[]): EmblemRound {
    const label = `Añadidos: ${proposals.map((p) => p.title).join(', ')}`.slice(0, 140);
    return this.add(storeId, { id: 0, label, request: null, proposals });
  }

  private add(storeId: string, round: EmblemRound): EmblemRound {
    const saved = { ...round, id: ++this.next };
    this.history(storeId);
    this.rounds.get(storeId)?.update((list) => [saved, ...list]);
    return saved;
  }

  /** Sustituye una propuesta (p. ej. al quitar o devolver el fondo de su imagen). */
  replace(storeId: string, roundId: number, index: number, item: EmblemItem): void {
    this.rounds.get(storeId)?.update((list) =>
      list.map((r) => (r.id === roundId ? { ...r, proposals: r.proposals.map((p, i) => (i === index ? item : p)) } : r)),
    );
  }

  forget(storeId: string, roundId: number): void {
    const round = this.rounds.get(storeId)?.().find((r) => r.id === roundId);
    for (const p of round?.proposals ?? []) {
      if (p.image) URL.revokeObjectURL(p.image.url);
      if (p.cleanup && p.cleanup.original !== p.image) URL.revokeObjectURL(p.cleanup.original.url);
    }
    this.rounds
      .get(storeId)
      ?.update((list) => list.filter((r) => r.id !== roundId));
  }

  // ---- Biblioteca: emblemas guardados (sin producto) ----

  library(storeId: string): Promise<SavedEmblemDto[]> {
    return firstValueFrom(this.http.get<SavedEmblemDto[]>(`/api/stores/${storeId}/apparel/emblem-library`));
  }

  saveToLibrary(storeId: string, input: SavedEmblemInput): Promise<SavedEmblemDto> {
    return firstValueFrom(this.http.post<SavedEmblemDto>(`/api/stores/${storeId}/apparel/emblem-library`, input));
  }

  archiveFromLibrary(storeId: string, id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/stores/${storeId}/apparel/emblem-library/${id}`));
  }
}

/**
 * Lee uno o varios `<svg>` pegados (del chat de Claude, Inkscape, Figma…). El nombre
 * sale de su `<title>` y la idea de su `<desc>`. Si su caja no es de 100×100, se
 * escala para que quepa centrado. Todo pasa por el mismo saneado que usa la API.
 */
export function parsePastedSvgs(text: string): {
  proposals: EmblemProposalDto[];
  skipped: number;
} {
  const blocks =
    text.match(/<svg[\s\S]*?<\/svg>/gi) ?? (text.trim() ? [text] : []);
  const proposals: EmblemProposalDto[] = [];
  let skipped = 0;
  for (const block of blocks) {
    const inner = sanitizeEmblemSvg(block);
    if (!inner) {
      skipped++;
      continue;
    }
    const n = proposals.length + 1;
    proposals.push({
      title:
        plainText(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]).slice(
          0,
          80,
        ) || `Emblema ${n}`,
      concept: plainText(
        block.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i)?.[1],
      ).slice(0, 600),
      svg: fitToBox(block, inner),
    });
  }
  return { proposals, skipped };
}

function plainText(value: string | undefined): string {
  return (value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Los emblemas se dibujan en 0 0 100 100; otra caja se escala y centra dentro. */
function fitToBox(block: string, inner: string): string {
  const box = block.match(/<svg[^>]*\sviewBox\s*=\s*["']([^"']+)["']/i)?.[1];
  const n = box
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    !n ||
    n.length !== 4 ||
    n.some((v) => !Number.isFinite(v)) ||
    n[2] <= 0 ||
    n[3] <= 0
  )
    return inner;
  const [x, y, w, h] = n;
  if (x === 0 && y === 0 && w === 100 && h === 100) return inner;
  const k = 100 / Math.max(w, h);
  const tx = (100 - w * k) / 2 - x * k;
  const ty = (100 - h * k) / 2 - y * k;
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return `<g transform="matrix(${r(k)} 0 0 ${r(k)} ${r(tx)} ${r(ty)})">${inner}</g>`;
}

/** Lee una imagen subida y sus medidas. */
export async function loadEmblemImage(file: File): Promise<EmblemImage> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(`${file.name}: no se pudo abrir la imagen`);
  }
  return { file, url, width: img.naturalWidth, height: img.naturalHeight };
}

/** Los píxeles de una imagen subida, para analizarla o quitarle el fondo. */
export async function readPixels(image: EmblemImage): Promise<Pixels> {
  const bitmap = await createImageBitmap(image.file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('El navegador no permite leer la imagen');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}

/** Convierte píxeles en un PNG listo para usar como emblema. */
export async function pixelsToEmblem(pixels: Pixels, name: string): Promise<EmblemImage> {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo crear el PNG'))), 'image/png'),
  );
  return loadEmblemImage(new File([blob], name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' }));
}

/** Nombre legible a partir del archivo: «gon-contraluz_v2.png» → «Gon contraluz v2». */
export function titleFromFile(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 80) || 'Emblema';
}

/** Dónde dibujar una imagen dentro de una caja cuadrada sin deformarla (centrada). */
export function containBox(box: { x: number; y: number; size: number }, w: number, h: number) {
  const k = box.size / Math.max(w, h);
  return { x: box.x + (box.size - w * k) / 2, y: box.y + (box.size - h * k) / 2, w: w * k, h: h * k };
}

/** URL de imagen para un SVG (data URL: no ejecuta nada, se pinta como imagen). */
export function svgUrl(svg: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/**
 * Pinta un SVG en un lienzo y lo devuelve como JPEG, para subirlo como foto del
 * producto. Con `overlay`, dibuja encima una imagen (emblema PNG) en la caja
 * indicada, en coordenadas del `viewBox` del SVG.
 */
export async function svgToJpeg(
  svg: string,
  width: number,
  height: number,
  overlay?: { image: EmblemImage; box: { x: number; y: number; size: number }; viewBox: string },
): Promise<Blob> {
  const img = new Image();
  img.width = width;
  img.height = height;
  img.src = svgUrl(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('El navegador no permite dibujar la foto');
  // Al reducir un PNG grande a su caja, el suavizado alto evita bordes dentados.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  if (overlay) {
    const [vx, vy, vw] = overlay.viewBox.split(/\s+/).map(Number);
    const k = width / vw;
    const emblem = new Image();
    emblem.src = overlay.image.url;
    await emblem.decode();
    const r = containBox(overlay.box, overlay.image.width, overlay.image.height);
    ctx.globalAlpha = 0.96;
    ctx.drawImage(emblem, (r.x - vx) * k, (r.y - vy) * k, r.w * k, r.h * k);
    ctx.globalAlpha = 1;
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo crear la foto'))), 'image/jpeg', 0.92),
  );
}

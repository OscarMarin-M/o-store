import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import {
  sanitizeEmblemSvg,
  type EmblemProposalDto,
  type EmblemProposalsDto,
  type EmblemRequest,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Una tanda de propuestas y lo que se pidió para obtenerla (null si se pegó a mano). */
export interface EmblemRound {
  id: number;
  label: string;
  request: EmblemRequest | null;
  proposals: EmblemProposalDto[];
}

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
  addPasted(storeId: string, proposals: EmblemProposalDto[]): EmblemRound {
    const label =
      proposals.length === 1
        ? `Pegado: ${proposals[0].title}`
        : `Pegados: ${proposals.length} emblemas`;
    return this.add(storeId, { id: 0, label, request: null, proposals });
  }

  private add(storeId: string, round: EmblemRound): EmblemRound {
    const saved = { ...round, id: ++this.next };
    this.history(storeId);
    this.rounds.get(storeId)?.update((list) => [saved, ...list]);
    return saved;
  }

  forget(storeId: string, roundId: number): void {
    this.rounds
      .get(storeId)
      ?.update((list) => list.filter((r) => r.id !== roundId));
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

/** URL de imagen para un SVG (data URL: no ejecuta nada, se pinta como imagen). */
export function svgUrl(svg: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/** Pinta un SVG en un lienzo y lo devuelve como JPEG, para subirlo como foto del producto. */
export async function svgToJpeg(
  svg: string,
  width: number,
  height: number,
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
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('No se pudo crear la foto'))),
      'image/jpeg',
      0.9,
    ),
  );
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import type { EmblemProposalDto, EmblemProposalsDto, EmblemRequest } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Una tanda de propuestas y lo que se pidió para obtenerla. */
export interface EmblemRound {
  id: number;
  request: EmblemRequest;
  proposals: EmblemProposalDto[];
}

/**
 * Generador de emblemas. Las tandas se guardan en memoria por tienda para no
 * perderlas al ir a otra sección y volver (cada tanda cuesta tiempo y dinero).
 */
@Injectable({ providedIn: 'root' })
export class EmblemsApi {
  private readonly http = inject(HttpClient);
  private readonly rounds = new Map<string, ReturnType<typeof signal<EmblemRound[]>>>();
  private next = 0;

  history(storeId: string) {
    let s = this.rounds.get(storeId);
    if (!s) {
      s = signal<EmblemRound[]>([]);
      this.rounds.set(storeId, s);
    }
    return s.asReadonly();
  }

  async generate(storeId: string, request: EmblemRequest): Promise<EmblemRound> {
    const res = await firstValueFrom(
      this.http.post<EmblemProposalsDto>(`/api/stores/${storeId}/apparel/emblems/generate`, request),
    );
    const round = { id: ++this.next, request, proposals: res.proposals };
    this.history(storeId);
    this.rounds.get(storeId)?.update((list) => [round, ...list]);
    return round;
  }

  forget(storeId: string, roundId: number): void {
    this.rounds.get(storeId)?.update((list) => list.filter((r) => r.id !== roundId));
  }
}

/** URL de imagen para un SVG (data URL: no ejecuta nada, se pinta como imagen). */
export function svgUrl(svg: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/** Pinta un SVG en un lienzo y lo devuelve como JPEG, para subirlo como foto del producto. */
export async function svgToJpeg(svg: string, width: number, height: number): Promise<Blob> {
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
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo crear la foto'))), 'image/jpeg', 0.9),
  );
}

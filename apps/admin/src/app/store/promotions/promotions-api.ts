import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  PromotionDto,
  PromotionGroupInput,
  PromotionInput,
  PromotionQuoteDto,
  PromotionQuoteInput,
  PromotionRegularPriceDto,
  PromotionStatus,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import type { BadgeTone } from '../../ui/badge';

export const PROMOTION_STATUS_LABELS: Record<PromotionStatus, string> = {
  active: 'Activa',
  scheduled: 'Programada',
  paused: 'En pausa',
  ended: 'Terminó',
};

export const PROMOTION_STATUS_TONES: Record<PromotionStatus, BadgeTone> = {
  active: 'ok',
  scheduled: 'store',
  paused: 'neutral',
  ended: 'neutral',
};

/** Promociones de la tienda y cuánto descuentan a una venta. */
@Injectable({ providedIn: 'root' })
export class PromotionsApi {
  private readonly http = inject(HttpClient);

  list(storeId: string): Promise<PromotionDto[]> {
    return firstValueFrom(this.http.get<PromotionDto[]>(this.base(storeId)));
  }

  get(storeId: string, id: string): Promise<PromotionDto> {
    return firstValueFrom(this.http.get<PromotionDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: PromotionInput): Promise<PromotionDto> {
    return firstValueFrom(this.http.post<PromotionDto>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: PromotionInput): Promise<PromotionDto> {
    return firstValueFrom(this.http.put<PromotionDto>(`${this.base(storeId)}/${id}`, input));
  }

  setActive(storeId: string, id: string, active: boolean): Promise<PromotionDto> {
    return firstValueFrom(this.http.patch<PromotionDto>(`${this.base(storeId)}/${id}/active`, { active }));
  }

  remove(storeId: string, id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base(storeId)}/${id}`));
  }

  /** Cuánto cuesta suelto lo que entra en estos grupos. */
  preview(storeId: string, groups: PromotionGroupInput[]): Promise<PromotionRegularPriceDto> {
    return firstValueFrom(this.http.post<PromotionRegularPriceDto>(`${this.base(storeId)}/preview`, { groups }));
  }

  quote(storeId: string, items: PromotionQuoteInput['items']): Promise<PromotionQuoteDto> {
    return firstValueFrom(this.http.post<PromotionQuoteDto>(`${this.base(storeId)}/quote`, { items }));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/promotions`;
  }
}

/** «Bs 200», «Bs 200 a Bs 240»; null si nada publicado entra. */
export function rangeText(from: number | null, to: number | null, money: (n: number) => string): string | null {
  if (from === null || to === null) return null;
  return from === to ? money(from) : `${money(from)} a ${money(to)}`;
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { BlankPriceDto, BlankPriceMatchDto, BlankPriceMatchInput, BlankPricesInput } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Precios de prendas lisas por tipo, bolsillo y talla (módulo de ropa, solo el dueño). */
@Injectable({ providedIn: 'root' })
export class BlankPricesApi {
  private readonly http = inject(HttpClient);

  list(storeId: string): Promise<BlankPriceDto[]> {
    return firstValueFrom(this.http.get<BlankPriceDto[]>(this.base(storeId)));
  }

  /** Guarda la tabla completa (reemplaza la anterior). */
  replace(storeId: string, input: BlankPricesInput): Promise<BlankPriceDto[]> {
    return firstValueFrom(this.http.put<BlankPriceDto[]>(this.base(storeId), input));
  }

  /** Costo de prenda lisa de cada producto o variante de un lote. */
  match(storeId: string, input: BlankPriceMatchInput): Promise<BlankPriceMatchDto[]> {
    return firstValueFrom(this.http.post<BlankPriceMatchDto[]>(`${this.base(storeId)}/match`, input));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/apparel/blank-prices`;
  }
}

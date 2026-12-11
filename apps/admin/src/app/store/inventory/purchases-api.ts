import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Page, PurchaseDto, PurchaseInput, PurchaseListQuery, PurchaseSummaryDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Compras por lote (solo el dueño). */
@Injectable({ providedIn: 'root' })
export class PurchasesApi {
  private readonly http = inject(HttpClient);

  list(storeId: string, query: Partial<PurchaseListQuery>): Promise<Page<PurchaseSummaryDto>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<Page<PurchaseSummaryDto>>(this.base(storeId), { params }));
  }

  get(storeId: string, id: string): Promise<PurchaseDto> {
    return firstValueFrom(this.http.get<PurchaseDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: PurchaseInput): Promise<PurchaseDto> {
    return firstValueFrom(this.http.post<PurchaseDto>(this.base(storeId), input));
  }

  cancel(storeId: string, id: string): Promise<PurchaseDto> {
    return firstValueFrom(this.http.post<PurchaseDto>(`${this.base(storeId)}/${id}/cancel`, {}));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/inventory/purchases`;
  }
}

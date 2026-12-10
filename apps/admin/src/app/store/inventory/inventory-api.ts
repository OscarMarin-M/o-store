import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Page, StockMovementDto, StockMovementInput, StockMovementListQuery } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class InventoryApi {
  private readonly http = inject(HttpClient);

  movements(storeId: string, query: Partial<StockMovementListQuery>): Promise<Page<StockMovementDto>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<Page<StockMovementDto>>(this.base(storeId), { params }));
  }

  record(storeId: string, input: StockMovementInput): Promise<StockMovementDto> {
    return firstValueFrom(this.http.post<StockMovementDto>(this.base(storeId), input));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/inventory/movements`;
  }
}

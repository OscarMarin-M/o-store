import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { PlanNoticeDto, StorePaymentDto, StorePaymentInput, StorePlanDto, StorePlanInput } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Planes y pagos de las tiendas (super_admin) y el aviso que ve el dueño. */
@Injectable({ providedIn: 'root' })
export class PlansApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/platform/plans';

  list(): Promise<StorePlanDto[]> {
    return firstValueFrom(this.http.get<StorePlanDto[]>(this.base));
  }

  save(storeId: string, input: StorePlanInput): Promise<StorePlanDto> {
    return firstValueFrom(this.http.put<StorePlanDto>(`${this.base}/${storeId}`, input));
  }

  remove(storeId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${storeId}`));
  }

  payments(storeId: string): Promise<StorePaymentDto[]> {
    return firstValueFrom(this.http.get<StorePaymentDto[]>(`${this.base}/${storeId}/payments`));
  }

  pay(storeId: string, input: StorePaymentInput): Promise<StorePlanDto> {
    return firstValueFrom(this.http.post<StorePlanDto>(`${this.base}/${storeId}/payments`, input));
  }

  undoPayment(storeId: string, paymentId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${storeId}/payments/${paymentId}`));
  }

  async notice(storeId: string): Promise<PlanNoticeDto | null> {
    return (await firstValueFrom(this.http.get<{ notice: PlanNoticeDto | null }>(`/api/stores/${storeId}/plan-notice`))).notice;
  }
}

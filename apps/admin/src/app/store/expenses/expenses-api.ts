import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { ExpenseInput, ExpenseMonthDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Gastos del negocio que no son mercadería. */
@Injectable({ providedIn: 'root' })
export class ExpensesApi {
  private readonly http = inject(HttpClient);

  month(storeId: string, month: string): Promise<ExpenseMonthDto> {
    return firstValueFrom(this.http.get<ExpenseMonthDto>(this.base(storeId), { params: { month } }));
  }

  create(storeId: string, input: ExpenseInput): Promise<void> {
    return firstValueFrom(this.http.post<void>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: ExpenseInput): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${this.base(storeId)}/${id}`, input));
  }

  remove(storeId: string, id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base(storeId)}/${id}`));
  }

  copyMonthly(storeId: string, month: string): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${this.base(storeId)}/copy-monthly`, { month }));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/expenses`;
  }
}

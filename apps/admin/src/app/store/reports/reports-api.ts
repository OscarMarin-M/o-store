import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  ORDER_CHANNEL_LABELS,
  PAYMENT_METHOD_LABELS,
  type DailyReportDto,
  type DayActivityDto,
  type OrderChannel,
  type PaymentMethod,
  type SalesReportDto,
  type StoreHomeDto,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly http = inject(HttpClient);

  home(storeId: string): Promise<StoreHomeDto> {
    return firstValueFrom(this.http.get<StoreHomeDto>(`/api/stores/${storeId}/home`));
  }

  sales(storeId: string, from: string, to: string): Promise<SalesReportDto> {
    return firstValueFrom(
      this.http.get<SalesReportDto>(`/api/stores/${storeId}/reports/sales`, { params: { from, to } }),
    );
  }

  daily(storeId: string, from: string, to: string): Promise<DailyReportDto> {
    return firstValueFrom(this.http.get<DailyReportDto>(`/api/stores/${storeId}/reports/daily`, { params: { from, to } }));
  }

  activity(storeId: string, day: string): Promise<DayActivityDto> {
    return firstValueFrom(this.http.get<DayActivityDto>(`/api/stores/${storeId}/reports/activity`, { params: { day } }));
  }

  downloadSalesCsv(storeId: string, from: string, to: string, fileName: string): Promise<void> {
    return this.downloadCsv(storeId, 'sales', from, to, fileName);
  }

  downloadDailyCsv(storeId: string, from: string, to: string, fileName: string): Promise<void> {
    return this.downloadCsv(storeId, 'daily', from, to, fileName);
  }

  /** El CSV llega con la sesión (no basta un enlace): se descarga como archivo desde aquí. */
  private async downloadCsv(storeId: string, kind: 'sales' | 'daily', from: string, to: string, fileName: string): Promise<void> {
    const blob = await firstValueFrom(
      this.http.get(`/api/stores/${storeId}/reports/${kind}.csv`, { params: { from, to }, responseType: 'blob' }),
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const CHANNEL_LABELS: Record<OrderChannel, string> = ORDER_CHANNEL_LABELS;

export function paymentLabel(method: PaymentMethod | null): string {
  return method ? PAYMENT_METHOD_LABELS[method] : 'Sin indicar';
}

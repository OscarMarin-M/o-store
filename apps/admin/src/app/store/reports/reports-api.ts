import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  PAYMENT_METHOD_LABELS,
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

  /** El CSV llega con la sesión (no basta un enlace): se descarga como archivo desde aquí. */
  async downloadSalesCsv(storeId: string, from: string, to: string, fileName: string): Promise<void> {
    const blob = await firstValueFrom(
      this.http.get(`/api/stores/${storeId}/reports/sales.csv`, { params: { from, to }, responseType: 'blob' }),
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const CHANNEL_LABELS: Record<OrderChannel, string> = {
  online: 'Tienda online',
  admin: 'Desde el admin',
};

export function paymentLabel(method: PaymentMethod | null): string {
  return method ? PAYMENT_METHOD_LABELS[method] : 'Sin indicar';
}

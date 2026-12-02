import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { DeliveryMethodDto, DeliveryMethodInput } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Formas de entrega de la tienda. */
@Injectable({ providedIn: 'root' })
export class DeliveryApi {
  private readonly http = inject(HttpClient);

  list(storeId: string): Promise<DeliveryMethodDto[]> {
    return firstValueFrom(this.http.get<DeliveryMethodDto[]>(this.base(storeId)));
  }

  create(storeId: string, input: DeliveryMethodInput): Promise<DeliveryMethodDto> {
    return firstValueFrom(this.http.post<DeliveryMethodDto>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: DeliveryMethodInput): Promise<DeliveryMethodDto> {
    return firstValueFrom(this.http.put<DeliveryMethodDto>(`${this.base(storeId)}/${id}`, input));
  }

  remove(storeId: string, id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base(storeId)}/${id}`));
  }

  reorder(storeId: string, ids: string[]): Promise<DeliveryMethodDto[]> {
    return firstValueFrom(this.http.put<DeliveryMethodDto[]>(`${this.base(storeId)}/order`, { ids }));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/delivery-methods`;
  }
}

/** "Bs 15", "Bs 10 a Bs 25 según la zona" o "Gratis". */
export function priceSummary(m: DeliveryMethodDto, money: (n: number) => string): string {
  if (m.type === 'pickup') return 'Gratis';
  if (m.asksCarrier) return `${m.price ? money(m.price) : 'Sin comisión'} + flete por pagar`;
  if (m.zones.length) {
    const prices = m.zones.map((z) => z.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? `${money(min)} en ${m.zones.length} zonas` : `${money(min)} a ${money(max)} según la zona`;
  }
  return m.price ? money(m.price) : 'Gratis';
}

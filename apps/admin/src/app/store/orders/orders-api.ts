import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  CounterSaleInput,
  OrderDto,
  OrderInput,
  OrderListDto,
  OrderListQuery,
  OrderReturnInput,
  OrderShipmentInput,
  OrderStatus,
  OrderStatusInput,
  OrderUpdateInput,
  OrderView,
  ReturnOptionsDto,
  SellableDto,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import type { BadgeTone } from '../../ui/badge';

@Injectable({ providedIn: 'root' })
export class OrdersApi {
  private readonly http = inject(HttpClient);

  list(storeId: string, query: Partial<OrderListQuery>): Promise<OrderListDto> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<OrderListDto>(this.base(storeId), { params }));
  }

  get(storeId: string, id: string): Promise<OrderDto> {
    return firstValueFrom(this.http.get<OrderDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: OrderInput): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: OrderUpdateInput): Promise<OrderDto> {
    return firstValueFrom(this.http.put<OrderDto>(`${this.base(storeId)}/${id}`, input));
  }

  setStatus(storeId: string, id: string, input: OrderStatusInput): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/${id}/status`, input));
  }

  /** URL firmada para subir la foto de la guía de envío. */
  shipmentUpload(storeId: string, id: string, extension: 'png' | 'jpg' | 'webp'): Promise<{ path: string; signedUrl: string }> {
    return firstValueFrom(this.http.post<{ path: string; signedUrl: string }>(`${this.base(storeId)}/${id}/shipment-upload`, { extension }));
  }

  /** Corrige la guía, su foto o el mensaje de un pedido ya enviado. */
  updateShipment(storeId: string, id: string, input: OrderShipmentInput): Promise<OrderDto> {
    return firstValueFrom(this.http.patch<OrderDto>(`${this.base(storeId)}/${id}/shipment`, input));
  }

  /** Anota que se le recordó el pago por WhatsApp. */
  markReminded(storeId: string, id: string): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/${id}/payment-reminder`, {}));
  }

  /** Le da más tiempo a un pedido sin pagar. */
  extendHold(storeId: string, id: string): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/${id}/hold`, {}));
  }

  addNote(storeId: string, id: string, message: string): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/${id}/notes`, { message }));
  }

  /** Qué puede devolver el cliente de un pedido entregado. */
  returnOptions(storeId: string, id: string): Promise<ReturnOptionsDto> {
    return firstValueFrom(this.http.get<ReturnOptionsDto>(`${this.base(storeId)}/${id}/returns/options`));
  }

  /** Registra un cambio o una devolución. */
  createReturn(storeId: string, id: string, input: OrderReturnInput): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/${id}/returns`, input));
  }

  /** Venta en mostrador (Vender). */
  counterSale(storeId: string, input: CounterSaleInput): Promise<OrderDto> {
    return firstValueFrom(this.http.post<OrderDto>(`${this.base(storeId)}/counter`, input));
  }

  sellable(storeId: string, q: string, productId?: string): Promise<SellableDto[]> {
    let params = new HttpParams().set('q', q);
    if (productId) params = params.set('productId', productId);
    return firstValueFrom(this.http.get<SellableDto[]>(`${this.base(storeId)}/sellable`, { params }));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/orders`;
  }
}

/**
 * Tono de cada estado: warning = falta algo de la tienda (cobrar, preparar,
 * entregar); ok = terminado bien; neutral = cancelado.
 */
export const STATUS_TONES: Record<OrderStatus, BadgeTone> = {
  pending_payment: 'warning',
  paid: 'warning',
  preparing: 'warning',
  ready_for_pickup: 'store',
  shipped: 'store',
  delivered: 'ok',
  cancelled: 'neutral',
};

/** Vistas de la lista, en orden de trabajo. */
export const VIEW_FILTERS: { value: OrderView; label: string }[] = [
  { value: 'open', label: 'En curso' },
  { value: 'expiring', label: 'Por vencer' },
  { value: 'to_collect', label: 'Por cobrar' },
  { value: 'to_prepare', label: 'Por preparar' },
  { value: 'to_deliver', label: 'Por entregar' },
  { value: 'delivered', label: 'Entregados o despachados' },
  { value: 'cancelled', label: 'Cancelados' },
  { value: 'all', label: 'Todos' },
];

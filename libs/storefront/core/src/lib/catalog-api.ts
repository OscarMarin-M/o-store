import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  CheckoutInput,
  CheckoutResultDto,
  CursorPage,
  DeliveryMethodDto,
  ProductCardDto,
  PromotionQuoteDto,
  PromotionQuoteInput,
  PublicCategoryDto,
  OrderSummaryDto,
  PublicOrderDto,
  PublicProductDto,
  StorefrontSort,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { CheckoutAttempt } from './checkout-attempt';
import { StoreContext } from './store-context';

export interface CatalogQuery {
  q?: string;
  category?: string;
  sort?: StorefrontSort;
  /** Solo productos en oferta. */
  sale?: boolean;
  cursor?: string;
  limit?: number;
  /** Filtros de módulo con su clave de API: { 'apparel.fit': 'unisex' }. */
  filters?: Record<string, string>;
}

/** Lo que una tienda lee de la API pública. */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private readonly http = inject(HttpClient);
  private readonly context = inject(StoreContext);
  private readonly attempt = inject(CheckoutAttempt);

  products(query: CatalogQuery = {}): Promise<CursorPage<ProductCardDto>> {
    let params = new HttpParams();
    const { filters, ...rest } = query;
    for (const [key, value] of Object.entries({ ...rest, ...filters })) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<CursorPage<ProductCardDto>>(this.url('products'), { params }));
  }

  product(slug: string): Promise<PublicProductDto> {
    return firstValueFrom(this.http.get<PublicProductDto>(this.url(`products/${encodeURIComponent(slug)}`)));
  }

  categories(): Promise<PublicCategoryDto[]> {
    return firstValueFrom(this.http.get<PublicCategoryDto[]>(this.url('categories')));
  }

  deliveryMethods(): Promise<DeliveryMethodDto[]> {
    return firstValueFrom(this.http.get<DeliveryMethodDto[]>(this.url('delivery-methods')));
  }

  /** Lo que descuentan las promociones a este carrito. */
  quotePromotions(items: PromotionQuoteInput['items']): Promise<PromotionQuoteDto> {
    return firstValueFrom(this.http.post<PromotionQuoteDto>(this.url('promotions/quote'), { items }));
  }

  /** Compra. Repetirla con los mismos datos tras un fallo de red no crea otro pedido. */
  async checkout(input: CheckoutInput): Promise<CheckoutResultDto> {
    // El descuento visto no distingue una compra de otra: sin él, un reintento sigue siendo el mismo.
    const attemptKey = this.attempt.keyFor(this.context.id(), { ...input, expectedDiscount: undefined });
    const result = await firstValueFrom(this.http.post<CheckoutResultDto>(this.url('checkout'), { ...input, attemptKey }));
    this.attempt.done();
    return result;
  }

  order(token: string): Promise<PublicOrderDto> {
    return firstValueFrom(this.http.get<PublicOrderDto>(this.url(`orders/${encodeURIComponent(token)}`)));
  }

  /** Resúmenes de «Mis pedidos» a partir de los enlaces guardados en el navegador. */
  lookupOrders(tokens: string[]): Promise<OrderSummaryDto[]> {
    return firstValueFrom(this.http.post<OrderSummaryDto[]>(this.url('orders/lookup'), { tokens }));
  }

  /** Guarda el comprobante ya subido con `DesignUploader` (ticket `orders/<token>/proof-upload`). */
  submitProof(token: string, path: string, reference: string): Promise<PublicOrderDto> {
    return firstValueFrom(this.http.post<PublicOrderDto>(this.url(`orders/${encodeURIComponent(token)}/proof`), { path, reference }));
  }

  private url(path: string): string {
    return `/api/public/stores/${this.context.id()}/${path}`;
  }
}

/**
 * La API respondió 404 (producto o pedido que no existe). `resource` envuelve
 * lo que no es un Error (HttpErrorResponse no lo es) y deja el original en `cause`.
 */
export function isNotFound(error: unknown): boolean {
  const original = error instanceof HttpErrorResponse ? error : (error as { cause?: unknown } | undefined)?.cause;
  return original instanceof HttpErrorResponse && original.status === 404;
}

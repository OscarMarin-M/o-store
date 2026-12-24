import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  ExchangeRateDto,
  ImportProductsDto,
  ImportProductsInput,
  ProductDto,
  ProductImageReadyDto,
  ProductImageUploadDto,
  ProductInput,
  ProductListDto,
  ProductListQuery,
  ProductStatus,
  StoreSettingsDto,
  UpdateStoreSettingsInput,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { uploadWithProgress, type UploadHandle } from '../../core/upload';
import type { BadgeTone } from '../../ui/badge';

/** Tipos de foto que se aceptan y su extensión en Storage. */
export const PHOTO_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/** Subida en curso; `done` da la ruta de la foto ya preparada. */
export interface PhotoUpload {
  done: Promise<string>;
  abort(): void;
}

/** Productos, ajustes de tienda y tipo de cambio. */
@Injectable({ providedIn: 'root' })
export class ProductsApi {
  private readonly http = inject(HttpClient);

  /** `query` puede llevar también filtros de módulo: { 'apparel.fit': 'unisex' }. */
  list(
    storeId: string,
    query: Partial<ProductListQuery> & Record<string, string | number | undefined>,
  ): Promise<ProductListDto> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<ProductListDto>(this.base(storeId), { params }));
  }

  get(storeId: string, id: string): Promise<ProductDto> {
    return firstValueFrom(this.http.get<ProductDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: ProductInput): Promise<ProductDto> {
    return firstValueFrom(this.http.post<ProductDto>(this.base(storeId), input));
  }

  /** Un lote leído de una hoja; con `dryRun` solo se revisa. */
  import(storeId: string, input: ImportProductsInput): Promise<ImportProductsDto> {
    return firstValueFrom(this.http.post<ImportProductsDto>(`${this.base(storeId)}/import`, input));
  }

  update(storeId: string, id: string, input: ProductInput): Promise<ProductDto> {
    return firstValueFrom(this.http.put<ProductDto>(`${this.base(storeId)}/${id}`, input));
  }

  setStatus(storeId: string, id: string, status: ProductStatus): Promise<ProductDto> {
    return firstValueFrom(
      this.http.put<ProductDto>(`${this.base(storeId)}/${id}/status`, { status }),
    );
  }

  /**
   * Sube una foto y espera a que la API cree sus versiones pequeñas. `done` da la ruta que
   * se guarda en el producto.
   */
  uploadPhoto(storeId: string, file: File, onProgress: (fraction: number) => void = () => undefined): PhotoUpload {
    let cancelled = false;
    let transfer: UploadHandle | null = null;
    const post = <T>(path: string, body: object) => {
      if (cancelled) throw new DOMException('Cancelada', 'AbortError');
      return firstValueFrom(this.http.post<T>(`${this.base(storeId)}/${path}`, body));
    };
    const run = async () => {
      const target = await post<ProductImageUploadDto>('image-upload', { extension: PHOTO_EXTENSIONS[file.type] ?? 'jpg' });
      if (cancelled) throw new DOMException('Cancelada', 'AbortError');
      // El último tramo de la barra es crear las versiones (uno o dos segundos).
      transfer = uploadWithProgress(target.signedUrl, file, (fraction) => onProgress(fraction * 0.9));
      await transfer.done;
      return (await post<ProductImageReadyDto>('image-ready', { path: target.path })).path;
    };
    return {
      done: run(),
      abort: () => {
        cancelled = true;
        transfer?.abort();
      },
    };
  }

  settings(storeId: string): Promise<StoreSettingsDto> {
    return firstValueFrom(this.http.get<StoreSettingsDto>(`/api/stores/${storeId}/settings`));
  }

  updateSettings(storeId: string, input: UpdateStoreSettingsInput): Promise<StoreSettingsDto> {
    return firstValueFrom(
      this.http.patch<StoreSettingsDto>(`/api/stores/${storeId}/settings`, input),
    );
  }

  exchangeRate(): Promise<ExchangeRateDto> {
    return firstValueFrom(this.http.get<ExchangeRateDto>('/api/public/exchange-rate'));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/products`;
  }
}

/** Tono de la etiqueta de cada estado (os-badge). */
export const STATUS_TONES: Record<ProductStatus, BadgeTone> = {
  draft: 'neutral',
  active: 'ok',
  archived: 'neutral',
};

export const STATUS_LABELS: Record<ProductStatus, string> = {
  draft: 'Borrador',
  active: 'Publicado',
  archived: 'Archivado',
};

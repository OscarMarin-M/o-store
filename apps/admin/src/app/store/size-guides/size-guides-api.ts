import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { SizeGuideDto, SizeGuideInput } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Guías de tallas (módulo de ropa). */
@Injectable({ providedIn: 'root' })
export class SizeGuidesApi {
  private readonly http = inject(HttpClient);

  list(storeId: string): Promise<SizeGuideDto[]> {
    return firstValueFrom(this.http.get<SizeGuideDto[]>(this.base(storeId)));
  }

  get(storeId: string, id: string): Promise<SizeGuideDto> {
    return firstValueFrom(this.http.get<SizeGuideDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: SizeGuideInput): Promise<SizeGuideDto> {
    return firstValueFrom(this.http.post<SizeGuideDto>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: SizeGuideInput): Promise<SizeGuideDto> {
    return firstValueFrom(this.http.put<SizeGuideDto>(`${this.base(storeId)}/${id}`, input));
  }

  remove(storeId: string, id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base(storeId)}/${id}`));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/apparel/size-guides`;
  }
}

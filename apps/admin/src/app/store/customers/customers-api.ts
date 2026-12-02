import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  CustomerDto,
  CustomerInput,
  CustomerListDto,
  CustomerListQuery,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class CustomersApi {
  private readonly http = inject(HttpClient);

  list(storeId: string, query: Partial<CustomerListQuery>): Promise<CustomerListDto> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return firstValueFrom(this.http.get<CustomerListDto>(this.base(storeId), { params }));
  }

  get(storeId: string, id: string): Promise<CustomerDto> {
    return firstValueFrom(this.http.get<CustomerDto>(`${this.base(storeId)}/${id}`));
  }

  create(storeId: string, input: CustomerInput): Promise<CustomerDto> {
    return firstValueFrom(this.http.post<CustomerDto>(this.base(storeId), input));
  }

  update(storeId: string, id: string, input: CustomerInput): Promise<CustomerDto> {
    return firstValueFrom(this.http.put<CustomerDto>(`${this.base(storeId)}/${id}`, input));
  }

  private base(storeId: string): string {
    return `/api/stores/${storeId}/customers`;
  }
}

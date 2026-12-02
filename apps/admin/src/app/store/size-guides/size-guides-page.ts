import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import type { SizeGuideDto } from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { formatDay } from '../../core/dates';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { SizeGuidesApi } from './size-guides-api';

/** Guías de tallas de la tienda (módulo de ropa). Son pocas: se cargan todas. */
@Component({
  selector: 'os-size-guides-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './size-guides-page.html',
  styleUrl: './size-guides-page.scss',
})
export class SizeGuidesPage {
  private readonly api = inject(SizeGuidesApi);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly day = formatDay;

  protected readonly guides = signal<SizeGuideDto[]>([]);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly error = signal('');

  constructor() {
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  protected open(id: string): void {
    void this.router.navigate(['/tienda', this.store()?.id, 'guias-de-tallas', id]);
  }

  protected sizes(guide: SizeGuideDto): string {
    return guide.rows.map((r) => r.size).join(', ');
  }

  protected async load(storeId: string): Promise<void> {
    this.status.set('loading');
    try {
      this.guides.set(await this.api.list(storeId));
      this.status.set('ready');
    } catch (error) {
      this.error.set(apiMessage(error, 'No se pudieron cargar las guías de tallas.'));
      this.status.set('error');
    }
  }
}

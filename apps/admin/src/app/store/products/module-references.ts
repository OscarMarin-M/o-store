import { Injectable, inject } from '@angular/core';
import type { ModuleDefinition, ModuleFieldOption } from '@o-stores/contracts';
import { SizeGuidesApi } from '../size-guides/size-guides-api';
import type { ReferenceOptions } from './module-fields';

interface ReferenceSource {
  load(storeId: string): Promise<ModuleFieldOption[]>;
  manage: ReferenceOptions['manage'];
}

/**
 * Listas de la tienda que un campo de módulo puede elegir (type: 'reference').
 * Una fuente nueva se registra aquí con su nombre '<módulo>.<lista>'.
 */
@Injectable({ providedIn: 'root' })
export class ModuleReferences {
  private readonly sizeGuides = inject(SizeGuidesApi);

  private readonly sources: Record<string, ReferenceSource> = {
    'apparel.sizeGuides': {
      load: async (storeId) =>
        (await this.sizeGuides.list(storeId)).map((g) => ({ value: g.id, label: g.name })),
      manage: { path: 'guias-de-tallas', label: 'Gestiona las guías en Guías de tallas' },
    },
  };

  /** Opciones de todos los campos de referencia de estos módulos; una fuente que falla queda vacía. */
  async load(storeId: string, defs: readonly ModuleDefinition[]): Promise<Record<string, ReferenceOptions>> {
    const names = new Set(
      defs.flatMap((d) => d.fields.flatMap((f) => (f.type === 'reference' ? [f.source] : []))),
    );
    const entries = await Promise.all(
      [...names].map(async (name): Promise<[string, ReferenceOptions]> => {
        const source = this.sources[name];
        if (!source) return [name, { options: [], manage: null }];
        const options = await source.load(storeId).catch(() => []);
        return [name, { options, manage: source.manage }];
      }),
    );
    return Object.fromEntries(entries);
  }
}

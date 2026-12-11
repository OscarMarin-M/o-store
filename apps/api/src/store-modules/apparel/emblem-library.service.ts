import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { fieldError, type SavedEmblemDto, type SavedEmblemInput } from '@o-stores/contracts';
import type { QueryCreator } from 'kysely';
import { TenantDbService } from '../../catalog/tenant-db.service';
import { AppConfig } from '../../config/app-config';
import { requireModule } from '../module-data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

interface EmblemRow {
  id: string;
  name: string;
  imagePath: string;
  width: number;
  height: number;
  createdAt: Date;
}

const COLUMNS = ['id', 'name', 'imagePath', 'width', 'height', 'createdAt'] as const;

/** Emblemas guardados (módulo apparel): se suben una vez y se usan para crear productos cuando se quiera. */
@Injectable()
export class EmblemLibraryService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly config: AppConfig,
  ) {}

  async list(storeId: string): Promise<SavedEmblemDto[]> {
    const db = await this.db(storeId);
    const rows = await db
      .selectFrom('apparel_emblems')
      .select([...COLUMNS])
      .where('archivedAt', 'is', null)
      .orderBy('createdAt', 'desc')
      .orderBy('id')
      .execute();
    return rows.map((r) => this.toDto(r as EmblemRow));
  }

  async create(storeId: string, input: SavedEmblemInput): Promise<SavedEmblemDto> {
    // Solo imágenes subidas a la carpeta de esta tienda.
    if (!input.imagePath.startsWith(`${storeId}/products/`) || input.imagePath.includes('..')) {
      throw new BadRequestException(fieldError('imagePath', 'La imagen no es de esta tienda'));
    }
    const db = await this.db(storeId);
    const row = await db
      .insertInto('apparel_emblems')
      .values({ name: input.name, imagePath: input.imagePath, width: input.width, height: input.height })
      .returning([...COLUMNS])
      .executeTakeFirstOrThrow();
    return this.toDto(row as EmblemRow);
  }

  async rename(storeId: string, id: string, name: string): Promise<SavedEmblemDto> {
    const db = await this.db(storeId);
    const row = await db
      .updateTable('apparel_emblems')
      .set({ name })
      .where('id', '=', id)
      .where('archivedAt', 'is', null)
      .returning([...COLUMNS])
      .executeTakeFirst();
    if (!row) throw new NotFoundException('Emblema no encontrado');
    return this.toDto(row as EmblemRow);
  }

  /** Archivar: deja de salir en la lista; los productos creados con él no cambian. */
  async archive(storeId: string, id: string): Promise<void> {
    const db = await this.db(storeId);
    const result = await db
      .updateTable('apparel_emblems')
      .set({ archivedAt: new Date() })
      .where('id', '=', id)
      .where('archivedAt', 'is', null)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw new NotFoundException('Emblema no encontrado');
  }

  private async db(storeId: string): Promise<AnyDb> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    return tenant.db as unknown as AnyDb;
  }

  private toDto(row: EmblemRow): SavedEmblemDto {
    return {
      id: row.id,
      name: row.name,
      imagePath: row.imagePath,
      imageUrl: this.config.publicAssetUrl(row.imagePath) ?? '',
      width: row.width,
      height: row.height,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

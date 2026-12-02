import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { DESIGN_TYPES, type DesignExtension, type DesignFile, type DesignFileDto, type DesignUploadDto } from '@o-stores/contracts';
import { randomUUID } from 'node:crypto';
import { ORDER_FILES_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';

/** Una hora: lo justo para ver o descargar desde el admin o la página del pedido. */
const READ_SECONDS = 3600;

/**
 * Diseños que suben los clientes: van a un bucket privado (order-files) con URLs
 * firmadas. La subida no pasa por la API; la lectura, solo con un enlace temporal.
 */
@Injectable()
export class DesignFilesService {
  constructor(@Inject(SUPABASE_ADMIN) private readonly supabase: SupabaseAdmin) {}

  /** Carpeta de diseños de una tienda; un pedido solo acepta rutas de aquí. */
  static prefix(storeId: string): string {
    return `${storeId}/designs/`;
  }

  async createUpload(storeId: string, extension: DesignExtension): Promise<DesignUploadDto> {
    const path = `${DesignFilesService.prefix(storeId)}${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage.from(ORDER_FILES_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida del diseño');
    return { path: data.path, signedUrl: data.signedUrl };
  }

  /** Diseños con su URL de lectura temporal (null si Storage no la dio). */
  async withUrls(files: DesignFile[]): Promise<DesignFileDto[]> {
    if (!files.length) return [];
    const { data } = await this.supabase.storage
      .from(ORDER_FILES_BUCKET)
      .createSignedUrls(files.map((f) => f.path), READ_SECONDS);
    const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
    return files.map((f) => ({
      area: f.area,
      name: f.name,
      url: urls.get(f.path) ?? null,
      isImage: !f.path.endsWith('.pdf'),
    }));
  }
}

export const designContentType = (extension: DesignExtension) => DESIGN_TYPES[extension];

import { BadRequestException, Inject, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { CUSTOMER_DESIGNS_ENABLED, DESIGN_TYPES, fieldError, type DesignExtension, type DesignFile, type DesignFileDto, type DesignUploadDto } from '@o-stores/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { ORDER_FILES_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';

/** Una hora: lo justo para ver o descargar desde el admin o la página del pedido. */
const READ_SECONDS = 3600;

/**
 * Archivos que suben los clientes (diseños y comprobantes de pago): van a un
 * bucket privado (order-files) con URLs firmadas. La subida no pasa por la API;
 * la lectura, solo con un enlace temporal.
 */
@Injectable()
export class DesignFilesService {
  private readonly logger = new Logger(DesignFilesService.name);

  constructor(@Inject(SUPABASE_ADMIN) private readonly supabase: SupabaseAdmin) {}

  /** Carpeta de diseños de una tienda; un pedido solo acepta rutas de aquí. */
  static prefix(storeId: string): string {
    return `${storeId}/designs/`;
  }

  async createUpload(storeId: string, extension: DesignExtension): Promise<DesignUploadDto> {
    // Con la función pausada, la ruta pública no puede servir para llenar el bucket.
    if (!CUSTOMER_DESIGNS_ENABLED) throw new NotFoundException('Por ahora la tienda no recibe diseños propios');
    const path = `${DesignFilesService.prefix(storeId)}${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage.from(ORDER_FILES_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida del diseño');
    return { path: data.path, signedUrl: data.signedUrl };
  }

  /** Carpeta de comprobantes de un pedido: un pedido solo acepta los suyos. */
  static proofPrefix(storeId: string, orderId: string): string {
    return `${storeId}/proofs/${orderId}/`;
  }

  async createProofUpload(storeId: string, orderId: string, extension: DesignExtension): Promise<DesignUploadDto> {
    const path = `${DesignFilesService.proofPrefix(storeId, orderId)}${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage.from(ORDER_FILES_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida del comprobante');
    return { path: data.path, signedUrl: data.signedUrl };
  }

  /** Carpeta de la foto de la guía de un pedido (la sube el equipo). */
  static shipmentPrefix(storeId: string, orderId: string): string {
    return `${storeId}/shipments/${orderId}/`;
  }

  async createShipmentUpload(storeId: string, orderId: string, extension: 'png' | 'jpg' | 'webp'): Promise<DesignUploadDto> {
    const path = `${DesignFilesService.shipmentPrefix(storeId, orderId)}${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage.from(ORDER_FILES_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida de la foto');
    return { path: data.path, signedUrl: data.signedUrl };
  }

  /**
   * Huella sha256 de un archivo subido (para que un mismo comprobante no sirva en dos
   * pedidos). Si el archivo no existe, 400: un pedido con comprobante deja de vencer y
   * nadie puede conseguir eso sin subir nada. Si es Storage el que falla, null: el pedido
   * sigue, sin esa comprobación.
   */
  async sha256(path: string): Promise<string | null> {
    const { data, error } = await this.supabase.storage.from(ORDER_FILES_BUCKET).download(path);
    if (isMissingFile(error)) {
      throw new BadRequestException(fieldError('path', 'No encontramos el archivo del comprobante. Vuelve a subirlo'));
    }
    if (error || !data) {
      this.logger.warn(`No se pudo leer ${path} para su huella: ${error?.message ?? 'sin datos'}`);
      return null;
    }
    return createHash('sha256').update(Buffer.from(await data.arrayBuffer())).digest('hex');
  }

  /** URL de lectura temporal de un archivo (null si Storage no la dio). */
  async readUrl(path: string): Promise<string | null> {
    const { data } = await this.supabase.storage.from(ORDER_FILES_BUCKET).createSignedUrl(path, READ_SECONDS);
    return data?.signedUrl ?? null;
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

/** Storage dice que el archivo no existe (según su versión, con código propio o con un 404). */
export function isMissingFile(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, status, statusCode } = error as { code?: string; status?: number; statusCode?: string };
  return code === 'NoSuchKey' || ((!code || code === '404') && (status === 404 || String(statusCode) === '404'));
}

export const designContentType = (extension: DesignExtension) => DESIGN_TYPES[extension];

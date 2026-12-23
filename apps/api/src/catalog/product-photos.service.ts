import { BadRequestException, Inject, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PHOTO_WIDTHS, isPreparedPhoto, photoVersion, preparedPhotoName, type ProductImageReadyDto, type ProductImageUploadDto } from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { isMissingFile } from '../common/storage';
import { STORE_ASSETS_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';
import { TenantDbService } from './tenant-db.service';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

const TYPES: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
/** Fotos a la vez: abrir una muy grande ocupa unos 200 MB de memoria. */
const AT_ONCE = 2;
const MAX_PIXELS = 50_000_000;
/** Un año: el nombre es único, una foto cambiada es otro archivo. */
const CACHE_SECONDS = '31536000';

/** Lo que cambió al preparar las fotos que ya había en una tienda. */
export interface PreparedPhotos {
  photos: number;
  products: number;
  missing: string[];
}

/**
 * Fotos de producto. El navegador sube el original a una carpeta de paso; aquí se crean sus
 * versiones pequeñas (`contracts/photos.ts`) y pasa, intacto, a la carpeta de productos.
 * Un producto solo acepta fotos de esa carpeta, así que las suyas siempre están preparadas.
 */
@Injectable()
export class ProductPhotosService {
  private readonly logger = new Logger(ProductPhotosService.name);
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly tenants: TenantDbService,
    @Inject(SUPABASE_ADMIN) private readonly supabase: SupabaseAdmin,
  ) {}

  /** URL firmada para subir una foto directo a Storage; después se llama a `finishUpload`. */
  async createUpload(storeId: string, extension: string): Promise<ProductImageUploadDto> {
    await this.tenants.forStore(storeId);
    const { data, error } = await this.bucket().createSignedUploadUrl(`${storeId}/uploads/${randomUUID()}.${extension}`);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida de la foto');
    return { path: data.path, signedUrl: data.signedUrl };
  }

  /** Prepara la foto recién subida y devuelve la ruta que se guarda en el producto. */
  async finishUpload(storeId: string, path: string): Promise<ProductImageReadyDto> {
    await this.tenants.forStore(storeId);
    const name = path.startsWith(`${storeId}/uploads/`) ? path.slice(`${storeId}/uploads/`.length) : '';
    if (!/^[0-9a-f-]{36}\.(?:png|jpe?g|webp)$/.test(name)) throw new BadRequestException('La foto no es una subida de esta tienda');
    const ready = await this.prepare(storeId, path);
    if (!ready) throw new BadRequestException('No encontramos la foto. Vuelve a subirla');
    // Si no se pudiera borrar la de paso, solo ocupa sitio: el producto ya tiene la suya.
    const { error } = await this.bucket().remove([path]);
    if (error) this.logger.warn(`No se pudo borrar ${path}: ${error.message}`);
    return { path: ready };
  }

  /**
   * Prepara las fotos de antes de que existieran las versiones y cambia su ruta en los
   * productos (y emblemas guardados). Los archivos viejos se quedan: puede haber carritos y
   * enlaces compartidos que los usan. Se puede repetir; solo toca lo que falta.
   */
  async prepareExisting(storeId: string): Promise<PreparedPhotos> {
    const { db, modules } = await this.tenants.forStore(storeId);
    const done = new Map<string, string>();
    const missing = new Set<string>();
    const prepareAll = async (paths: string[]) => {
      const pending = [...new Set(paths)].filter((p) => !isPreparedPhoto(p) && !done.has(p) && !missing.has(p));
      await Promise.all(
        pending.map(async (path) => {
          const ready = await this.prepare(storeId, path);
          if (ready) done.set(path, ready);
          else missing.add(path);
        }),
      );
    };

    const products = await db.selectFrom('products').select(['id', 'images', 'imageValues']).orderBy('code').execute();
    let changed = 0;
    for (const p of products) {
      await prepareAll(p.images);
      const images = p.images.map((path) => done.get(path) ?? path);
      if (images.every((path, i) => path === p.images[i])) continue;
      const values = Object.entries(p.imageValues as Record<string, string>).map(([path, value]) => [done.get(path) ?? path, value]);
      const result = await db
        .updateTable('products')
        .set({ images, imageValues: JSON.stringify(Object.fromEntries(values)) as never })
        .where('id', '=', p.id)
        // Si alguien cambió las fotos mientras tanto, mandan las suyas (se arregla al repetir).
        .where(sql<boolean>`images = ${sql.val(p.images)}`)
        .executeTakeFirst();
      changed += Number(result.numUpdatedRows);
    }

    if (modules.includes('apparel')) {
      const any = db as unknown as AnyDb;
      const emblems = (await any.selectFrom('apparel_emblems').select(['id', 'imagePath']).execute()) as { id: string; imagePath: string }[];
      await prepareAll(emblems.map((e) => e.imagePath));
      for (const e of emblems) {
        const ready = done.get(e.imagePath);
        if (ready) await any.updateTable('apparel_emblems').set({ imagePath: ready }).where('id', '=', e.id).execute();
      }
    }
    return { photos: done.size, products: changed, missing: [...missing] };
  }

  // ---- Interno ----

  /** Crea las versiones y deja el original con su marca. null si el archivo no existe. */
  private prepare(storeId: string, source: string): Promise<string | null> {
    return this.inTurn(async () => {
      const { data, error } = await this.bucket().download(source);
      if (isMissingFile(error)) return null;
      if (error || !data) throw new InternalServerErrorException('No se pudo leer la foto subida');
      const original = Buffer.from(await data.arrayBuffer());
      const { type, versions } = await resize(original);
      const target = `${storeId}/products/${preparedPhotoName(source.split('/').pop() ?? '')}`;
      for (const [i, width] of PHOTO_WIDTHS.entries()) await this.save(photoVersion(target, width), versions[i], 'image/webp');
      // El original va al final: si existe, sus versiones también.
      await this.save(target, original, type);
      return target;
    });
  }

  private async save(path: string, body: Buffer, contentType: string): Promise<void> {
    const { error } = await this.bucket().upload(path, body, { contentType, cacheControl: CACHE_SECONDS, upsert: true });
    if (error) throw new InternalServerErrorException('No se pudo guardar la foto');
  }

  private bucket() {
    return this.supabase.storage.from(STORE_ASSETS_BUCKET);
  }

  private async inTurn<T>(run: () => Promise<T>): Promise<T> {
    if (this.running < AT_ONCE) this.running++;
    else await new Promise<void>((next) => this.waiting.push(next));
    try {
      return await run();
    } finally {
      // Quien esperaba ocupa este mismo turno.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}

/** Una versión WebP por ancho, sin agrandar nunca, con el giro de la cámara ya aplicado. */
export async function resize(original: Buffer): Promise<{ type: string; versions: Buffer[] }> {
  try {
    const options = { limitInputPixels: MAX_PIXELS };
    const type = TYPES[(await sharp(original, options).metadata()).format ?? ''];
    if (!type) throw new Error('formato no admitido');
    const versions: Buffer[] = [];
    for (const width of PHOTO_WIDTHS) {
      versions.push(
        await sharp(original, options)
          .autoOrient()
          .resize({ width, withoutEnlargement: true })
          // Con menos calidad se pierde la textura de la tela, que es lo que se vende.
          .webp({ quality: width === 2000 ? 90 : 86, smartSubsample: true })
          .toBuffer(),
      );
    }
    return { type, versions };
  } catch (error) {
    if (/pixel limit/i.test(String(error))) {
      throw new BadRequestException('La foto tiene demasiados píxeles. Redúcela a menos de 50 megapíxeles y súbela otra vez');
    }
    throw new BadRequestException('No se pudo abrir la foto. Guárdala otra vez como JPG, PNG o WebP y súbela');
  }
}

import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseAdmin } from '../database/database.module';
import { DesignFilesService } from './design-files.service';

/** Storage falso: `download` responde lo indicado. */
const service = (download: unknown, createSignedUploadUrl = vi.fn()) =>
  new DesignFilesService({ storage: { from: () => ({ download: async () => download, createSignedUploadUrl }) } } as unknown as SupabaseAdmin);

describe('archivos de los clientes', () => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  it('da la huella de un comprobante subido', async () => {
    const huella = createHash('sha256').update('captura').digest('hex');
    expect(await service({ data: new Blob(['captura']), error: null }).sha256('x.jpg')).toBe(huella);
  });

  it.each([
    ['con código', { code: 'NoSuchKey', status: 404, statusCode: 'NoSuchKey' }],
    ['404 a secas', { status: 404, statusCode: '404' }],
    ['400 con 404 dentro', { status: 400, statusCode: '404', message: 'Object not found' }],
  ])('un comprobante que nunca se subió se rechaza (%s)', async (_, error) => {
    await expect(service({ data: null, error }).sha256('x.jpg')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['Storage caído', { status: 503, statusCode: '503' }],
    ['sin red', { message: 'fetch failed' }],
    ['bucket mal configurado', { code: 'NoSuchBucket', status: 404, statusCode: 'NoSuchBucket' }],
  ])('si el que falla es Storage, el pedido sigue sin huella (%s)', async (_, error) => {
    expect(await service({ data: null, error }).sha256('x.jpg')).toBeNull();
  });

  it('con los diseños del cliente en pausa no da enlaces de subida', async () => {
    const sign = vi.fn();
    await expect(service(null, sign).createUpload('tienda', 'png')).rejects.toBeInstanceOf(NotFoundException);
    expect(sign).not.toHaveBeenCalled();
  });
});

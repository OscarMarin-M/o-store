import { Injectable } from '@nestjs/common';
import { resolve } from 'node:path';

export const STORE_ASSETS_BUCKET = 'store-assets';
/** Bucket privado de los archivos de pedidos (diseños del cliente). */
export const ORDER_FILES_BUCKET = 'order-files';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name} (ver .env.example)`);
  }
  return value;
}

const isProduction = () => process.env['NODE_ENV'] === 'production';

/** Configuración leída del entorno una sola vez, al arrancar. */
@Injectable()
export class AppConfig {
  readonly supabaseUrl = required('SUPABASE_URL').replace(/\/+$/, '');
  readonly supabasePublishableKey = required('SUPABASE_PUBLISHABLE_KEY');
  readonly supabaseSecretKey = required('SUPABASE_SECRET_KEY');
  readonly databaseUrl = required('DATABASE_URL');
  /** Solo para proyectos Supabase antiguos que firman los JWT con secreto compartido (HS256). */
  readonly supabaseJwtSecret = process.env['SUPABASE_JWT_SECRET']?.trim() || null;
  /** Dominio de la plataforma: cada tienda tiene <slug>.<platformDomain>. */
  readonly platformDomain = (
    process.env['PLATFORM_DOMAIN']?.trim() || 'localhost'
  ).toLowerCase();
  /** WhatsApp de la plataforma: el botón «Escríbenos» del aviso de plan vencido. Sin él, el aviso sale sin botón. */
  readonly platformWhatsapp = process.env['PLATFORM_WHATSAPP']?.trim() || null;
  /** Firma los códigos de verificación de dominios (ver stores/domains.ts). */
  readonly domainVerifySecret =
    process.env['DOMAIN_VERIFY_SECRET']?.trim() || this.supabaseSecretKey;
  /**
   * Asistente de WhatsApp (Ota, servicio aparte). En desarrollo, por defecto el
   * de localhost:3100 con el secreto de desarrollo que usa también el asistente;
   * en producción hay que definir los dos o la integración queda apagada.
   */
  readonly assistantUrl =
    (process.env['ASSISTANT_URL']?.trim() || (isProduction() ? '' : 'http://localhost:3100/api')).replace(/\/+$/, '') || null;
  /** URL con la que el navegador del admin llega al asistente (si difiere de la interna). */
  readonly assistantPublicUrl =
    process.env['ASSISTANT_PUBLIC_URL']?.trim().replace(/\/+$/, '') || this.assistantUrl;
  readonly assistantSecret =
    process.env['ASSISTANT_SHARED_SECRET']?.trim() || (isProduction() ? null : 'solo-desarrollo-cambiar-en-produccion');
  /** Puerto de las tiendas en desarrollo (las URL que arma Ota apuntan ahí). */
  readonly storefrontDevPort = process.env['STOREFRONT_DEV_PORT']?.trim() || '4300';
  readonly migrationsDir = resolve(
    process.env['MIGRATIONS_DIR']?.trim() || 'db/migrations',
  );

  publicAssetUrl(path: string | null): string | null {
    return path
      ? `${this.supabaseUrl}/storage/v1/object/public/${STORE_ASSETS_BUCKET}/${path}`
      : null;
  }
}

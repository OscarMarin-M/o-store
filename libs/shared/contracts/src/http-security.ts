// Seguridad HTTP común a la API y al servidor de cada tienda. Sin zod ni dependencias.

/**
 * Qué proxies se creen al leer las cabeceras `X-Forwarded-*` (`trust proxy` de
 * Express): la IP real del cliente, el dominio y si entró por https. Por defecto
 * solo los de la misma máquina. Al desplegar, `TRUST_PROXY` con las direcciones o
 * redes de los proxies propios (p. ej. `loopback, 10.0.0.0/8`) o el número de saltos.
 * Nunca `true`: cualquiera podría inventarse su IP con esa cabecera.
 */
export function trustProxySetting(value: string | undefined): string | number {
  const setting = value?.trim() || 'loopback';
  if (/^\d+$/.test(setting)) return Number(setting);
  if (setting === 'true') throw new Error('TRUST_PROXY=true permite falsear la IP; indica los proxies o el número de saltos');
  return setting;
}

/**
 * 30 días. El navegador no deja volver a http en ese plazo, así que se empieza corto
 * por si un cliente se lleva su dominio a otro sitio, y sin incluir sus subdominios.
 */
const HTTPS_ONLY = 'max-age=2592000';

function common(https: boolean): Record<string, string> {
  return {
    // El navegador no adivina tipos: un archivo subido no se ejecuta como si fuera código.
    'X-Content-Type-Options': 'nosniff',
    // A otras webs solo les llega el dominio, no la ruta: el enlace de un pedido es privado.
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(https ? { 'Strict-Transport-Security': HTTPS_ONLY } : {}),
  };
}

/** La API solo devuelve datos: ninguna respuesta suya puede cargar nada ni ir dentro de otra página. */
export function apiSecurityHeaders(https: boolean): Record<string, string> {
  return { ...common(https), 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
}

/**
 * Las páginas de una tienda. Nadie puede meterlas en un marco para engañar a un
 * comprador. No limita los scripts: Angular incrusta los suyos en cada página y
 * habría que firmarlos uno a uno (nonce).
 */
export function storeSecurityHeaders(https: boolean): Record<string, string> {
  return {
    ...common(https),
    'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
}

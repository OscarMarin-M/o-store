import { SkipThrottle, Throttle, type ThrottlerModuleOptions } from '@nestjs/throttler';

/**
 * Límite de peticiones por IP en las rutas públicas que escriben o emiten URLs de
 * subida (compra, diseños, comprobantes). Dos ventanas a la vez: una corta frena
 * ráfagas y una larga frena el goteo constante. Cada ruta lleva su propio contador.
 *
 * Los límites son holgados a propósito: en Bolivia las operadoras móviles comparten
 * una IP entre muchos clientes (CGNAT), y no queremos frenar compras reales.
 * Las IPv6 se agrupan por subred /64 (lo hace @nestjs/throttler).
 *
 * Los contadores viven en memoria: con más de una instancia de la API habría que
 * pasarlos a un almacén compartido (Redis).
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const RATE_LIMIT_OPTIONS: ThrottlerModuleOptions = {
  // Valores por defecto de una ruta protegida sin @RateLimit propio.
  throttlers: [
    { name: 'minute', ttl: MINUTE, limit: 30 },
    { name: 'hour', ttl: HOUR, limit: 300 },
  ],
  errorMessage: 'Hiciste demasiados intentos seguidos; espera unos minutos y vuelve a probar',
};

/** Límite de una ruta: peticiones por minuto y por hora desde una misma IP. */
export const RateLimit = (perMinute: number, perHour: number) =>
  Throttle({ minute: { limit: perMinute, ttl: MINUTE }, hour: { limit: perHour, ttl: HOUR } });

/** Ruta sin límite en un controlador protegido (SkipThrottle() a secas solo salta el limitador «default»). */
export const NoRateLimit = () => SkipThrottle({ minute: true, hour: true });

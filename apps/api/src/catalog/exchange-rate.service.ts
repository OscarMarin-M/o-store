import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ExchangeRateDto } from '@o-stores/contracts';

/** Una fuente del tipo de cambio USD → BOB. */
export interface ExchangeRateProvider {
  readonly source: string;
  /** Devuelve cuántos BOB vale 1 USD, o null si no pudo obtenerlo. */
  fetchUsdBob(): Promise<number | null>;
}

/** Proveedores en orden de preferencia (para sustituirlos en pruebas). */
export const EXCHANGE_RATE_PROVIDERS = Symbol('EXCHANGE_RATE_PROVIDERS');

/** Tipo fijado en la variable de entorno USD_BOB_RATE: el respaldo siempre disponible. */
export class ManualRateProvider implements ExchangeRateProvider {
  readonly source = 'manual';

  constructor(private readonly rate: number) {}

  async fetchUsdBob(): Promise<number | null> {
    return this.rate;
  }
}

/** Un tipo de cambio fuera de este rango es un error de lectura, no un dato. */
const SANE_RATE = { min: 1, max: 100 };

/**
 * Lee el tipo de cambio oficial (TCO) de un HTML del BCB: la página propia de la
 * última cotización (`tco-public-value`: «Bs 12,09/$us») o la tarjeta de la
 * portada (`bcb-tco-num`: «12,09»). Formato boliviano: coma decimal.
 */
export function parseBcbRate(html: string): number | null {
  const match = /class="[^"]*\b(?:tco-public-value|bcb-tco-num)\b[^"]*"[^>]*>\s*(?:Bs\.?\s*)?([\d.]+(?:,\d+)?)/i.exec(html);
  if (!match) return null;
  const rate = Number(match[1].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(rate) && rate >= SANE_RATE.min && rate <= SANE_RATE.max ? rate : null;
}

/**
 * Tipo de cambio oficial del Banco Central de Bolivia. Desde el régimen flexible
 * es la mediana ponderada de las compras de dólares de los bancos, publicada cada
 * día hábil. El BCB no ofrece API: se lee su página de la última cotización y, si
 * cambia de forma, la tarjeta de la portada.
 */
export class BcbRateProvider implements ExchangeRateProvider {
  readonly source = 'bcb';
  static readonly URLS = [
    'https://www.bcb.gob.bo/bcb_tco_publico_ultima_cotizacion.php',
    'https://www.bcb.gob.bo/',
  ];

  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async fetchUsdBob(): Promise<number | null> {
    for (const url of BcbRateProvider.URLS) {
      const res = await this.fetcher(url, {
        headers: { 'user-agent': 'O-stores/1.0 (tipo de cambio)' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const rate = parseBcbRate(await res.text());
      if (rate) return rate;
    }
    return null;
  }
}

/** Con el dato de la fuente preferida se vuelve a consultar cada 3 h; con un respaldo, a los 15 min. */
const FRESH_MS = 3 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;

function defaultProviders(): ExchangeRateProvider[] {
  const manual = Number(process.env['USD_BOB_RATE'] ?? '');
  return [new BcbRateProvider(), new ManualRateProvider(Number.isFinite(manual) && manual > 0 ? manual : 6.96)];
}

/**
 * Tipo de cambio oficial con caché. Prueba los proveedores en orden. Pasado el
 * plazo, responde con el dato guardado mientras consulta el nuevo. Si el BCB no
 * responde, sigue usando su último valor (aunque tenga días) antes que el manual,
 * que puede estar muy desfasado con el tipo flexible.
 */
@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);
  private readonly providers: ExchangeRateProvider[];
  private cached: ExchangeRateDto | null = null;
  /** Último dato de cada fuente, para usarlo si luego falla. */
  private readonly lastBySource = new Map<string, ExchangeRateDto>();
  private nextCheck = 0;
  private inFlight: Promise<ExchangeRateDto> | null = null;

  constructor(@Optional() @Inject(EXCHANGE_RATE_PROVIDERS) providers?: ExchangeRateProvider[]) {
    this.providers = providers ?? defaultProviders();
  }

  async usdBob(): Promise<ExchangeRateDto> {
    if (this.cached && Date.now() < this.nextCheck) return this.cached;
    // Varias peticiones a la vez comparten una sola consulta.
    this.inFlight ??= this.refresh().finally(() => (this.inFlight = null));
    if (!this.cached) return this.inFlight;
    // Con un dato guardado no se hace esperar a nadie (una página de la tienda, una
    // compra): se responde con él y se actualiza en segundo plano.
    this.inFlight.catch(() => undefined);
    return this.cached;
  }

  private async refresh(): Promise<ExchangeRateDto> {
    for (const [index, provider] of this.providers.entries()) {
      const preferred = index === 0;
      try {
        const rate = await provider.fetchUsdBob();
        if (rate && rate > 0) {
          const dto: ExchangeRateDto = { base: 'USD', quote: 'BOB', rate, source: provider.source, fetchedAt: new Date(Date.now()).toISOString() };
          this.lastBySource.set(provider.source, dto);
          return this.keep(dto, preferred ? FRESH_MS : RETRY_MS);
        }
        this.logger.warn(`El proveedor ${provider.source} no devolvió un tipo de cambio`);
      } catch (error) {
        this.logger.warn(`El proveedor ${provider.source} falló: ${String(error)}`);
      }
      // Mejor el último dato de la fuente preferida que uno de menor rango.
      const previous = preferred ? this.lastBySource.get(provider.source) : undefined;
      if (previous) return this.keep(previous, RETRY_MS);
    }
    // El manual nunca falla, pero si se quitara, mejor un error claro que un precio inventado.
    throw new Error('No hay tipo de cambio disponible');
  }

  private keep(dto: ExchangeRateDto, ttl: number): ExchangeRateDto {
    this.cached = dto;
    this.nextCheck = Date.now() + ttl;
    return dto;
  }
}

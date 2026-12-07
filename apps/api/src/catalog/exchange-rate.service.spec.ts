import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BcbRateProvider,
  ExchangeRateService,
  ManualRateProvider,
  parseBcbRate,
  type ExchangeRateProvider,
} from './exchange-rate.service';

// Fragmentos reales del HTML del BCB (2026-12-06).
const TCO_PAGE = '<div class="tco-public-label">Última cotización</div><div class="tco-public-value">Bs 12,09/$us</div>';
const HOME_CARD = '<div class="bcb-tco-amount">\n  <span class="bcb-tco-num">12,09</span>\n</div>';

describe('parseBcbRate', () => {
  it('lee la página del TCO y la tarjeta de la portada', () => {
    expect(parseBcbRate(TCO_PAGE)).toBe(12.09);
    expect(parseBcbRate(HOME_CARD)).toBe(12.09);
  });
  it('descarta lo que no es un tipo de cambio creíble', () => {
    expect(parseBcbRate('<p>Página en mantenimiento</p>')).toBeNull();
    expect(parseBcbRate('<span class="bcb-tco-num">3.778,63</span>')).toBeNull();
    expect(parseBcbRate('<span class="bcb-tco-num">-</span>')).toBeNull();
  });
});

describe('BcbRateProvider', () => {
  const page = (body: string, status = 200) => new Response(body, { status });

  it('usa la portada si la página del TCO no trae el dato', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(page('<p>otra cosa</p>')).mockResolvedValueOnce(page(HOME_CARD));
    expect(await new BcbRateProvider(fetcher).fetchUsdBob()).toBe(12.09);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('devuelve null si ninguna página responde bien', async () => {
    const fetcher = vi.fn().mockResolvedValue(page('', 503));
    expect(await new BcbRateProvider(fetcher).fetchUsdBob()).toBeNull();
  });
});

describe('ExchangeRateService', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-07T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  /** Deja terminar la actualización en segundo plano. */
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  /** Un BCB falso al que se le cambia la respuesta. */
  function fakeBcb(rate: number | Error) {
    const state = { rate };
    const provider: ExchangeRateProvider = {
      source: 'bcb',
      fetchUsdBob: vi.fn(async () => {
        if (state.rate instanceof Error) throw state.rate;
        return state.rate;
      }),
    };
    return { provider, state };
  }

  it('usa el BCB y lo guarda 3 horas', async () => {
    const bcb = fakeBcb(12.09);
    const service = new ExchangeRateService([bcb.provider, new ManualRateProvider(6.96)]);
    expect(await service.usdBob()).toMatchObject({ rate: 12.09, source: 'bcb' });
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    bcb.state.rate = 12.2;
    expect((await service.usdBob()).rate).toBe(12.09);
    vi.advanceTimersByTime(60 * 60 * 1000);
    // Pasado el plazo responde con el guardado sin esperar y actualiza detrás.
    expect((await service.usdBob()).rate).toBe(12.09);
    await settle();
    expect((await service.usdBob()).rate).toBe(12.2);
  });

  it('si el BCB cae, sigue con su último valor y no con el manual', async () => {
    const bcb = fakeBcb(12.09);
    const service = new ExchangeRateService([bcb.provider, new ManualRateProvider(6.96)]);
    await service.usdBob();
    vi.advanceTimersByTime(4 * 60 * 60 * 1000);
    bcb.state.rate = new Error('ETIMEDOUT');
    await service.usdBob();
    await settle();
    expect(await service.usdBob()).toMatchObject({ rate: 12.09, source: 'bcb' });
    expect(bcb.provider.fetchUsdBob).toHaveBeenCalledTimes(2);
    // Reintenta a los 15 minutos, no a las 3 horas.
    bcb.state.rate = 12.15;
    vi.advanceTimersByTime(15 * 60 * 1000);
    await service.usdBob();
    await settle();
    expect((await service.usdBob()).rate).toBe(12.15);
  });

  it('sin ningún dato del BCB usa el manual y reintenta pronto', async () => {
    const bcb = fakeBcb(new Error('ENOTFOUND'));
    const service = new ExchangeRateService([bcb.provider, new ManualRateProvider(12)]);
    expect(await service.usdBob()).toMatchObject({ rate: 12, source: 'manual' });
    bcb.state.rate = 12.09;
    vi.advanceTimersByTime(15 * 60 * 1000);
    await service.usdBob();
    await settle();
    expect(await service.usdBob()).toMatchObject({ rate: 12.09, source: 'bcb' });
  });

  it('varias peticiones a la vez hacen una sola consulta', async () => {
    const bcb = fakeBcb(12.09);
    const service = new ExchangeRateService([bcb.provider]);
    await Promise.all([service.usdBob(), service.usdBob(), service.usdBob()]);
    expect(bcb.provider.fetchUsdBob).toHaveBeenCalledTimes(1);
  });
});

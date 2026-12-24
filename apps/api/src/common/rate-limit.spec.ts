import { Controller, Get, HttpCode, Module, Post, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';
import { apiSecurityHeaders, storeSecurityHeaders, trustProxySetting } from '@o-stores/contracts';
import { NoRateLimit, RATE_LIMIT_OPTIONS, RateLimit } from './rate-limit';

// Vitest no compila la sintaxis @decorador: se aplican como funciones, igual que hace tsc.
class DemoController {
  buy() {
    return { ok: true };
  }
  read() {
    return { ok: true };
  }
}
const method = (key: keyof DemoController, ...decorators: MethodDecorator[]) => {
  const descriptor = Object.getOwnPropertyDescriptor(DemoController.prototype, key);
  for (const decorate of decorators) decorate(DemoController.prototype, key, descriptor as PropertyDescriptor);
};
method('buy', Post('compra'), HttpCode(200), RateLimit(3, 10));
method('read', Get('lectura'), NoRateLimit());
UseGuards(ThrottlerGuard)(DemoController);
Controller()(DemoController);

class DemoModule {}
Module({ imports: [ThrottlerModule.forRoot(RATE_LIMIT_OPTIONS)], controllers: [DemoController] })(DemoModule);

describe('límite de peticiones por IP', () => {
  let app: NestExpressApplication;
  let base: string;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(DemoModule, { logger: false });
    app.set('trust proxy', trustProxySetting(''));
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(() => app.close());

  const buy = (ip?: string) =>
    fetch(`${base}/compra`, { method: 'POST', headers: ip ? { 'x-forwarded-for': ip } : {} });

  it('responde 429 con formato ApiError al pasar el límite por minuto', async () => {
    for (let i = 0; i < 3; i++) expect((await buy('200.87.1.1')).status).toBe(200);
    const blocked = await buy('200.87.1.1');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after-minute')).toBeTruthy();
    expect(await blocked.json()).toMatchObject({ statusCode: 429, code: 'rate_limited', message: RATE_LIMIT_OPTIONS.errorMessage });
  });

  it('cuenta aparte cada IP reenviada por un proxy local', async () => {
    expect((await buy('200.87.2.2')).status).toBe(200);
  });

  it('no deja inventarse la IP poniéndola delante en X-Forwarded-For', async () => {
    // Un proxy de confianza añade la IP real al final; la de delante la escribió el cliente.
    for (let i = 0; i < 3; i++) await buy(`10.9.9.${i}, 200.87.3.3`);
    expect((await buy('10.9.9.99, 200.87.3.3')).status).toBe(429);
  });

  it('no limita las rutas marcadas con SkipThrottle', async () => {
    for (let i = 0; i < 40; i++) expect((await fetch(`${base}/lectura`)).status).toBe(200);
  });
});

describe('trustProxySetting', () => {
  it('confía solo en proxies locales por defecto', () => {
    expect(trustProxySetting(undefined)).toBe('loopback');
  });
  it('acepta un número de saltos o una lista de redes', () => {
    expect(trustProxySetting('2')).toBe(2);
    expect(trustProxySetting('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });
  it('rechaza confiar en cualquiera', () => {
    expect(() => trustProxySetting('true')).toThrow();
  });
});

describe('cabeceras de seguridad', () => {
  it('solo obliga a usar https a quien ya entró por https', () => {
    for (const headers of [apiSecurityHeaders, storeSecurityHeaders]) {
      expect(headers(true)).toHaveProperty('Strict-Transport-Security');
      expect(headers(false)).not.toHaveProperty('Strict-Transport-Security');
    }
  });
  it('nadie puede meter la API ni una tienda en un marco de otra web', () => {
    expect(apiSecurityHeaders(true)['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(storeSecurityHeaders(true)['Content-Security-Policy']).toContain("frame-ancestors 'self'");
  });
});

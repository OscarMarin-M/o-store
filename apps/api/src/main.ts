import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { apiSecurityHeaders, trustProxySetting } from '@o-stores/contracts';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { AppModule } from './app/app.module';
import { ApiExceptionFilter } from './common/api-exception.filter';
import { runCli } from './cli';
import { MigrationStatus } from './database/migration-status';

// Nx ya carga .env al usar `nx serve`; esto cubre ejecutar el bundle directo con node.
if (existsSync('.env')) process.loadEnvFile('.env');

async function bootstrap() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    await runCli(args);
    return;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // La IP del cliente sale de X-Forwarded-For solo si la añadió un proxy de confianza.
  app.set('trust proxy', trustProxySetting(process.env['TRUST_PROXY']));
  app.disable('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.set(apiSecurityHeaders(req.secure));
    next();
  });
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  // Todas las respuestas de error salen con el formato ApiError de @o-stores/contracts.
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
  const port = process.env.PORT || 3000;
  await app.listen(port);
  Logger.log(`API en http://localhost:${port}/${globalPrefix}`);
  // Avisa de migraciones sin aplicar (sin esperar: el arranque no depende de ello).
  void app.get(MigrationStatus).warnAtStartup();
}

bootstrap().catch((error) => {
  Logger.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

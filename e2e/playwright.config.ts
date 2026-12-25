import { defineConfig } from '@playwright/test';

/**
 * Pruebas de extremo a extremo contra el entorno de desarrollo (Supabase en la nube).
 * Necesitan los servidores ya abiertos: `npx nx serve admin` (admin + API) y `npx nx serve store-poleras`.
 * Las pruebas que escriben en la base solo corren con E2E_ESCRIBIR=1 (ver README.md).
 */
export default defineConfig({
  testDir: './specs',
  globalSetup: './support/global-setup.ts',
  outputDir: '../tmp/e2e/results',
  // Las pruebas comparten tiendas y cuentas reales: una a la vez evita choques (stock, versiones).
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // Un equipo cargado puede quedarse parado unos 10 s sin que nada esté roto (visto el 2026-12-24).
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // En GitHub, además, cada fallo queda como aviso en la página de la ejecución (se lee sin iniciar sesión).
  reporter: [['list'], ['html', { outputFolder: '../tmp/e2e/report', open: 'never' }], ...(process.env['GITHUB_ACTIONS'] ? [['github'] as const] : [])],
  use: {
    // Un selector que no aparece falla pronto, sin gastar todo el tiempo de la prueba.
    actionTimeout: 25_000,
    // Edge del sistema: no hace falta descargar navegadores.
    channel: 'msedge',
    // Sin buscar un proxy: Windows lo intenta solo y puede retener la primera petición.
    launchOptions: { args: ['--no-proxy-server'] },
    locale: 'es-BO',
    timezoneId: 'America/La_Paz',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'escritorio', use: { viewport: { width: 1366, height: 900 } } },
    { name: 'movil', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, grep: /@movil/ },
  ],
});

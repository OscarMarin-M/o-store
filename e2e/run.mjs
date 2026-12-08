// Ejecuta Playwright con las pruebas que escriben activadas (E2E_ESCRIBIR=1), en cualquier terminal.
// Uso: npm run e2e:escribir -- [argumentos de playwright]
import { spawnSync } from 'node:child_process';

const args = ['playwright', 'test', '-c', 'e2e/playwright.config.ts', ...process.argv.slice(2)];
const result = spawnSync('npx', args, { stdio: 'inherit', shell: true, env: { ...process.env, E2E_ESCRIBIR: '1' } });
process.exit(result.status ?? 1);

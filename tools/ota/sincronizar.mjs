// Copia al motor de Ota (../whatsapp-assistant) los contratos que comparte con O-stores.
// O-stores es el único sitio donde se escriben; en el motor quedan marcados como generados.
//
//   npm run ota:sync     copia lo que haya cambiado
//   npm run ota:check    solo comprueba; sale con error si la copia está vieja
//
// OTA_REPO=<carpeta> si el motor no está al lado de O-stores.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const source = 'libs/shared/contracts/src';
const engine = resolve(root, process.env.OTA_REPO ?? '../whatsapp-assistant');
const target = join(engine, 'src/contracts/ostores');
/** Solo archivos que no importen nada más que zod (el motor no tiene el resto). */
const FILES = ['assistant.ts', 'order-limits.ts'];

const lf = (text) => text.replace(/\r\n/g, '\n');
const check = process.argv.includes('--check');

if (!existsSync(engine)) {
  console.error(`No encuentro el motor de Ota en ${engine} (indica OTA_REPO)`);
  process.exit(1);
}

const stale = [];
for (const name of FILES) {
  const body = lf(readFileSync(join(root, source, name), 'utf8'));
  const foreign = [...body.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]).filter((from) => from !== 'zod');
  if (foreign.length) {
    console.error(`${name} importa ${foreign.join(', ')}: lo compartido con Ota solo puede importar zod`);
    process.exit(1);
  }
  // El motor comprueba esta huella en sus pruebas: detecta si alguien edita la copia a mano.
  const hash = createHash('sha256').update(body).digest('hex');
  const copy = `// GENERADO desde O-stores (${source}/${name}). No editar aquí:\n// se cambia en O-stores y se trae con \`npm run ota:sync\`.\n// sha256 ${hash}\n${body}`;
  const file = join(target, name);
  if (existsSync(file) && lf(readFileSync(file, 'utf8')) === copy) continue;
  stale.push(name);
  if (check) continue;
  mkdirSync(target, { recursive: true });
  writeFileSync(file, copy);
}

if (!stale.length) console.log('Ota tiene los contratos al día');
else if (check) {
  console.error(`La copia de Ota está vieja (${stale.join(', ')}): ejecuta npm run ota:sync`);
  process.exit(1);
} else console.log(`Copiado al motor: ${stale.join(', ')}. Compila y prueba allí: npm run typecheck && npm test`);

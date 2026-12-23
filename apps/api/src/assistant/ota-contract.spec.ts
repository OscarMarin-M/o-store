import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../../..');
const engine = resolve(root, process.env['OTA_REPO'] ?? '../whatsapp-assistant');

describe('contrato con Ota', () => {
  // En GitHub Actions el motor no está al lado: allí se salta.
  it.skipIf(!existsSync(engine))('el motor tiene la misma copia de los contratos (npm run ota:sync)', () => {
    const run = () => execFileSync(process.execPath, ['tools/ota/sincronizar.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    expect(run()).toContain('al día');
  });
});

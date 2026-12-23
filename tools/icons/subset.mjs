/*
 * Recorta la fuente de iconos del admin (Material Symbols, 4 MB) a los que usa el código.
 * Lo ejecuta solo `nx build admin`; en desarrollo se usa la fuente completa, así un icono
 * nuevo se ve al momento y nadie mantiene una lista a mano.
 *
 *   node tools/icons/subset.mjs     escribe dist/icons/admin/{icons.css,icons.woff2}
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as hb from 'harfbuzzjs';
import subsetFont from 'subset-font';

const root = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(import.meta.url);
const SOURCES = ['apps/admin/src', 'libs/shared/contracts/src'];
const OUT = join(root, 'dist/icons/admin');
/** Lo que piden los estilos: relleno en el menú activo, y trazo fino y grande al subir archivos. */
const AXES = { FILL: { min: 0, max: 1 }, wght: { min: 300, max: 400 }, opsz: { min: 20, max: 40 }, GRAD: 0 };

const files = SOURCES.flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.(ts|html)$/.test(f.name) && !f.name.endsWith('.spec.ts'))
    .map((f) => join(f.parentPath, f.name)),
);

/** Palabras que podrían ser un icono: entre comillas o como texto de una etiqueta. */
const words = new Set();
/** Las que seguro lo son, con el archivo donde están: si no existen, es un error de escritura. */
const certain = new Map();
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [, word] of text.matchAll(/['"`]([a-z0-9_]+)(?=['"`])/g)) words.add(word);
  for (const [, word] of text.matchAll(/>\s*([a-z0-9_]+)\s*(?=<)/g)) words.add(word);
  const html = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*|<!--[\s\S]*?-->/g, '');
  for (const [, word] of html.matchAll(/<mat-icon[^>]*>\s*([a-z0-9_]+)\s*<\/mat-icon>/g)) certain.set(word, relative(root, file));
  for (const [, word] of html.matchAll(/<os-[a-z-]+[^>]*?\sicon="([a-z0-9_]+)"/g)) certain.set(word, relative(root, file));
}

const woff2 = readFileSync(require.resolve('material-symbols/material-symbols-outlined.woff2'));
const full = open(await toSfnt(woff2));

// Un icono se escribe con su nombre (la fuente lo une en un solo dibujo) y ese dibujo tiene
// además un código propio: por él se le dice al recortador cuáles conservar.
const codeOf = new Map();
// Copia: la lista vive en la memoria de HarfBuzz, que se mueve al crecer.
for (const code of [...full.face.collectUnicodes()]) {
  if (code >= 0xe000) codeOf.set(full.shape(String.fromCodePoint(code))[0], code);
}
const iconCode = (name) => {
  const glyphs = full.shape(name);
  return glyphs.length === 1 ? codeOf.get(glyphs[0]) : undefined;
};

const unknown = [...certain].filter(([name]) => iconCode(name) === undefined);
if (unknown.length) {
  fail(`Estos iconos no existen en Material Symbols: ${unknown.map(([name, file]) => `${name} (${file})`).join(', ')}`);
}

const icons = [...words, ...certain.keys()].filter((w, i, all) => all.indexOf(w) === i && w.length > 1 && iconCode(w) !== undefined).sort();
const text = 'abcdefghijklmnopqrstuvwxyz0123456789_' + icons.map((name) => String.fromCodePoint(iconCode(name))).join('');
// Sin `noLayoutClosure` las letras arrastran todos los iconos que se escriben con ellas.
const options = { variationAxes: AXES, noLayoutClosure: true };
const result = await subsetFont(woff2, text, { ...options, targetFormat: 'woff2' });

const small = open(await subsetFont(woff2, text, { ...options, targetFormat: 'sfnt' }));
const broken = icons.filter((name) => {
  const glyphs = small.shape(name);
  return glyphs.length !== 1 || glyphs[0] === 0;
});
if (broken.length) fail(`La fuente recortada no dibuja: ${broken.join(', ')}`);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'icons.woff2'), result);
writeFileSync(
  join(OUT, 'icons.css'),
  readFileSync(require.resolve('material-symbols/outlined.css'), 'utf8').replace('./material-symbols-outlined.woff2', './icons.woff2'),
);
console.log(`Iconos del admin: ${icons.length} (${certain.size} escritos a la vista), ${kb(woff2)} -> ${kb(result)}`);

// ---- Ayudas ----

/** La fuente entera sin comprimir, que es lo que lee HarfBuzz. */
async function toSfnt(font) {
  const { convert } = createRequire(require.resolve('subset-font'))('fontverter');
  return convert(font, 'sfnt');
}

function open(sfnt) {
  const face = new hb.Face(new hb.Blob(sfnt.buffer.slice(sfnt.byteOffset, sfnt.byteOffset + sfnt.byteLength)));
  const font = new hb.Font(face);
  return {
    face,
    /** Dibujos con los que se pinta un texto. */
    shape(value) {
      const buffer = new hb.Buffer();
      buffer.addText(value);
      buffer.guessSegmentProperties();
      hb.shape(font, buffer);
      return buffer.getGlyphInfos().map((g) => g.codepoint);
    },
  };
}

function kb(bytes) {
  return `${Math.round(bytes.length / 1024)} KB`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

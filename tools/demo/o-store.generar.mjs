// O-store: logo, icono y fotos de la colección de emblemas sutiles.
// Uso: node ostore.mjs <carpeta de salida>
import { Resvg } from '@resvg/resvg-js';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
mkdirSync(out, { recursive: true });
const font = { loadSystemFonts: false, fontFiles: ['C:/Windows/Fonts/bahnschrift.ttf'], defaultFontFamily: 'Bahnschrift' };
const png = (svg, width) => new Resvg(svg, { font, fitTo: { mode: 'width', value: width } }).render().asPng();

// ---- Marca: un aro con un punto donde iría el corazón ----
const MARK = (color) => `
  <circle cx="50" cy="50" r="34" fill="none" stroke="${color}" stroke-width="9"/>
  <circle cx="62" cy="38" r="7.5" fill="${color}"/>`;
writeFileSync(join(out, 'logo.png'), png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${MARK('#ffffff')}</svg>`, 512));
writeFileSync(
  join(out, 'icon.png'),
  png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" rx="22" fill="#17141c"/><g transform="translate(12 12) scale(0.76)">${MARK('#efe9df')}</g></svg>`, 256),
);

// ---- Prendas ----
const TEE = 'M300 170 Q400 232 500 170 L640 215 L732 382 L626 432 L600 396 L600 905 Q400 928 200 905 L200 396 L174 432 L68 382 L160 215 Z';
const HOODIE = 'M285 205 L150 255 L88 600 L72 822 L162 832 L192 612 L206 470 L206 905 Q400 930 594 905 L594 470 L608 612 L638 832 L728 822 L712 600 L650 255 L515 205 Z';
const HOOD = 'M285 205 Q286 72 400 62 Q514 72 515 205 Q468 262 400 264 Q332 262 285 205 Z';

function garment(kind, fabric, emblem, ink) {
  const dark = parseInt(fabric.slice(1, 3), 16) < 90;
  const stitch = dark ? '#ffffff' : '#000000';
  const extras =
    kind === 'hoodie'
      ? `<path d="${HOOD}" fill="${fabric}"/>
         <path d="${HOOD}" fill="url(#fold)"/>
         <path d="M330 206 Q400 252 470 206 Q440 150 400 148 Q360 150 330 206Z" fill="#000" opacity="0.32"/>
         <path d="M288 690 L512 690 L548 828 L252 828 Z" fill="#000" opacity="0.10"/>
         <path d="M288 690 L512 690" stroke="${stitch}" stroke-opacity="0.12" stroke-width="2" stroke-dasharray="4 4"/>
         <path d="M380 252 L374 420 M420 252 L426 420" stroke="${dark ? '#2b2b2f' : '#d8d3cb'}" stroke-width="5" stroke-linecap="round"/>
         <path d="M206 880 Q400 900 594 880" fill="none" stroke="${stitch}" stroke-opacity="0.10" stroke-width="18"/>
         <path d="M162 812 L72 802 M638 812 L728 802" stroke="${stitch}" stroke-opacity="0.10" stroke-width="14"/>`
      : `<path d="M300 170 Q400 236 500 170" fill="none" stroke="#000" stroke-width="16" opacity="0.22"/>
         <path d="M200 888 Q400 908 600 888" fill="none" stroke="${stitch}" stroke-opacity="0.08" stroke-width="3" stroke-dasharray="5 4"/>`;
  const body = kind === 'hoodie' ? HOODIE : TEE;
  // Emblema pequeño en el pecho izquierdo de quien la lleva (a la derecha en la foto).
  const at = kind === 'hoodie' ? 'translate(468 318) scale(0.62)' : 'translate(470 292) scale(0.62)';
  return `
  <svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
    <defs>
      <radialGradient id="bg" cx="0.5" cy="0.38" r="0.75"><stop offset="0" stop-color="#e4dfd7"/><stop offset="1" stop-color="#c9c2b8"/></radialGradient>
      <linearGradient id="fold" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#000" stop-opacity="0.16"/><stop offset="0.3" stop-color="#000" stop-opacity="0"/>
        <stop offset="0.62" stop-color="#fff" stop-opacity="0.05"/><stop offset="1" stop-color="#000" stop-opacity="0.18"/>
      </linearGradient>
      <filter id="knit" filterUnits="userSpaceOnUse" x="0" y="0" width="800" height="1000">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/>
        <feColorMatrix in="n" type="saturate" values="0" result="g"/>
        <feComponentTransfer in="g"><feFuncA type="table" tableValues="0 0.07"/></feComponentTransfer>
        <feComposite operator="in" in2="SourceGraphic"/>
      </filter>
    </defs>
    <rect width="800" height="1000" fill="url(#bg)"/>
    <ellipse cx="400" cy="938" rx="290" ry="24" fill="#000" opacity="0.14"/>
    <path d="${body}" fill="${fabric}"/>
    ${extras}
    <path d="${body}" fill="url(#fold)"/>
    <path d="${body}" fill="#fff" filter="url(#knit)"/>
    <g transform="${at}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${emblem(ink)}</g>
  </svg>`;
}

// ---- Emblemas: guiños dibujados en una caja de 100×100 ----
const E = {
  anzuelo: (c) => `
    <path d="M12 88 Q40 20 88 14"/>
    <path d="M88 14 L88 62"/>
    <path d="M88 62 Q88 76 78 76 Q70 76 70 68"/>
    <path d="M70 68 L75 64" />
    <circle cx="12" cy="88" r="4" fill="${c}" stroke="none"/>`,
  latido: (c) =>
    [[8, 50, 50], [20, 42, 58], [32, 30, 70], [44, 12, 88], [56, 34, 66], [68, 44, 56], [80, 38, 62], [92, 48, 52]]
      .map(([x, a, b]) => `<path d="M${x} ${a} L${x} ${b}" stroke-width="6"/>`)
      .join(''),
  delreves: (c) => `
    <path d="M10 50 L90 50"/>
    <path d="M26 50 L26 32 L40 20 L54 32 L54 50"/>
    <path d="M70 50 L70 34 M62 38 Q70 18 78 38"/>
    <g opacity="0.4"><path d="M26 50 L26 68 L40 80 L54 68 L54 50"/><path d="M70 50 L70 66 M62 62 Q70 82 78 62"/></g>`,
  noventaynueve: (c) => `
    <rect x="6" y="36" width="88" height="22" rx="11"/>
    <rect x="12" y="42" width="74" height="10" rx="5" fill="${c}" stroke="none"/>
    <text x="50" y="84" text-anchor="middle" font-size="18" fill="${c}" stroke="none" font-family="Bahnschrift" letter-spacing="2">99 %</text>`,
  kitsune: (c) => `
    <path d="M20 20 L34 46 M80 20 L66 46"/>
    <path d="M20 20 L50 38 L80 20 L72 62 L50 86 L28 62 Z"/>
    <path d="M34 56 L44 60 M66 56 L56 60"/>
    <path d="M46 74 L50 78 L54 74"/>`,
  carab: (c) => `
    <rect x="8" y="22" width="84" height="56" rx="6"/>
    <circle cx="34" cy="46" r="9"/><circle cx="66" cy="46" r="9"/>
    <path d="M43 46 L57 46"/>
    <path d="M24 78 L30 64 L70 64 L76 78"/>
    <text x="16" y="36" font-size="11" fill="${c}" stroke="none" font-family="Bahnschrift">B</text>`,
  puntoazul: (c) => `
    <ellipse cx="50" cy="46" rx="40" ry="14" transform="rotate(-18 50 46)"/>
    <circle cx="78" cy="34" r="4.5" fill="${c}" stroke="none"/>
    <text x="50" y="86" text-anchor="middle" font-size="13" fill="${c}" stroke="none" font-family="Bahnschrift" letter-spacing="3">AQUÍ ESTÁS</text>`,
  onigiri: (c) => `
    <path d="M50 12 Q58 12 62 20 L88 70 Q92 82 80 84 L20 84 Q8 82 12 70 L38 20 Q42 12 50 12 Z"/>
    <rect x="34" y="58" width="32" height="26" fill="${c}" stroke="none"/>`,
  ctrlz: (c) => `
    <rect x="4" y="30" width="54" height="40" rx="7"/>
    <rect x="64" y="30" width="32" height="40" rx="7"/>
    <text x="31" y="56" text-anchor="middle" font-size="16" fill="${c}" stroke="none" font-family="Bahnschrift">Ctrl</text>
    <text x="80" y="57" text-anchor="middle" font-size="18" fill="${c}" stroke="none" font-family="Bahnschrift">Z</text>`,
};

/** Recorte por desplazamiento (resvg falla con un viewBox desplazado y filtros). */
function crop(svg, x, y) {
  const inner = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
  // El filtro solo sobre la zona visible: ampliado, el de la prenda entera no cabe en memoria.
  const defs = inner
    .slice(inner.indexOf('<defs>'), inner.indexOf('</defs>') + 7)
    .replace('x="0" y="0" width="800" height="1000"', `x="${x}" y="${y}" width="136" height="170"`);
  const rest = inner.slice(inner.indexOf('</defs>') + 7);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="136" height="170" viewBox="0 0 136 170">${defs}<g transform="translate(${-x} ${-y})">${rest}</g></svg>`;
}

const SHOTS = [
  ['anzuelo', 'hoodie', '#1d1d20', E.anzuelo, '#f4f1ea'],
  ['latido', 'tee', '#1c1c1f', E.latido, '#f4f1ea'],
  ['del-reves', 'hoodie', '#1d1d20', E.delreves, '#f4f1ea'],
  ['noventa-y-nueve', 'tee', '#f3f1ec', E.noventaynueve, '#1d1d20'],
  ['kitsune', 'hoodie', '#9fa1a8', E.kitsune, '#1d1d20'],
  ['cara-b', 'tee', '#1c1c1f', E.carab, '#f4f1ea'],
  ['punto-azul', 'hoodie', '#1f2944', E.puntoazul, '#f4f1ea'],
  ['onigiri', 'tee', '#e6dccb', E.onigiri, '#1d1d20'],
  ['ctrl-z', 'tee', '#1c1c1f', E.ctrlz, '#f4f1ea'],
];

const details = [];
const fulls = [];
for (const [name, kind, fabric, emblem, ink] of SHOTS) {
  const svg = garment(kind, fabric, emblem, ink);
  fulls.push([name, svg.replace('width="800" height="1000"', 'width="720" height="900"')]);
  // Primer plano del emblema: lo que el cliente quiere ver de cerca.
  const [x, y] = kind === 'hoodie' ? [430, 268] : [432, 242];
  details.push([name, svg.replace('width="800" height="1000" viewBox="0 0 800 1000"', `width="720" height="900" viewBox="${x} ${y} 136 170"`)]);
  console.log(name);
}

// Primeros planos con Edge (resvg falla con estos recortes ampliados).
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
const page = await browser.newPage({ viewport: { width: 720, height: 900 }, deviceScaleFactor: 1.25 });
for (const [list, suffix] of [[fulls, ''], [details, '-detalle']]) {
  for (const [name, svg] of list) {
    await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
    await page.locator('svg').screenshot({ path: join(out, `${name}${suffix}.jpg`), type: 'jpeg', quality: 86 });
  }
}
console.log('fotos', fulls.length * 2);
await browser.close();

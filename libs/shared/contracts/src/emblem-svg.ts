// Saneado de emblemas SVG (sin zod: lo usan la API y el admin). Un emblema es
// contenido SVG en una caja de 100×100. El SVG puede llevar scripts, enlaces e
// imágenes externas; aquí se reconstruye desde cero con una lista blanca de
// elementos y atributos. Los colores en hexadecimal se conservan (paleta propia
// del emblema); cualquier otro valor pasa a `currentColor`, la «tinta» que se
// elige en el admin según la tela. El negro puro (#000, #000000) también cuenta
// como tinta: es el color por defecto de los emblemas de una tinta y de Inkscape.

const SHAPES = new Set(['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect']);
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i;
const NUMERIC = new Set([
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height',
  'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit', 'stroke-dashoffset',
]);
const ENUMS: Record<string, readonly string[]> = {
  'stroke-linecap': ['butt', 'round', 'square'],
  'stroke-linejoin': ['miter', 'round', 'bevel'],
  'fill-rule': ['nonzero', 'evenodd'],
  'clip-rule': ['nonzero', 'evenodd'],
};
const PATTERNS: Record<string, RegExp> = {
  d: /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]{1,20000}$/,
  points: /^[0-9eE.,\s+-]{1,8000}$/,
  'stroke-dasharray': /^[0-9.,\s]{1,80}$/,
  transform: /^((translate|scale|rotate|matrix|skewX|skewY)\([0-9eE.,\s+-]*\)\s*,?\s*)+$/,
};
const MAX_ELEMENTS = 400;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Devuelve el contenido del emblema reconstruido (sin la etiqueta `<svg>`), o
 * null si no queda nada que dibujar. Acepta un `<svg>` completo o solo su interior.
 */
export function sanitizeEmblemSvg(raw: string): string | null {
  const source = raw.length > 120_000 ? '' : raw;
  const out: string[] = [];
  const open: string[] = [];
  let shapes = 0;
  let elements = 0;
  const tag = /<\s*(\/)?\s*([a-zA-Z]+)((?:\s+[a-zA-Z][a-zA-Z0-9:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?\s*>/g;
  for (const m of source.matchAll(tag)) {
    const [, closing, rawName, attrs, selfClosing] = m;
    const name = rawName.toLowerCase();
    if (name === 'svg') continue;
    if (name === 'g') {
      if (closing) {
        if (open.length) out.push(open.pop() as string);
        continue;
      }
      if (selfClosing) continue;
      if (++elements > MAX_ELEMENTS) break;
      out.push(`<g${cleanAttributes(attrs)}>`);
      open.push('</g>');
      continue;
    }
    if (!SHAPES.has(name) || closing) continue;
    if (++elements > MAX_ELEMENTS) break;
    out.push(`<${name}${cleanAttributes(attrs)}/>`);
    shapes++;
  }
  while (open.length) out.push(open.pop() as string);
  return shapes ? out.join('') : null;
}

/**
 * El `<svg>` completo de un emblema saneado, con su color. Con `background`, lo
 * pinta sobre ese color con un margen alrededor (vista previa sobre la tela).
 */
export function emblemDocument(inner: string, color = '#000000', background?: string, size = 100): string {
  const box = background ? '-14 -14 128 128' : '0 0 100 100';
  const bg = background && /^#[0-9a-f]{3,8}$/i.test(background) ? `<rect x="-14" y="-14" width="128" height="128" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}">${bg}<g color="${color}" fill="currentColor">${inner}</g></svg>`;
}

function cleanAttributes(attrs: string): string {
  const kept: string[] = [];
  for (const [, rawKey, , dq, sq] of attrs.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const key = rawKey.toLowerCase();
    const value = (dq ?? sq ?? '').trim();
    if (key === 'fill' || key === 'stroke') {
      const hex = value.toLowerCase();
      const color =
        value === 'none' || value === 'transparent'
          ? 'none'
          : HEX.test(hex) && hex !== '#000' && hex !== '#000000'
            ? hex
            : 'currentColor';
      kept.push(`${key}="${color}"`);
    } else if (NUMERIC.has(key)) {
      if (NUMBER.test(value)) kept.push(`${key}="${value}"`);
    } else if (ENUMS[key]) {
      if (ENUMS[key].includes(value)) kept.push(`${key}="${value}"`);
    } else if (PATTERNS[key]?.test(value)) {
      kept.push(`${key}="${value}"`);
    }
  }
  return kept.length ? ' ' + kept.join(' ') : '';
}

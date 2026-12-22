// Ilustraciones de prendas con un emblema en el pecho izquierdo. Sin zod ni
// dependencias: lo usan el admin (vista previa y fotos del producto), la API y
// las herramientas de demo. Todo es SVG de 800×1000 con fondo de estudio.

/** Prendas que se saben dibujar (coinciden con `garment` del módulo apparel). */
export const DRAWN_GARMENTS = ['tshirt', 'sweatshirt', 'hoodie'] as const;
export type DrawnGarment = (typeof DRAWN_GARMENTS)[number];

export const DRAWN_GARMENT_LABELS: Record<DrawnGarment, string> = {
  tshirt: 'Polera',
  sweatshirt: 'Sudadera sin capucha',
  hoodie: 'Sudadera con capucha',
};

export interface GarmentOptions {
  kind: DrawnGarment;
  /** Hombros caídos, cuerpo más ancho y largo, mangas más largas. */
  oversize?: boolean;
  /** Bolsillo canguro (solo sudaderas). */
  pocket?: boolean;
  /** Color de la tela, #rrggbb. */
  fabric: string;
  /** Color del emblema, #rrggbb. */
  ink: string;
  /** Contenido SVG del emblema en una caja de 100×100 (ya saneado). */
  emblem: string;
  /** Tamaño del emblema en la prenda: 1 = unos 9 cm de ancho. */
  emblemScale?: number;
}

/** Centro del emblema en la ilustración (pecho izquierdo de quien la lleva). */
export function emblemCenter(o: Pick<GarmentOptions, 'kind' | 'oversize'>): { x: number; y: number } {
  const g = geometry(o.kind, !!o.oversize);
  return { x: 400 + g.body * 0.47, y: g.shoulderY + (o.kind === 'hoodie' ? 150 : 118) };
}

/**
 * Caja cuadrada del emblema en la ilustración (coordenadas de 800×1000). Sirve
 * para superponer un emblema en imagen (PNG) sobre la prenda dibujada.
 */
export function emblemBox(o: Pick<GarmentOptions, 'kind' | 'oversize' | 'emblemScale'>): { x: number; y: number; size: number } {
  const c = emblemCenter(o);
  const size = 100 * 0.78 * (o.emblemScale ?? 1);
  return { x: c.x - size / 2, y: c.y - size / 2, size };
}

/** Recorte de primer plano (viewBox) alrededor del emblema, en proporción 4:5. */
export function detailViewBox(o: Pick<GarmentOptions, 'kind' | 'oversize'>): string {
  const c = emblemCenter(o);
  return `${Math.round(c.x - 76)} ${Math.round(c.y - 95)} 152 190`;
}

/** SVG completo de la prenda. `viewBox` permite pedir el primer plano. */
export function garmentSvg(o: GarmentOptions, viewBox = '0 0 800 1000', size = { width: 800, height: 1000 }): string {
  const g = geometry(o.kind, !!o.oversize);
  const outline = outlinePath(g, o.kind !== 'tshirt');
  const dark = luminance(o.fabric) < 0.35;
  const shade = mix(o.fabric, '#000000', dark ? 0.35 : 0.14);
  const light = dark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.22)';
  const thread = dark ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)';
  const rib = mix(o.fabric, dark ? '#ffffff' : '#000000', 0.06);
  const c = emblemCenter(o);
  const s = emblemBox(o).size / 100;
  // Ids propios: varias ilustraciones en la misma página no comparten recortes.
  const id = `g${++drawings}`;
  const hoodShift = g.neckY - 160;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="${viewBox}">
  <defs>
    <radialGradient id="${id}-studio" cx="0.5" cy="0.36" r="0.8">
      <stop offset="0" stop-color="#e6e1d9"/><stop offset="1" stop-color="#c7c0b5"/>
    </radialGradient>
    <linearGradient id="${id}-volume" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity="0.24"/>
      <stop offset="0.16" stop-color="#000" stop-opacity="0.02"/>
      <stop offset="0.42" stop-color="#fff" stop-opacity="0.06"/>
      <stop offset="0.6" stop-color="#fff" stop-opacity="0.02"/>
      <stop offset="0.86" stop-color="#000" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.26"/>
    </linearGradient>
    <linearGradient id="${id}-drop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/>
    </linearGradient>
    <filter id="${id}-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
    <filter id="${id}-knit" filterUnits="userSpaceOnUse" x="0" y="0" width="800" height="1000">
      <feTurbulence type="fractalNoise" baseFrequency="1.1 0.55" numOctaves="2" seed="11" result="n"/>
      <feColorMatrix in="n" type="saturate" values="0" result="g"/>
      <feComponentTransfer in="g"><feFuncA type="table" tableValues="0 0.08"/></feComponentTransfer>
      <feComposite operator="in" in2="SourceGraphic"/>
    </filter>
    <clipPath id="${id}-cloth"><path d="${outline}"/></clipPath>
  </defs>
  <rect x="-200" y="-200" width="1200" height="1400" fill="url(#${id}-studio)"/>
  <ellipse cx="400" cy="${g.hemY + 34}" rx="${g.body + 90}" ry="22" fill="#000" opacity="0.16" filter="url(#${id}-soft)"/>
  ${o.kind === 'hoodie' ? `<g transform="translate(0 ${hoodShift})">${hoodBack(o.fabric, shade)}</g>` : backNeck(g, shade)}
  <path d="${outline}" fill="${o.fabric}"/>
  <g clip-path="url(#${id}-cloth)">
    ${folds(g, o.kind !== 'tshirt', shade, light).split('url(#soft)').join(`url(#${id}-soft)`)}
    ${seams(g, o.kind, thread, rib)}
    ${o.pocket && o.kind !== 'tshirt' ? pocket(g, shade, thread) : ''}
    <rect width="800" height="1000" fill="url(#${id}-volume)"/>
    <rect y="${g.shoulderY}" width="800" height="${g.hemY - g.shoulderY}" fill="url(#${id}-drop)"/>
    <rect width="800" height="1000" fill="#fff" filter="url(#${id}-knit)"/>
    <g color="${o.ink}" fill="currentColor" stroke="none" transform="translate(${c.x - 50 * s} ${c.y - 50 * s}) scale(${s})" opacity="0.96">${o.emblem}</g>
  </g>
  ${o.kind === 'hoodie' ? `<g transform="translate(0 ${hoodShift})">${hoodFront(o.fabric, shade, thread)}</g>` : collar(g, rib, shade, thread)}
</svg>`;
}

let drawings = 0;

// ---- Geometría ----

interface Geometry {
  neck: number;
  neckY: number;
  shoulder: number;
  shoulderY: number;
  body: number;
  armpitY: number;
  hemY: number;
  /** Manga corta: punta exterior e interior del bajo. */
  sleeveOut: [number, number];
  sleeveIn: [number, number];
  cuffY: number;
}

function geometry(kind: DrawnGarment, oversize: boolean): Geometry {
  const hood = kind === 'hoodie';
  // Proporciones de prenda real: pecho ≈ 0,65 del largo (oversize, más ancha y con hombro caído).
  const base: Geometry = oversize
    ? {
        neck: hood ? 92 : 74,
        neckY: 196,
        shoulder: 214,
        shoulderY: 252,
        body: 232,
        armpitY: 416,
        hemY: 826,
        sleeveOut: [716, 468],
        sleeveIn: [652, 500],
        cuffY: 800,
      }
    : {
        neck: hood ? 90 : 70,
        neckY: 196,
        shoulder: 176,
        shoulderY: 228,
        body: 196,
        armpitY: 356,
        hemY: 800,
        sleeveOut: [690, 362],
        sleeveIn: [636, 408],
        cuffY: 770,
      };
  return base;
}

/** Contorno: hombros, mangas (cortas o largas) y cuerpo; simétrico. */
function outlinePath(g: Geometry, longSleeves: boolean): string {
  const r = (x: number) => 400 + x;
  const l = (x: number) => 400 - x;
  const neckDip = g.neckY + 52;
  const right: string[] = [];
  const left: string[] = [];
  if (longSleeves) {
    const cuffOut = g.body + 92;
    const cuffIn = g.body + 22;
    right.push(
      `C ${r(g.shoulder + 52)} ${g.shoulderY + 40} ${r(cuffOut - 14)} ${g.shoulderY + 260} ${r(cuffOut)} ${g.cuffY - 40}`,
      `L ${r(cuffOut + 2)} ${g.cuffY}`,
      `Q ${r((cuffOut + cuffIn) / 2)} ${g.cuffY + 10} ${r(cuffIn)} ${g.cuffY + 4}`,
      `L ${r(cuffIn - 2)} ${g.cuffY - 40}`,
      `C ${r(cuffIn - 6)} ${g.armpitY + 260} ${r(g.body + 6)} ${g.armpitY + 90} ${r(g.body)} ${g.armpitY}`,
    );
    left.push(
      `C ${l(g.body + 6)} ${g.armpitY + 90} ${l(cuffIn - 6)} ${g.armpitY + 260} ${l(cuffIn - 2)} ${g.cuffY - 40}`,
      `L ${l(cuffIn)} ${g.cuffY + 4}`,
      `Q ${l((cuffOut + cuffIn) / 2)} ${g.cuffY + 10} ${l(cuffOut + 2)} ${g.cuffY}`,
      `L ${l(cuffOut)} ${g.cuffY - 40}`,
      `C ${l(cuffOut - 14)} ${g.shoulderY + 260} ${l(g.shoulder + 52)} ${g.shoulderY + 40} ${l(g.shoulder)} ${g.shoulderY}`,
    );
  } else {
    const [ox, oy] = g.sleeveOut;
    const [ix, iy] = g.sleeveIn;
    right.push(
      `Q ${r(g.shoulder + 70)} ${g.shoulderY + 30} ${ox} ${oy}`,
      `Q ${(ox + ix) / 2 + 2} ${(oy + iy) / 2 + 8} ${ix} ${iy}`,
      `Q ${r(g.body + 8)} ${g.armpitY + 10} ${r(g.body)} ${g.armpitY}`,
    );
    left.push(
      `Q ${l(g.body + 8)} ${g.armpitY + 10} ${800 - ix} ${iy}`,
      `Q ${800 - ((ox + ix) / 2 + 2)} ${(oy + iy) / 2 + 8} ${800 - ox} ${oy}`,
      `Q ${l(g.shoulder + 70)} ${g.shoulderY + 30} ${l(g.shoulder)} ${g.shoulderY}`,
    );
  }
  return [
    `M ${l(g.neck)} ${g.neckY}`,
    `C ${l(g.neck - 10)} ${neckDip - 6} ${r(g.neck - 10)} ${neckDip - 6} ${r(g.neck)} ${g.neckY}`,
    `Q ${r((g.neck + g.shoulder) / 2)} ${g.neckY + 14} ${r(g.shoulder)} ${g.shoulderY}`,
    ...right,
    // El costado cae casi recto y el bajo se curva apenas.
    `C ${r(g.body + 4)} ${g.armpitY + 200} ${r(g.body - 2)} ${g.hemY - 200} ${r(g.body + 2)} ${g.hemY}`,
    `Q 400 ${g.hemY + 16} ${l(g.body + 2)} ${g.hemY}`,
    `C ${l(g.body - 2)} ${g.hemY - 200} ${l(g.body + 4)} ${g.armpitY + 200} ${l(g.body)} ${g.armpitY}`,
    ...left,
    `Q ${l((g.neck + g.shoulder) / 2)} ${g.neckY + 14} ${l(g.neck)} ${g.neckY}`,
    'Z',
  ].join(' ');
}

// ---- Detalles ----

/** Interior de la espalda que asoma por el cuello. */
function backNeck(g: Geometry, shade: string): string {
  return `<path d="M ${400 - g.neck} ${g.neckY} Q 400 ${g.neckY - 22} ${400 + g.neck} ${g.neckY} L ${400 + g.neck - 8} ${g.neckY + 30} Q 400 ${g.neckY + 40} ${400 - g.neck + 8} ${g.neckY + 30} Z" fill="${shade}"/>`;
}

/** Cuello redondo acanalado. */
function collar(g: Geometry, rib: string, shade: string, thread: string): string {
  const dip = g.neckY + 52;
  const curve = `M ${400 - g.neck} ${g.neckY} C ${400 - g.neck + 10} ${dip - 6} ${400 + g.neck - 10} ${dip - 6} ${400 + g.neck} ${g.neckY}`;
  const inner = `M ${400 - g.neck + 14} ${g.neckY + 4} C ${400 - g.neck + 22} ${dip - 22} ${400 + g.neck - 22} ${dip - 22} ${400 + g.neck - 14} ${g.neckY + 4}`;
  // Extremos rectos: los redondos asomaban como bolitas por encima del hombro.
  return `<path d="${curve}" fill="none" stroke="${shade}" stroke-width="22" stroke-linecap="butt" opacity="0.5"/>
  <path d="${curve}" fill="none" stroke="${rib}" stroke-width="17" stroke-linecap="butt"/>
  <path d="${curve}" fill="none" stroke="${thread}" stroke-width="15" stroke-dasharray="1.4 3.2"/>
  <path d="${inner}" fill="none" stroke="${thread}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
}

/** Capucha caída sobre la espalda (detrás del cuerpo). */
function hoodBack(fabric: string, shade: string): string {
  return `<path d="M 286 222 Q 276 84 400 72 Q 524 84 514 222 Z" fill="${fabric}"/>
  <path d="M 286 222 Q 276 84 400 72 Q 524 84 514 222 Z" fill="${shade}" opacity="0.3"/>`;
}

/** Borde de la capucha, abertura y cordones (delante del cuerpo). */
function hoodFront(fabric: string, shade: string, thread: string): string {
  return `<path d="M 300 206 Q 300 98 400 92 Q 500 98 500 206 Q 462 268 400 272 Q 338 268 300 206 Z" fill="${fabric}"/>
  <path d="M 300 206 Q 300 98 400 92 Q 500 98 500 206" fill="none" stroke="${shade}" stroke-width="6" opacity="0.4"/>
  <path d="M 330 210 Q 334 134 400 128 Q 466 134 470 210 Q 440 248 400 250 Q 360 248 330 210 Z" fill="${shade}"/>
  <path d="M 344 206 Q 350 150 400 146 Q 450 150 456 206 Q 432 236 400 238 Q 368 236 344 206 Z" fill="#000" opacity="0.14"/>
  <path d="M 318 214 Q 362 266 400 266 Q 438 266 482 214" fill="none" stroke="${thread}" stroke-width="1.6" stroke-dasharray="4 3"/>
  <path d="M 378 262 C 376 320 372 370 370 430" fill="none" stroke="${shade}" stroke-width="7" stroke-linecap="round"/>
  <path d="M 422 262 C 424 320 430 372 432 436" fill="none" stroke="${shade}" stroke-width="7" stroke-linecap="round"/>
  <path d="M 370 430 L 369 448 M 432 436 L 433 454" stroke="#8d8a86" stroke-width="8" stroke-linecap="round"/>
  <circle cx="378" cy="262" r="5" fill="#000" opacity="0.35"/><circle cx="422" cy="262" r="5" fill="#000" opacity="0.35"/>`;
}

/** Pliegues suaves: axilas, costados, codos y caída del bajo. */
function folds(g: Geometry, longSleeves: boolean, shade: string, light: string): string {
  const r = (x: number) => 400 + x;
  const l = (x: number) => 400 - x;
  const lines = [
    `M ${r(g.body - 18)} ${g.armpitY + 10} Q ${r(g.body - 70)} ${g.armpitY + 70} ${r(g.body - 110)} ${g.armpitY + 90}`,
    `M ${l(g.body - 18)} ${g.armpitY + 10} Q ${l(g.body - 70)} ${g.armpitY + 70} ${l(g.body - 110)} ${g.armpitY + 90}`,
    // Caída del bajo: cortos e inclinados. Largos y casi simétricos parecían las
    // aberturas de un bolsillo canguro en las sudaderas sin bolsillo.
    `M ${r(64)} ${g.hemY - 6} Q ${r(74)} ${g.hemY - 60} ${r(92)} ${g.hemY - 118}`,
    `M ${l(118)} ${g.hemY - 6} Q ${l(124)} ${g.hemY - 48} ${l(140)} ${g.hemY - 92}`,
  ];
  if (longSleeves) {
    const mid = (g.armpitY + g.cuffY) / 2;
    lines.push(
      `M ${r(g.body + 30)} ${mid - 20} Q ${r(g.body + 56)} ${mid} ${r(g.body + 82)} ${mid - 30}`,
      `M ${l(g.body + 30)} ${mid - 20} Q ${l(g.body + 56)} ${mid} ${l(g.body + 82)} ${mid - 30}`,
      `M ${r(g.body + 28)} ${g.cuffY - 90} Q ${r(g.body + 58)} ${g.cuffY - 74} ${r(g.body + 86)} ${g.cuffY - 96}`,
      `M ${l(g.body + 28)} ${g.cuffY - 90} Q ${l(g.body + 58)} ${g.cuffY - 74} ${l(g.body + 86)} ${g.cuffY - 96}`,
    );
  }
  const d = lines.join(' ');
  return `<path d="${d}" fill="none" stroke="${shade}" stroke-width="16" stroke-linecap="round" opacity="0.55" filter="url(#soft)"/>
  <path d="${d}" fill="none" stroke="${light}" stroke-width="6" stroke-linecap="round" transform="translate(-6 -4)" filter="url(#soft)"/>`;
}

/** Costuras: hombros, sisas, bajo y puños (acanalados en sudaderas). */
function seams(g: Geometry, kind: DrawnGarment, thread: string, rib: string): string {
  const r = (x: number) => 400 + x;
  const l = (x: number) => 400 - x;
  const out: string[] = [];
  // Sisa: de la punta del hombro a la axila.
  for (const side of [r, l]) {
    out.push(
      `<path d="M ${side(g.shoulder)} ${g.shoulderY} Q ${side(g.shoulder - 14)} ${(g.shoulderY + g.armpitY) / 2} ${side(g.body)} ${g.armpitY}" fill="none" stroke="${thread}" stroke-width="1.6" stroke-dasharray="4 3"/>`,
    );
  }
  if (kind === 'tshirt') {
    const [ox, oy] = g.sleeveOut;
    const [ix, iy] = g.sleeveIn;
    out.push(
      `<path d="M ${ox - 8} ${oy - 10} L ${ix - 10} ${iy - 12} M ${800 - ox + 8} ${oy - 10} L ${800 - ix + 10} ${iy - 12}" stroke="${thread}" stroke-width="1.6" stroke-dasharray="4 3"/>`,
      `<path d="M ${l(g.body + 10)} ${g.hemY - 18} Q 400 ${g.hemY - 4} ${r(g.body + 10)} ${g.hemY - 18}" fill="none" stroke="${thread}" stroke-width="1.6" stroke-dasharray="4 3"/>`,
    );
  } else {
    // Pretina y puños de punto acanalado.
    out.push(
      `<path d="M ${l(g.body + 10)} ${g.hemY - 22} Q 400 ${g.hemY - 6} ${r(g.body + 10)} ${g.hemY - 22}" fill="none" stroke="${rib}" stroke-width="44"/>`,
      `<path d="M ${l(g.body + 10)} ${g.hemY - 22} Q 400 ${g.hemY - 6} ${r(g.body + 10)} ${g.hemY - 22}" fill="none" stroke="${thread}" stroke-width="42" stroke-dasharray="1.4 3.4"/>`,
      `<path d="M ${l(g.body + 10)} ${g.hemY - 44} Q 400 ${g.hemY - 28} ${r(g.body + 10)} ${g.hemY - 44}" fill="none" stroke="${thread}" stroke-width="2"/>`,
    );
    for (const side of [r, l]) {
      const a = side(g.body + 20);
      const b = side(g.body + 96);
      out.push(
        `<path d="M ${a} ${g.cuffY - 18} L ${b} ${g.cuffY - 22}" stroke="${rib}" stroke-width="40"/>`,
        `<path d="M ${a} ${g.cuffY - 18} L ${b} ${g.cuffY - 22}" stroke="${thread}" stroke-width="38" stroke-dasharray="1.4 3.4"/>`,
        `<path d="M ${a} ${g.cuffY - 40} L ${b} ${g.cuffY - 44}" stroke="${thread}" stroke-width="2"/>`,
      );
    }
  }
  return out.join('\n    ');
}

/** Bolsillo canguro con aberturas curvas a los lados. */
function pocket(g: Geometry, shade: string, thread: string): string {
  const top = g.hemY - 250;
  const bottom = g.hemY - 48;
  const half = Math.min(140, g.body - 46);
  const d = `M ${400 - half + 40} ${top} L ${400 + half - 40} ${top} Q ${400 + half - 6} ${top + 70} ${400 + half} ${bottom} L ${400 - half} ${bottom} Q ${400 - half + 6} ${top + 70} ${400 - half + 40} ${top} Z`;
  return `<path d="${d}" fill="${shade}" opacity="0.22"/>
    <path d="${d}" fill="none" stroke="${thread}" stroke-width="1.8" stroke-dasharray="4 3"/>
    <path d="M ${400 - half + 40} ${top} Q ${400 - half + 6} ${top + 70} ${400 - half} ${bottom}" fill="none" stroke="#000" stroke-opacity="0.3" stroke-width="5"/>
    <path d="M ${400 + half - 40} ${top} Q ${400 + half - 6} ${top + 70} ${400 + half} ${bottom}" fill="none" stroke="#000" stroke-opacity="0.3" stroke-width="5"/>`;
}

// ---- Color ----

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Telas habituales con la tinta que mejor contrasta. El nombre es el valor de la
 * opción «Color» de los productos creados desde un emblema, y la tienda lo usa
 * para pintar la muestra de color.
 */
export const GARMENT_FABRICS = [
  { name: 'Negro', fabric: '#1c1c1f', ink: '#f4f1ea' },
  { name: 'Hueso', fabric: '#efece6', ink: '#1d1d20' },
  { name: 'Gris jaspeado', fabric: '#9fa1a8', ink: '#1d1d20' },
  { name: 'Azul noche', fabric: '#1f2944', ink: '#f4f1ea' },
  { name: 'Crema', fabric: '#e6dccb', ink: '#1d1d20' },
  { name: 'Oliva', fabric: '#4a4f3a', ink: '#efe9df' },
] as const;

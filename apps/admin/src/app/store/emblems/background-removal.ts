/**
 * Quitar el fondo pintado de un emblema (JPG o PNG sin transparencia), en el
 * navegador. Pensado para lo que devuelven las IA de imágenes: formas planas sobre
 * un fondo liso (blanco, amarillo…) o el patrón de cuadritos que simula
 * transparencia. No sirve para fondos con degradado o textura: ahí no se detecta
 * un fondo y se avisa.
 *
 * Funciones puras sobre píxeles RGBA (como ImageData), para poder probarlas.
 */

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type Rgb = [number, number, number];

/** Fondo detectado: sus colores y hasta qué distancia RGB un píxel cuenta como fondo. */
export interface Background {
  colors: Rgb[];
  tolerance: number;
}

/** Para agrupar los colores del borde. El margen final se ajusta al ruido real del fondo. */
const TOLERANCE = 48;
/**
 * Margen de fondo: el ruido medido en el borde (JPG, degradados leves) más un poco,
 * entre estos límites. Fijo y grande borraba tintas claras: el hueso (#EFE9DF) está a
 * 42 del blanco.
 */
const MIN_TOLERANCE = 12;
const MAX_TOLERANCE = 36;
/**
 * El fondo seguro (margen estricto) se extiende por píxeles vecinos algo más
 * distintos (ruido interior, pasos estrechos), hasta este tope: el hueso queda fuera.
 */
const GROW_FACTOR = 2.5;
const MAX_GROW = 38;
/** Ancho (px) de la franja de contorno junto al fondo: el antialias de estas imágenes ocupa 2 o 3 px. */
const EDGE_BAND = 3;
/** Ancho (px) donde se suprime el derrame de un fondo croma (la IA lo deja hasta 4–5 px dentro). */
const SPILL_BAND = 6;
/** Parte del borde de la imagen que deben cubrir los colores de fondo para fiarse. */
const MIN_BORDER_SHARE = 0.8;

/** ¿Ya trae transparencia? (más del 0,5 % de píxeles no opacos). */
export function hasTransparency({ data }: Pixels): boolean {
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) clear++;
  return clear > (data.length / 4) * 0.005;
}

/**
 * Colores del fondo, leídos en el borde de la imagen: uno (fondo liso) o dos (los
 * cuadritos). null si el borde no es de uno o dos colores dominantes.
 */
export function detectBackground({ data, width, height }: Pixels): Background | null {
  // Colores agrupados en cubos de 16 niveles por canal, con su media real.
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  const visit = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n++;
    bucket.r += data[i];
    bucket.g += data[i + 1];
    bucket.b += data[i + 2];
    buckets.set(key, bucket);
    total++;
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(0, y);
    visit(width - 1, y);
  }
  const ranked = [...buckets.values()].map((b) => ({ n: b.n, color: [b.r / b.n, b.g / b.n, b.b / b.n] as Rgb })).sort((a, b) => b.n - a.n);
  if (!ranked.length) return null;
  const colors: Rgb[] = [ranked[0].color];
  // Un segundo color solo si son los cuadritos de «transparencia» (dos grises claros
  // que se reparten el borde). Así un emblema que toca el borde no se toma por fondo.
  const second = ranked.find((b) => distance(b.color, colors[0]) > TOLERANCE);
  if (second && second.n >= total * 0.2 && isLightGray(colors[0]) && isLightGray(second.color)) colors.push(second.color);
  // Los cubos parten colores casi iguales: se suman los vecinos de los elegidos.
  const covered = ranked.reduce((sum, b) => (colors.some((bg) => distance(b.color, bg) <= TOLERANCE) ? sum + b.n : sum), 0);
  if (covered < total * MIN_BORDER_SHARE) return null;
  // Ruido del fondo: cuánto se alejan del color de fondo los píxeles del borde que lo son.
  const noise: number[] = [];
  for (let p = 0; p < width * height; p++) {
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0 && x < width - 1 && y > 0 && y < height - 1) continue;
    const i = p * 4;
    const d = backgroundDistance(data[i], data[i + 1], data[i + 2], colors);
    if (d <= TOLERANCE) noise.push(d);
  }
  noise.sort((a, b) => a - b);
  const p98 = noise[Math.floor(noise.length * 0.98)] ?? 0;
  return { colors, tolerance: Math.min(MAX_TOLERANCE, Math.max(MIN_TOLERANCE, p98 + 8)) };
}

/**
 * Vuelve transparente el fondo: lo que toca el borde de la imagen y es del color
 * del fondo (y, con `holes`, también los huecos interiores de ese color). Los
 * píxeles de transición junto al fondo quedan semitransparentes y se les quita el
 * tinte del fondo, para que no quede un halo. Devuelve píxeles nuevos.
 */
export function removeBackground(source: Pixels, { colors: background, tolerance }: Background, options: { holes?: boolean } = {}): Pixels {
  const { width, height } = source;
  const data = new Uint8ClampedArray(source.data);
  const count = width * height;
  // Distancia de cada píxel al color de fondo más cercano, y cuál es.
  const dist = new Float32Array(count);
  const nearest = new Uint8Array(count);
  for (let p = 0; p < count; p++) {
    const i = p * 4;
    dist[p] = backgroundDistance(data[i], data[i + 1], data[i + 2], background);
    if (background.length > 1) {
      const [a, b] = background;
      const da = Math.hypot(data[i] - a[0], data[i + 1] - a[1], data[i + 2] - a[2]);
      const db = Math.hypot(data[i] - b[0], data[i + 1] - b[1], data[i + 2] - b[2]);
      nearest[p] = db < da ? 1 : 0;
    }
  }

  // Fondo croma (verde #00FF00…): cuenta como fondo todo píxel donde ese canal domina
  // con fuerza, aunque sea más oscuro o más claro que la muestra del borde. Dentro de
  // formas cerradas (eslabones) la IA deja el verde en sombra, lejos de #00FF00.
  const channel = dominantChannel(background);
  if (channel >= 0) {
    for (let p = 0; p < count; p++) {
      if (chromaStrength(data, p * 4, channel) >= CHROMA_FULL) dist[p] = 0;
    }
  }

  // Fondo: relleno desde las semillas (el borde de la imagen o, con `holes`, todo
  // píxel claramente del fondo) por píxeles parecidos al fondo.
  const grow = Math.min(MAX_GROW, Math.max(tolerance, tolerance * GROW_FACTOR));
  const isBackground = new Uint8Array(count);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  const push = (p: number) => {
    if (!isBackground[p] && dist[p] <= grow) {
      isBackground[p] = 1;
      queue[tail++] = p;
    }
  };
  if (options.holes) {
    for (let p = 0; p < count; p++) if (dist[p] <= tolerance) push(p);
  } else {
    for (let x = 0; x < width; x++) {
      push(x);
      push((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
      push(y * width);
      push(y * width + width - 1);
    }
  }
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    if (x > 0) push(p - 1);
    if (x < width - 1) push(p + 1);
    if (p >= width) push(p - width);
    if (p < count - width) push(p + width);
  }

  for (let p = 0; p < count; p++) if (isBackground[p]) data[p * 4 + 3] = 0;

  // Contorno: los píxeles junto al fondo suelen ser mezcla del dibujo y el fondo
  // (antialias). Con el color sólido del dibujo que tienen al lado (F) y el del
  // fondo (B), el píxel C ≈ F·a + B·(1 − a): se despeja la opacidad a y se le
  // devuelve el color F, para que no quede un halo del fondo.
  const band = edgeBand(isBackground, width, count, EDGE_BAND);
  for (let p = 0; p < count; p++) {
    if (!band[p]) continue;
    const solid = solidNeighbor(p, width, height, band, isBackground, dist);
    if (solid < 0) continue;
    const i = p * 4;
    const j = solid * 4;
    const bg = background[nearest[p]];
    let dot = 0;
    let norm = 0;
    for (let c = 0; c < 3; c++) {
      const f = data[j + c] - bg[c];
      dot += (data[i + c] - bg[c]) * f;
      norm += f * f;
    }
    if (norm === 0) continue;
    const alpha = Math.min(1, Math.max(0, dot / norm));
    if (alpha > 0.97) continue;
    for (let c = 0; c < 3; c++) data[i + c] = data[j + c];
    data[i + 3] = Math.round(data[i + 3] * alpha);
  }

  // Derrame del croma: la IA mezcla ese color en el contorno y en zonas sueltas. Lo
  // que aún tiene algo de verde se vuelve en parte transparente (más cuanto más verde)
  // y, en todo el dibujo, el canal del fondo no puede superar a los otros dos (como en
  // el vídeo con fondo verde). El emblema no lleva ese color (emblemas/PROMPT.md).
  if (channel >= 0) {
    const [o1, o2] = [0, 1, 2].filter((c) => c !== channel);
    for (let p = 0; p < count; p++) {
      if (isBackground[p]) continue;
      const i = p * 4;
      const strength = chromaStrength(data, i, channel);
      if (strength >= CHROMA_PARTIAL) {
        const keep = Math.max(0, (CHROMA_FULL - strength) / (CHROMA_FULL - CHROMA_PARTIAL));
        data[i + 3] = Math.round(data[i + 3] * keep);
      }
      data[i + channel] = Math.min(data[i + channel], Math.max(data[i + o1], data[i + o2]));
    }
  }
  return { data, width, height };
}

/** Con esta fuerza de croma (ver chromaStrength) el píxel es fondo; desde PARTIAL, en parte. */
const CHROMA_FULL = 0.5;
const CHROMA_PARTIAL = 0.22;

/**
 * Cuánto domina el canal del croma en un píxel: (canal − el mayor de los otros) /
 * canal. #00FF00 = 1; el verde en sombra (10, 90, 20) ≈ 0,78; un gris o un amarillo
 * ≈ 0. Pide además una diferencia mínima para no contar ruido en los negros.
 */
function chromaStrength(data: Uint8ClampedArray, i: number, channel: number): number {
  const value = data[i + channel];
  const others = Math.max(data[i + ((channel + 1) % 3)], data[i + ((channel + 2) % 3)]);
  const key = value - others;
  return key < 18 ? 0 : key / Math.max(value, 1);
}

/**
 * Restos del croma para revisar de cerca: píxeles que siguen visibles en el resultado
 * donde la imagen original tenía algo del color del fondo. Devuelve cuántos son y una
 * máscara (rosa sobre transparente) para pintarla encima del emblema.
 */
export function chromaResidue(original: Pixels, result: Pixels, background: Background): { count: number; mask: Pixels } {
  const { width, height } = original;
  const mask = new Uint8ClampedArray(width * height * 4);
  const channel = dominantChannel(background.colors);
  let count = 0;
  if (channel >= 0) {
    for (let p = 0; p < width * height; p++) {
      const i = p * 4;
      if (result.data[i + 3] < 48) continue;
      if (chromaStrength(original.data, i, channel) < 0.12) continue;
      count++;
      mask[i] = 255;
      mask[i + 1] = 0;
      mask[i + 2] = 170;
      mask[i + 3] = 255;
    }
  }
  return { count, mask: { data: mask, width, height } };
}

/** Canal (0 R, 1 G, 2 B) de un fondo croma de un solo canal, como el verde #00FF00; -1 si no lo es. */
function dominantChannel(colors: readonly Rgb[]): number {
  if (colors.length !== 1) return -1;
  const c = colors[0];
  const k = c.indexOf(Math.max(...c));
  const others = c.filter((_, i) => i !== k);
  return c[k] - Math.max(...others) > 100 ? k : -1;
}

/** Píxeles del dibujo a EDGE_BAND pasos o menos del fondo (1 = pegado al fondo). */
function edgeBand(isBackground: Uint8Array, width: number, count: number, steps: number): Uint8Array {
  const band = new Uint8Array(count);
  let frontier: number[] = [];
  for (let p = 0; p < count; p++) if (isBackground[p]) frontier.push(p);
  for (let step = 1; step <= steps && frontier.length; step++) {
    const next: number[] = [];
    for (const p of frontier) {
      const x = p % width;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (q < 0 || q >= count || isBackground[q] || band[q]) continue;
        band[q] = step;
        next.push(q);
      }
    }
    frontier = next;
  }
  return band;
}

/** El píxel cercano más alejado del color del fondo fuera de la franja: el color sólido del dibujo. -1 si no hay. */
function solidNeighbor(p: number, width: number, height: number, band: Uint8Array, isBackground: Uint8Array, dist: Float32Array): number {
  const reach = EDGE_BAND + 1;
  const x0 = p % width;
  const y0 = (p - x0) / width;
  let best = -1;
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = x0 + dx;
      const y = y0 + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const q = y * width + x;
      if (isBackground[q] || band[q]) continue;
      if (best < 0 || dist[q] > dist[best]) best = q;
    }
  }
  return best;
}

/**
 * Cuánto se aleja un color del fondo. Con un color, la distancia RGB. Con los
 * cuadritos (dos grises), la distancia a cualquier gris entre ambos: los bordes
 * entre cuadro y cuadro, reescalados o en JPG, son mezclas de los dos y también son
 * fondo. Ahí el color pesa más (×2,5): el hueso #EFE9DF es casi gris, pero cálido,
 * y no debe confundirse con una mezcla de los cuadritos.
 */
function backgroundDistance(r: number, g: number, b: number, colors: readonly Rgb[]): number {
  const [a] = colors;
  if (colors.length === 1) return Math.hypot(r - a[0], g - a[1], b - a[2]);
  const c = colors[1];
  const seg = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const len = seg[0] ** 2 + seg[1] ** 2 + seg[2] ** 2 || 1;
  const t = Math.min(1, Math.max(0, ((r - a[0]) * seg[0] + (g - a[1]) * seg[1] + (b - a[2]) * seg[2]) / len));
  const onLine = Math.hypot(r - (a[0] + t * seg[0]), g - (a[1] + t * seg[1]), b - (a[2] + t * seg[2]));
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return Math.max(onLine, chroma * 2.5);
}

function isLightGray([r, g, b]: Rgb): boolean {
  return Math.max(r, g, b) - Math.min(r, g, b) < 24 && (r + g + b) / 3 > 150;
}

function distance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** «#f2c12e» de un color de fondo, para contárselo a la persona. */
export function rgbHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** Luminosidad media (0–255) de lo visible del emblema; para avisar si es casi negro. */
export function inkLuminance({ data }: Pixels): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    n++;
  }
  return n ? sum / n : 255;
}

/**
 * ¿Es un fondo croma (un solo color muy saturado, como el verde #00FF00 que pide
 * emblemas/PROMPT.md)? Ese color no está en el emblema: sus huecos también son fondo.
 */
export function isChromaBackground({ colors }: Background): boolean {
  if (colors.length !== 1) return false;
  const [r, g, b] = colors[0];
  return Math.max(r, g, b) - Math.min(r, g, b) > 150;
}

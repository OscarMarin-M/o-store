// Ayudas para dibujar emblemas de un solo color en una caja de 100×100.
// Dos lenguajes: trazo de plumilla (grosor según la dirección, temblor leve de
// pulso, puntas afinadas) y tubo de neón (contorno doble). Todo sale como
// <path> rellenos o con trazo, que es lo que acepta el saneado del admin.

const r1 = (v) => Math.round(v * 10) / 10;

/** Generador pseudoaleatorio con semilla: el mismo dibujo sale igual cada vez. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Puntos de un arco (ángulos en grados, 0 = derecha, 90 = abajo). */
export function arc(cx, cy, rx, ry, a0, a1, steps = 24) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Curva cuadrática como puntos. */
export function quad(p0, c, p1, steps = 16) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
  }
  return out;
}

/** Remuestrea una polilínea a pasos de ~`step` unidades. */
function resample(points, step) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = 1; k <= n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  return out;
}

/**
 * Trazo de plumilla: un contorno relleno alrededor de la línea central.
 * - `thin`/`thick`: grosor mínimo y máximo; manda la dirección respecto a la punta
 *   biselada (`nib`, en grados), como una plumilla de acero con flexión media.
 * - `wobble`: temblor del pulso (desvío perpendicular de baja frecuencia).
 * - `taper`: fracción del trazo que se afina en cada punta.
 */
export function inkStroke(points, { thin = 1.6, thick = 3.6, nib = 35, wobble = 0.45, taper = 0.18, seed = 1 } = {}) {
  const rand = rng(seed);
  const pts = resample(points, 0.8);
  const n = pts.length;
  // Ruido suave: unos pocos puntos de control interpolados.
  const knots = Array.from({ length: Math.max(3, Math.round(n / 9)) }, () => rand() * 2 - 1);
  const noise = (t) => {
    const x = t * (knots.length - 1);
    const i = Math.min(knots.length - 2, Math.floor(x));
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return knots[i] * (1 - s) + knots[i + 1] * s;
  };
  const nibRad = (nib * Math.PI) / 180;
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const t = n === 1 ? 0 : i / (n - 1);
    const dir = Math.atan2(dy, dx);
    let w = thin + (thick - thin) * Math.abs(Math.sin(dir - nibRad));
    const edge = Math.min(t, 1 - t);
    if (taper > 0 && edge < taper) w *= 0.35 + 0.65 * Math.sin(((edge / taper) * Math.PI) / 2);
    const off = noise(t) * wobble;
    const cx = pts[i][0] + nx * off;
    const cy = pts[i][1] + ny * off;
    left.push([cx + (nx * w) / 2, cy + (ny * w) / 2]);
    right.push([cx - (nx * w) / 2, cy - (ny * w) / 2]);
  }
  const ring = [...left, ...right.reverse()];
  return `<path d="M${ring.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L')} Z"/>`;
}

/**
 * Desplaza un polígono cerrado hacia fuera (+) o dentro (−). `miter` limita
 * cuánto se alarga una esquina aguda (en múltiplos de `d`).
 */
export function offsetPolygon(poly, d, miter = 3.3) {
  const n = poly.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = poly[(i - 1 + n) % n];
    const c = poly[i];
    const q = poly[(i + 1) % n];
    const n1 = normal(p, c);
    const n2 = normal(c, q);
    const bx = n1[0] + n2[0];
    const by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by) || 1;
    const cos = (n1[0] * bx + n1[1] * by) / bl;
    const k = d / Math.max(1 / miter, cos);
    out.push([c[0] + (bx / bl) * k, c[1] + (by / bl) * k]);
  }
  return out;
}

function normal(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  return [dy / l, -dx / l];
}

/** Tubo de neón: contorno doble de un polígono cerrado (dos líneas finas paralelas). */
export function neonPolygon(poly, { gap = 1.5, width = 1.1 } = {}) {
  const ring = (p) => `M${p.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L')} Z`;
  return `<path d="${ring(offsetPolygon(poly, gap))} ${ring(offsetPolygon(poly, -gap))}" fill="none" stroke="#000" stroke-width="${width}" stroke-linejoin="round"/>`;
}

/** Barra de neón (rectángulo redondeado de contorno). */
export function neonBar(x, y, w, h, { width = 1.1 } = {}) {
  return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(h / 2)}" fill="none" stroke="#000" stroke-width="${width}"/>`;
}

export function svg(title, desc, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><title>${title}</title><desc>${desc}</desc>\n${body.join('\n')}\n</svg>\n`;
}

/**
 * Tubo de neón que sigue una línea: el contorno de un trazo de ancho fijo con
 * puntas redondas, dibujado con una línea fina (se lee como tubo de dos líneas).
 */
export function neonTube(points, { width = 3.4, line = 1 } = {}) {
  const pts = resample(points, 0.8);
  const n = pts.length;
  const h = width / 2;
  const left = [];
  const right = [];
  const dirs = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    dirs.push(ang);
    const nx = -Math.sin(ang);
    const ny = Math.cos(ang);
    left.push([pts[i][0] + nx * h, pts[i][1] + ny * h]);
    right.push([pts[i][0] - nx * h, pts[i][1] - ny * h]);
  }
  const cap = (p, ang, from) => {
    const out = [];
    for (let k = 1; k < 8; k++) {
      const t = from + (Math.PI * k) / 8;
      out.push([p[0] + h * Math.cos(ang + t), p[1] + h * Math.sin(ang + t)]);
    }
    return out;
  };
  const ring = [
    ...left,
    ...cap(pts[n - 1], dirs[n - 1], Math.PI / 2 - Math.PI),
    ...right.reverse(),
    ...cap(pts[0], dirs[0], Math.PI / 2),
  ];
  return `<path d="M${ring.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L')} Z" fill="none" stroke="#000" stroke-width="${line}" stroke-linejoin="round"/>`;
}

/**
 * Curva suave cerrada que pasa por los puntos (Catmull-Rom convertida a Bézier
 * cúbicas). Devuelve el atributo `d` y la misma forma muestreada como polígono
 * (para calcular cortes con `offsetPolygon`). `sharp` marca índices que quedan
 * como esquina (puntas de pelo, dedos).
 */
export function smooth(points, { sharp = [], tension = 1, steps = 6 } = {}) {
  const n = points.length;
  const at = (i) => points[((i % n) + n) % n];
  const corner = new Set(sharp.map((i) => ((i % n) + n) % n));
  let d = `M${r1(at(0)[0])} ${r1(at(0)[1])}`;
  const sampled = [];
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const k = tension / 6;
    const c1 = corner.has(i) ? p1 : [p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k];
    const c2 = corner.has((i + 1) % n) ? p2 : [p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k];
    d += ` C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      sampled.push([
        u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0],
        u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1],
      ]);
    }
  }
  return { d: d + ' Z', points: sampled };
}

/** Polígono como `d` de un path. */
export function ringPath(points) {
  return `M${points.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L')} Z`;
}

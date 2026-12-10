import { describe, expect, it } from 'vitest';
import { chromaResidue, detectBackground, hasTransparency, isChromaBackground, removeBackground, type Background, type Pixels, type Rgb } from './background-removal';

const YELLOW: Rgb = [235, 180, 40];
const INK: Rgb = [20, 20, 20];

/** Imagen de prueba: cada píxel lo decide `paint(x, y)` → [r, g, b, a]. */
function image(width: number, height: number, paint: (x: number, y: number) => number[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { data, width, height };
}
/** El fondo detectado; falla la prueba si no lo hay. */
function backgroundOf(p: Pixels): Background {
  const bg = detectBackground(p);
  if (!bg) throw new Error('No se detectó fondo');
  return bg;
}
const alphaAt = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4 + 3];
const rgbAt = (p: Pixels, x: number, y: number) => Array.from(p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3));

/**
 * Un aro negro (de 10 a 30 px del centro) sobre amarillo, con el hueco del centro
 * también amarillo y una fila de borde suavizado (mitad negro, mitad amarillo).
 */
function ring(): Pixels {
  return image(80, 80, (x, y) => {
    const r = Math.hypot(x - 40, y - 40);
    if (r >= 10 && r <= 30) return [...INK, 255];
    if (r > 30 && r <= 31) return [...INK.map((c, i) => (c + YELLOW[i]) / 2), 255];
    return [...YELLOW, 255];
  });
}

describe('quitar el fondo de un emblema', () => {
  it('detecta un fondo liso', () => {
    const bg = backgroundOf(ring());
    expect(bg.colors).toHaveLength(1);
    expect(bg.colors[0].map(Math.round)).toEqual(YELLOW);
  });

  it('quita el fondo exterior y conserva el hueco salvo que se pida', () => {
    const src = ring();
    const bg = backgroundOf(src);
    const out = removeBackground(src, bg);
    expect(alphaAt(out, 2, 2)).toBe(0); // fondo
    expect(alphaAt(out, 40, 20)).toBe(255); // aro
    expect(alphaAt(out, 40, 40)).toBe(255); // hueco: no toca el borde
    expect(alphaAt(removeBackground(src, bg, { holes: true }), 40, 40)).toBe(0);
  });

  it('el borde suavizado queda semitransparente y sin el tinte amarillo', () => {
    const out = removeBackground(ring(), { colors: [YELLOW], tolerance: 12 });
    // Un píxel de la fila de mezcla (r ≈ 30,5 desde el centro).
    const x = 40;
    const y = 40 - 31;
    const a = alphaAt(out, x, y);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(255);
    const [r, g, b] = rgbAt(out, x, y);
    // Despejado del amarillo, vuelve a ser casi el negro de la tinta.
    expect(Math.max(r, g, b)).toBeLessThan(60);
  });

  it('detecta los cuadritos que simulan transparencia', () => {
    const src = image(64, 64, (x, y) => {
      if (x > 20 && x < 44 && y > 20 && y < 44) return [...INK, 255];
      return ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255, 255] : [204, 204, 204, 255];
    });
    const bg = backgroundOf(src);
    expect(bg.colors).toHaveLength(2);
    const out = removeBackground(src, bg);
    expect(alphaAt(out, 1, 1)).toBe(0);
    expect(alphaAt(out, 12, 2)).toBe(0);
    expect(alphaAt(out, 32, 32)).toBe(255);
  });

  it('quita las mezclas entre cuadritos (reescalados o en JPG) pero no el hueso', () => {
    // Cuadros de 10 px separados por una línea gris de mezcla, y un cuadro hueso al centro.
    const src = image(55, 55, (x, y) => {
      if (x >= 20 && x < 35 && y >= 20 && y < 35) return [239, 233, 223, 255];
      if (x % 10 === 9 || y % 10 === 9) return [229, 229, 229, 255];
      return ((x / 10) | 0) % 2 === ((y / 10) | 0) % 2 ? [255, 255, 255, 255] : [204, 204, 204, 255];
    });
    const bg = backgroundOf(src);
    expect(bg.colors).toHaveLength(2);
    const out = removeBackground(src, bg, { holes: true });
    expect(alphaAt(out, 9, 3)).toBe(0); // línea de mezcla
    expect(alphaAt(out, 13, 13)).toBe(0);
    expect(alphaAt(out, 27, 27)).toBe(255); // hueso
  });

  it('no toma por fondo un emblema de color que toca el borde', () => {
    // Fondo blanco y una franja negra que llega al borde izquierdo (30 % del borde).
    const src = image(50, 50, (x, y) => (y > 10 && y < 40 && x < 30 ? [...INK, 255] : [255, 255, 255, 255]));
    const bg = backgroundOf(src);
    expect(bg.colors).toHaveLength(1);
    expect(alphaAt(removeBackground(src, bg), 5, 25)).toBe(255);
  });

  it('no borra una tinta hueso sobre fondo blanco, aunque el fondo tenga ruido', () => {
    // Fondo blanco con ruido de ±6 (como un JPG) y una franja hueso #EFE9DF en el centro.
    const src = image(60, 60, (x, y) => {
      if (x > 15 && x < 45 && y > 15 && y < 45) return [239, 233, 223, 255];
      const n = ((x * 7 + y * 13) % 13) - 6;
      return [255 + Math.min(0, n), 255 + Math.min(0, n), 255 + Math.min(0, n), 255];
    });
    const bg = backgroundOf(src);
    const out = removeBackground(src, bg, { holes: true });
    expect(alphaAt(out, 2, 2)).toBe(0);
    expect(alphaAt(out, 30, 30)).toBe(255);
  });

  it('un fondo muy saturado (verde croma, amarillo) es croma: sus huecos también se quitan', () => {
    expect(isChromaBackground({ colors: [[0, 255, 1]], tolerance: 12 })).toBe(true);
    expect(isChromaBackground({ colors: [YELLOW], tolerance: 12 })).toBe(true);
    expect(isChromaBackground({ colors: [[255, 255, 255]], tolerance: 12 })).toBe(false);
    expect(isChromaBackground({ colors: [[255, 255, 255], [204, 204, 204]], tolerance: 12 })).toBe(false);
  });

  it('suprime el verde que el fondo croma deja en el contorno, sin tocar los demás colores', () => {
    // Verde croma; un cuadro azul marino con un marco verde oscuro opaco de 4 px (derrame) y un centro hueso.
    const NAVY = [22, 42, 70];
    const src = image(60, 60, (x, y) => {
      const edge = Math.min(x, y, 59 - x, 59 - y);
      if (edge < 12) return [0, 255, 0, 255];
      if (edge < 16) return [3, 53, 30, 255];
      if (edge < 24) return [...NAVY, 255];
      return [239, 233, 223, 255];
    });
    const out = removeBackground(src, backgroundOf(src), { holes: true });
    const [r, g, b] = rgbAt(out, 14, 30);
    expect(g).toBeLessThanOrEqual(Math.max(r, b)); // sin verde de más
    expect(rgbAt(out, 20, 30)).toEqual(NAVY);
    expect(rgbAt(out, 30, 30)).toEqual([239, 233, 223]);
  });

  it('quita el verde en sombra dentro de un eslabón cerrado y marca los restos para revisar', () => {
    // Fondo #00FF00; un eslabón gris acero (aro de 12 a 24 px) cuyo hueco tiene verde oscuro
    // (como la sombra que deja la IA), y una mancha verdosa tenue sobre el acero.
    const STEEL = [150, 155, 160];
    const src = image(80, 80, (x, y) => {
      const r = Math.hypot(x - 40, y - 40);
      if (r < 12) return [18, 110, 32, 255];
      if (r <= 24) return x > 50 && x < 54 && y > 38 && y < 42 ? [70, 105, 72, 255] : [...STEEL, 255];
      return [0, 255, 0, 255];
    });
    const bg = backgroundOf(src);
    const out = removeBackground(src, bg, { holes: true });
    expect(alphaAt(out, 40, 40)).toBe(0); // el hueco del eslabón
    expect(alphaAt(out, 2, 2)).toBe(0);
    expect(rgbAt(out, 40, 18)).toEqual(STEEL); // el acero no cambia
    const residue = chromaResidue(src, out, bg);
    expect(residue.count).toBeGreaterThan(0); // la mancha tenue queda marcada
    expect(residue.mask.data[(40 * 80 + 52) * 4 + 3]).toBe(255);
    expect(residue.mask.data[(18 * 80 + 40) * 4 + 3]).toBe(0);
  });

  it('no inventa un fondo en un degradado', () => {
    expect(detectBackground(image(60, 60, (x, y) => [x * 4, y * 4, 128, 255]))).toBeNull();
  });

  it('reconoce una imagen que ya es transparente', () => {
    expect(hasTransparency(image(20, 20, (x) => [0, 0, 0, x < 10 ? 0 : 255]))).toBe(true);
    expect(hasTransparency(ring())).toBe(false);
  });
});

import { garmentSvg, sanitizeEmblemSvg } from '@o-stores/contracts';
import { describe, expect, it } from 'vitest';

describe('sanitizeEmblemSvg', () => {
  it('conserva la geometría y los colores hexadecimales; el resto pasa a currentColor', () => {
    const out = sanitizeEmblemSvg(
      '<svg viewBox="0 0 100 100"><g transform="translate(10 5) scale(0.8)"><path d="M10 10 L90 90" stroke="#ff0000" fill="none" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="50" r="20" fill="red"/></g></svg>',
    );
    expect(out).toBe(
      '<g transform="translate(10 5) scale(0.8)"><path d="M10 10 L90 90" stroke="#ff0000" fill="none" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="50" r="20" fill="currentColor"/></g>',
    );
  });

  it('no deja colar nada por un color', () => {
    const out = sanitizeEmblemSvg(
      '<rect width="5" height="5" fill="url(#x)"/><rect width="5" height="5" fill="#abc&quot; onload=&quot;x"/><rect width="5" height="5" fill="#1234"/><rect width="5" height="5" fill="#ABC"/><rect width="5" height="5" fill="#000"/>',
    );
    expect(out).toBe(
      '<rect width="5" height="5" fill="currentColor"/><rect width="5" height="5" fill="currentColor"/><rect width="5" height="5" fill="currentColor"/><rect width="5" height="5" fill="#abc"/><rect width="5" height="5" fill="currentColor"/>',
    );
  });

  it('quita scripts, eventos, enlaces, imágenes, estilos y texto', () => {
    const out = sanitizeEmblemSvg(
      '<script>alert(1)</script><image href="https://x.test/a.png"/><a href="javascript:alert(1)"><rect x="1" y="1" width="9" height="9" onclick="alert(1)" style="fill:red"/></a><text x="1">Hola</text><foreignObject><div/></foreignObject>',
    );
    expect(out).toBe('<rect x="1" y="1" width="9" height="9"/>');
  });

  it('descarta valores que podrían romper el atributo o colar funciones', () => {
    const out = sanitizeEmblemSvg('<path d="M0 0 L1 1" transform="url(#x)"/><circle cx="1e2" cy="abc" r="5"/>');
    expect(out).toBe('<path d="M0 0 L1 1"/><circle cx="1e2" r="5"/>');
  });

  it('cierra los grupos abiertos e ignora cierres sueltos', () => {
    expect(sanitizeEmblemSvg('</g><g><g><line x1="0" y1="0" x2="5" y2="5"/>')).toBe(
      '<g><g><line x1="0" y1="0" x2="5" y2="5"/></g></g>',
    );
  });

  it('devuelve null si no queda nada que dibujar', () => {
    expect(sanitizeEmblemSvg('<g></g><script/>')).toBeNull();
    expect(sanitizeEmblemSvg('nada')).toBeNull();
  });
});

describe('garmentSvg', () => {
  it('usa ids propios en cada dibujo', () => {
    const a = garmentSvg({ kind: 'hoodie', fabric: '#111111', ink: '#ffffff', emblem: '<circle r="5"/>' });
    const b = garmentSvg({ kind: 'hoodie', fabric: '#111111', ink: '#ffffff', emblem: '<circle r="5"/>' });
    const id = (svg: string) => /id="([^"]+)-cloth"/.exec(svg)?.[1];
    expect(id(a)).toBeTruthy();
    expect(id(a)).not.toBe(id(b));
    expect(a).not.toContain('url(#soft)');
  });
});

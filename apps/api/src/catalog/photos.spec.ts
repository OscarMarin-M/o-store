import { photoAt, photoSrcset, preparedPhotoName } from '@o-stores/contracts';
import { describe, expect, it } from 'vitest';

describe('versiones de una foto', () => {
  const url = 'https://cdn/store/products/abc-r1.jpg';

  it('una foto preparada tiene una dirección por ancho', () => {
    expect(photoAt(url, 640)).toBe('https://cdn/store/products/abc-r1.640.webp');
    expect(photoSrcset(url)).toBe(
      'https://cdn/store/products/abc-r1.640.webp 640w, https://cdn/store/products/abc-r1.1200.webp 1200w, https://cdn/store/products/abc-r1.2000.webp 2000w',
    );
  });

  it('una foto de antes se queda como está', () => {
    const old = 'https://cdn/store/products/o-store-gato.jpg';
    expect(photoAt(old, 640)).toBe(old);
    expect(photoSrcset(old)).toBeNull();
    expect(photoAt(null, 640)).toBeNull();
    expect(photoSrcset(null)).toBeNull();
  });

  it('pedir la versión de una versión, o preparar dos veces, no cambia nada', () => {
    expect(photoAt(photoAt(url, 640), 1200)).toBe(photoAt(url, 640));
    expect(preparedPhotoName('gato.png')).toBe('gato-r1.png');
    expect(preparedPhotoName('gato-r1.png')).toBe('gato-r1.png');
  });
});

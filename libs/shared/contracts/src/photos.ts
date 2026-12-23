/*
 * Versiones pequeñas de las fotos de producto. La API las crea al subir la foto y las deja
 * junto al original: `abc-r1.jpg` tiene `abc-r1.640.webp`, `abc-r1.1200.webp`… La marca
 * `-r1` del nombre dice que existen, así nadie tiene que preguntarlo; una foto de antes, sin
 * marca, se muestra tal cual. Si cambian los anchos, la marca pasa a `-r2`.
 * Sin zod: lo importan las tiendas (`@o-stores/contracts/photos`).
 */

/**
 * Tarjetas y miniaturas (una tarjeta en un celular ocupa hasta 590 píxeles reales); la ficha
 * en el celular; y la lupa y el zoom, que amplían tres veces.
 */
export const PHOTO_WIDTHS = [640, 1200, 2000] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

const PREPARED = /-r1\.(?:png|jpe?g|webp)$/;
const EXTENSION = /\.(png|jpe?g|webp)$/;

export function isPreparedPhoto(pathOrUrl: string): boolean {
  return PREPARED.test(pathOrUrl);
}

/** Nombre que lleva una foto cuando ya tiene sus versiones. */
export function preparedPhotoName(name: string): string {
  return isPreparedPhoto(name) ? name : name.replace(EXTENSION, '-r1.$1');
}

/** Ruta de una versión de una foto preparada. */
export function photoVersion(pathOrUrl: string, width: PhotoWidth): string {
  return pathOrUrl.replace(EXTENSION, `.${width}.webp`);
}

/** La foto a ese ancho, o la misma si no tiene versiones. */
export function photoAt(url: string, width: PhotoWidth): string;
export function photoAt(url: string | null, width: PhotoWidth): string | null;
export function photoAt(url: string | null, width: PhotoWidth): string | null {
  return url && isPreparedPhoto(url) ? photoVersion(url, width) : url;
}

/** Valor de `srcset`: el navegador elige según el hueco y la pantalla. null sin versiones. */
export function photoSrcset(url: string | null): string | null {
  if (!url || !isPreparedPhoto(url)) return null;
  return PHOTO_WIDTHS.map((w) => `${photoVersion(url, w)} ${w}w`).join(', ');
}

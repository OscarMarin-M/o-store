/**
 * Reglas de opciones de variante compartidas por la API, el admin y las tiendas.
 * Sin zod: la tienda lo importa en su código de arranque (`@o-stores/contracts/variants`).
 */

/** La opción de tallas se reconoce por su nombre. */
export function isSizeOption(name: string): boolean {
  return /^(talla|size)$/i.test(name.trim());
}

/**
 * Opción que siguen las fotos: la primera que no es talla (en «Color, Talla», Color).
 * -1 si el producto no tiene ninguna.
 */
export function photoOptionIndex(optionNames: readonly string[]): number {
  return optionNames.findIndex((name) => !isSizeOption(name));
}

/**
 * Deja solo las fotos que existen y los valores que tiene alguna variante en la
 * opción de fotos; lo demás no significaría nada en la tienda.
 */
export function cleanImageValues(
  imageValues: Readonly<Record<string, string>>,
  images: readonly string[],
  optionNames: readonly string[],
  variants: readonly { optionValues: readonly string[] }[],
): Record<string, string> {
  const index = photoOptionIndex(optionNames);
  if (index < 0) return {};
  const values = new Set(variants.map((v) => v.optionValues[index]));
  const paths = new Set(images);
  return Object.fromEntries(Object.entries(imageValues).filter(([path, value]) => paths.has(path) && values.has(value)));
}

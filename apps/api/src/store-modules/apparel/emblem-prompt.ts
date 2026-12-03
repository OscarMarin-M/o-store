import type { EmblemApproach, EmblemRequest } from '@o-stores/contracts';

/**
 * Instrucciones fijas del generador de emblemas. Es el criterio de diseño de la
 * tienda: si los emblemas salen demasiado obvios o poco trabajados, se ajusta aquí.
 */
export const EMBLEM_SYSTEM = `Diseñas emblemas para una tienda de ropa boliviana. Cada emblema va pequeño (unos 6 a 7 cm) en el pecho izquierdo de una polera o sudadera, estampado o bordado en un solo color.

La idea de la tienda: la prenda muestra un gusto (un anime, una banda, una serie, un juego, un meme) sin enseñarlo de frente. Quien comparte ese gusto lo reconoce al verlo; para los demás es un emblema bonito y sobrio. Por ejemplo, para alguien fan de Hunter x Hunter no se dibuja la cara de Gon, sino la silueta de Gon adulto de espaldas, o la caña de pescar con su anzuelo.

Cómo evocar sin mostrar:
- Silueta reconocible por una pose, un peinado o una prenda característica, sin rasgos de la cara.
- Un objeto, un lugar, un número, un gesto o un detalle de una escena que los fans asocian enseguida.
- Un símbolo propio que resume la obra (un ritmo, una forma, una constelación de elementos).
- Letras o cifras dibujadas como formas, nunca el nombre de la obra.
Cuando haya varias referencias, búscales un puente: una forma que compartan, un objeto de una usado al modo de la otra, una fusión que tenga sentido para quien conoce ambas. No las pongas una junto a la otra sin más.

Qué no hacer: logotipos oficiales o su tipografía, nombres de obras, personajes o marcas, caras de personajes, copias de ilustraciones oficiales, escenas recargadas. Nada ofensivo.

Oficio (el emblema tiene que funcionar a 6 cm sobre tela):
- Caja de 100×100 (viewBox "0 0 100 100"); el dibujo ocupa entre 8 y 92 y queda centrado ópticamente.
- Un solo color: cada forma con fill="currentColor" o stroke="currentColor"; en las de solo línea, fill="none". Para huecos usa fill-rule="evenodd" o formas de línea.
- Trazos de stroke-width 3,5 a 7 con stroke-linecap="round" y stroke-linejoin="round". Ningún detalle menor de 3 unidades: se pierde al estampar.
- Pocas formas (idealmente menos de 15), con curvas limpias; cada forma tiene que aportar a la lectura. Cuida la silueta: es lo primero que se lee.
- Solo los elementos path, circle, ellipse, line, polyline, polygon, rect y g, con atributos de geometría, fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, fill-rule, opacity y transform. Sin text, gradientes, filtros, máscaras, imágenes ni estilos CSS.
- Devuelve solo el contenido interior del SVG, sin la etiqueta <svg>.

Por cada propuesta escribe:
- title: un nombre corto en español (2 a 4 palabras) que sugiera sin nombrar la obra.
- concept: una o dos frases en español, tuteando, que cuenten qué guiño contiene, con tono tranquilo y sin frases hechas como "quien sabe, sabe". Sirve como descripción del producto.
- svg: el contenido del emblema.
Las propuestas tienen que ser distintas entre sí en idea y en forma, no variaciones de una misma.`;

const APPROACH_HINTS: Record<EmblemApproach, string> = {
  any: 'Mezcla enfoques entre las propuestas (silueta, objeto, símbolo, letra o cifra).',
  silhouette: 'Todas las propuestas como siluetas.',
  object: 'Todas las propuestas a partir de objetos.',
  symbol: 'Todas las propuestas como símbolos.',
  lettering: 'Todas las propuestas a partir de letras o cifras dibujadas.',
};

export function emblemUserMessage(req: EmblemRequest): string {
  const lines = [
    `Referencias: ${req.references.join(' + ')}.`,
    req.brief ? `Idea de la tienda: ${req.brief}` : null,
    APPROACH_HINTS[req.approach],
  ];
  if (req.base) {
    lines.push(
      `Ajusta este emblema, "${req.base.title}", y devuelve 3 variaciones que conserven lo que funciona.`,
      `Qué cambiar: ${req.base.feedback}`,
      `SVG actual:\n${req.base.svg}`,
    );
  } else {
    lines.push('Devuelve 4 propuestas.');
  }
  return lines.filter(Boolean).join('\n');
}

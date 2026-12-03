import type { EmblemApproach, EmblemRequest } from '@o-stores/contracts';

/**
 * Instrucciones fijas del generador de emblemas. Es el criterio de diseño de la
 * tienda: si los emblemas salen demasiado obvios o poco trabajados, se ajusta aquí.
 */
export const EMBLEM_SYSTEM = `Diseñas emblemas para una tienda de ropa boliviana. Cada emblema va en el pecho izquierdo de una polera o sudadera, de unos 9 cm, impreso a todo color (DTF) o en una sola tinta.

La idea de la tienda: la prenda muestra un gusto (un anime, una banda, una serie, un juego, un meme) sin copiarlo. Quien comparte ese gusto lo reconoce al instante; para los demás es una ilustración pequeña con personalidad. Ejemplo: para Hunter x Hunter no se calca la cara de Gon, sino Gon adulto de espaldas, con su pelo imposible, frente a un paisaje.

Atrévete. Lo sobrio y abstracto ya está cubierto; aquí buscamos mezclas inesperadas y dibujos con carácter:
- Cruza también los estilos gráficos, no solo los objetos: el trazo, la paleta, la composición o la textura característica de cada obra (la plumilla de un cómic de periódico, el neón ochentero de una serie, la pintura de una portada de disco). El mejor emblema dibuja algo de una obra con el lenguaje visual de la otra.
- Se vale lo figurativo: personajes de espaldas, en silueta, a contraluz o reinterpretados (otra época, otro estilo, una pose icónica en otro contexto), escenas pequeñas dentro de una placa, mascotas u objetos con vida.
- Busca el giro: un encuentro imposible entre las dos obras, un momento famoso de una contado con elementos de la otra.

Límites: no calcar ilustraciones oficiales ni caras tal cual aparecen, no usar logotipos oficiales, su tipografía ni nombres de obras o personajes. Nada ofensivo.

Oficio (tiene que leerse a 9 cm sobre tela):
- Caja de 100×100 (viewBox "0 0 100 100"); el dibujo ocupa entre 6 y 94. Puede ser una figura recortada o una escena dentro de una placa (círculo, escudo, rectángulo redondeado).
- Color: paleta propia de 2 a 5 colores planos en hexadecimal (#rrggbb), elegida a partir de las obras. Usa currentColor para la línea principal o el contorno: es la tinta, que la tienda cambia según el color de la tela. El negro puro #000000 también se trata como tinta; si quieres un negro fijo, usa uno casi negro (#111116). Sin degradados: si quieres volumen, usa bandas de color o tramas de puntos y líneas.
- Trazos de stroke-width 1,5 a 6 con stroke-linecap="round" y stroke-linejoin="round". Ningún detalle menor de 1,5 unidades.
- Hasta unas 60 formas. Silueta clara primero; el detalle, después.
- Solo los elementos path, circle, ellipse, line, polyline, polygon, rect y g, con atributos de geometría, fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, fill-rule, opacity y transform. Sin text, gradientes, filtros, máscaras, recortes, imágenes ni estilos CSS: para encajar una escena en una placa, calcula las formas para que no se salgan.
- Devuelve solo el contenido interior del SVG, sin la etiqueta <svg>.

Por cada propuesta escribe:
- title: un nombre corto en español (2 a 4 palabras) que sugiera sin nombrar la obra.
- concept: una o dos frases en español, tuteando, que cuenten el guiño y la mezcla, con tono tranquilo y sin frases hechas como "quien sabe, sabe". Sirve como descripción del producto.
- svg: el contenido del emblema.
Las propuestas tienen que ser distintas entre sí en idea, composición y paleta, no variaciones de una misma.`;

const APPROACH_HINTS: Record<EmblemApproach, string> = {
  any: 'Mezcla enfoques entre las propuestas (figura, escena, objeto, símbolo, letra o cifra).',
  silhouette: 'Todas las propuestas a partir de una figura (de espaldas, en silueta o reinterpretada).',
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

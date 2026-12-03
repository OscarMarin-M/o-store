// Emblemas Snoopy × Stranger Things. Genera los SVG en emblemas/snoopy-stranger-things/.
// Uso: node tools/emblems/snoopy-stranger-things.mjs
//
// Idea: cruzar los dos lenguajes gráficos, no los personajes.
// - Peanuts: plumilla de acero con tinta (grosor que cambia con la dirección,
//   temblor de pulso), mucho blanco, objetos sencillos.
// - Stranger Things: neón ochentero de contorno doble y las barras largas y
//   asimétricas del título.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arc, inkStroke, neonTube, quad, svg } from './ink.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../emblemas/snoopy-stranger-things');
mkdirSync(out, { recursive: true });

const roof = { thin: 1.9, thick: 4.4, nib: 30 };
const wall = { thin: 1.7, thick: 3.4, nib: 30 };

/** Caseta a plumilla: techo a dos aguas con alero, paredes y puerta en arco. */
function doghouse({ cx, top, eave, wallTop, bottom, half, wallHalf, door }, seed) {
  return [
    inkStroke([[cx - half, eave], [cx, top]], { ...roof, seed }),
    inkStroke([[cx, top], [cx + half, eave]], { ...roof, seed: seed + 1 }),
    inkStroke([[cx - wallHalf, wallTop], [cx - wallHalf, bottom]], { ...wall, seed: seed + 2 }),
    inkStroke([[cx + wallHalf, wallTop], [cx + wallHalf, bottom]], { ...wall, seed: seed + 3 }),
    inkStroke(
      [[cx - door.w, bottom], [cx - door.w, door.y], ...arc(cx, door.y, door.w, door.w, 180, 360), [cx + door.w, bottom]],
      { thin: 1.4, thick: 2.8, nib: 30, taper: 0.1, seed: seed + 4 },
    ),
  ];
}

// ---- 1. Señal en el tejado ----
// La caseta a plumilla con una tira de luces de Navidad bajo el alero: una sola
// bombilla encendida, con sus destellos. Debajo, una barra de neón larga y
// desplazada a la derecha hace de suelo, como las barras del título.
{
  const house = doghouse(
    { cx: 50, top: 18, eave: 50, wallTop: 43, bottom: 80, half: 36, wallHalf: 27, door: { w: 8, y: 66 } },
    11,
  );
  // Tira de luces colgando en guirnaldas bajo cada agua del techo.
  const roofY = (x) => (x < 50 ? 50 - ((x - 14) * 32) / 36 : 50 - ((86 - x) * 32) / 36) + 4.2;
  const anchors = [24, 34, 44, 56, 66, 76].map((x) => [x, roofY(x)]);
  const wires = [];
  const bulbs = [];
  const LIT = 3; // la bombilla que «habla»
  for (let i = 0; i < anchors.length - 1; i++) {
    if (i === 2) continue; // sin guirnalda cruzando la cumbrera
    const [a, b] = [anchors[i], anchors[i + 1]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 7];
    wires.push(inkStroke(quad(a, mid, b), { thin: 0.8, thick: 1.2, wobble: 0.15, taper: 0.05, seed: 40 + i }));
    // Bombilla en el punto más bajo de la guirnalda.
    const low = quad(a, mid, b, 2)[1];
    const [bx, by] = [low[0], low[1] + 3.4];
    if (i === LIT) {
      bulbs.push(`<ellipse cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" rx="2.6" ry="3.4"/>`);
      // Destellos: tres rayas cortas abriéndose hacia abajo.
      for (const deg of [20, 90, 160]) {
        const r = (deg * Math.PI) / 180;
        const p0 = [bx + Math.cos(r) * 5, by + Math.sin(r) * 5.6];
        const p1 = [bx + Math.cos(r) * 8, by + Math.sin(r) * 8.6];
        bulbs.push(inkStroke([p0, p1], { thin: 1, thick: 1.5, wobble: 0, taper: 0.3, seed: deg }));
      }
    } else {
      bulbs.push(
        `<ellipse cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" rx="2" ry="2.8" fill="none" stroke="#000" stroke-width="1.1"/>`,
      );
    }
  }
  const body = [...house, ...wires, ...bulbs, neonTube([[30, 88], [94, 88]], { width: 5, line: 1.2 }), neonTube([[6, 88], [22, 88]], { width: 5, line: 1.2 })];
  writeFileSync(
    join(out, '1-senal-en-el-tejado.svg'),
    svg(
      'Señal en el tejado',
      'Una caseta a plumilla con luces de Navidad bajo el alero; solo una bombilla está encendida.',
      body,
    ),
  );
}

// ---- 2. Del otro lado ----
// Arriba, la caseta a plumilla, como en una tira del periódico. Abajo, su
// reflejo invertido dibujado en neón de contorno doble, rodeado de esporas.
// El mismo objeto en los dos estilos: el cruce es el propio dibujo.
{
  const house = doghouse(
    { cx: 50, top: 10, eave: 34, wallTop: 29, bottom: 47, half: 25, wallHalf: 17, door: { w: 5, y: 41 } },
    21,
  );
  const horizon = inkStroke([[6, 50], [94, 50]], { thin: 1.4, thick: 2.4, nib: 30, wobble: 0.35, taper: 0.12, seed: 31 });
  const mirror = (p) => p.map(([x, y]) => [x, 100 - y]);
  const tube = (p) => neonTube(mirror(p), { width: 3.2, line: 0.9 });
  const reflection = [
    // Tubo averiado: cortado en dos, como un letrero que parpadea.
    tube([[25, 34], [35, 24.8]]),
    tube([[38.5, 21.6], [50, 11]]),
    tube([[50, 11], [75, 34]]),
    tube([[33, 30], [33, 46.5]]),
    tube([[67, 30], [67, 46.5]]),
    tube([[45, 46.5], [45, 41], ...arc(50, 41, 5, 5, 180, 360, 12), [55, 46.5]]),
  ];
  const spores = [
    [19, 61, 1.5], [83, 64, 1.1], [14, 76, 0.9], [87, 79, 1.6], [27, 88, 1.1], [74, 92, 1.3], [40, 96, 0.8], [60, 97, 1],
  ].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`);
  const body = [...house, horizon, ...reflection, ...spores];
  writeFileSync(
    join(out, '2-del-otro-lado.svg'),
    svg(
      'Del otro lado',
      'Una caseta dibujada a plumilla y, bajo la línea del suelo, su reflejo invertido en neón, entre esporas que flotan.',
      body,
    ),
  );
}

// ---- 3. Tormenta en el tejado (a color) ----
// La caseta roja a plumilla, pero en el «otro lado»: cielo violeta, un rayo rojo,
// enredaderas que trepan por las paredes y esporas. Luces de colores en el alero
// y un pajarito amarillo en la cumbrera mirando la tormenta. La línea de tinta
// (currentColor) cambia con la tela; el resto es la paleta del emblema.
{
  const sky = '#211a38';
  const ground = '#3a2236';
  const red = '#d23a2c';
  const roofRed = '#9e2a22';
  const vine = '#5a1f2e';
  const bulbColors = ['#e8392f', '#f2c230', '#3fa34d', '#3b7fd9'];
  const R = 44;
  // Suelo: segmento del círculo bajo y = 72.
  const half = Math.sqrt(R * R - 22 * 22);
  const body = [
    `<circle cx="50" cy="50" r="${R}" fill="${sky}"/>`,
    // Rayo rojo y su eco.
    `<path d="M33 12 L25 29 L32 29 L22 46 L39 25 L31 25 L38 12 Z" fill="#e8392f"/>`,
    `<path d="M70 15 L66 24 L70 24 L65 33" fill="none" stroke="#e8392f" stroke-width="1.6" stroke-linejoin="round"/>`,
    `<path d="M${(50 + half).toFixed(1)} 72 L${(50 - half).toFixed(1)} 72 A${R} ${R} 0 0 0 ${(50 + half).toFixed(1)} 72 Z" fill="${ground}"/>`,
    // Caseta: tejado y paredes en color, puerta oscura.
    `<path d="M33 55 L67 55 L67 76 L33 76 Z" fill="${red}"/>`,
    `<path d="M25 57 L50 34 L75 57 Z" fill="${roofRed}"/>`,
    `<path d="M44 76 L44 67 A6 6 0 0 1 56 67 L56 76 Z" fill="#140f1e"/>`,
    // Línea a plumilla encima del color.
    inkStroke([[24, 57.5], [50, 33.5]], { thin: 1.5, thick: 3, nib: 30, seed: 51 }),
    inkStroke([[50, 33.5], [76, 57.5]], { thin: 1.5, thick: 3, nib: 30, seed: 52 }),
    inkStroke([[33, 56], [33, 76.5]], { thin: 1.3, thick: 2.4, nib: 30, seed: 53 }),
    inkStroke([[67, 56], [67, 76.5]], { thin: 1.3, thick: 2.4, nib: 30, seed: 54 }),
    inkStroke([[43.5, 76.5], [43.5, 67], ...arc(50, 67, 6.5, 6.5, 180, 360), [56.5, 76.5]], {
      thin: 1.1, thick: 2, nib: 30, taper: 0.08, seed: 55,
    }),
    // Enredaderas del otro lado trepando por las paredes.
    inkStroke([[30, 79], ...quad([30, 79], [36, 72], [34, 64]), ...quad([34, 64], [31, 60], [36, 58])], { thin: 1.6, thick: 2.6, wobble: 0.3, seed: 61 }).replace('<path', `<path fill="${vine}"`),
    inkStroke([[66, 79], ...quad([66, 79], [61, 73], [64, 66]), ...quad([64, 66], [68, 63], [65, 60])], { thin: 1.6, thick: 2.6, wobble: 0.3, seed: 62 }).replace('<path', `<path fill="${vine}"`),
    inkStroke([[52, 80], ...quad([52, 80], [58, 77], [60, 72])], { thin: 1.2, thick: 2, wobble: 0.2, seed: 63 }).replace('<path', `<path fill="${vine}"`),
  ];
  // Luces de colores bajo el alero.
  const roofY = (x) => (x < 50 ? 57 - ((x - 25) * 23) / 25 : 57 - ((75 - x) * 23) / 25) + 3;
  const anchors = [29, 37, 45, 55, 63, 71].map((x) => [x, roofY(x)]);
  let c = 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (i === 2) continue;
    const [a, b] = [anchors[i], anchors[i + 1]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 4];
    body.push(inkStroke(quad(a, mid, b), { thin: 0.7, thick: 1, wobble: 0.1, taper: 0.05, seed: 70 + i }));
    const low = quad(a, mid, b, 2)[1];
    body.push(`<ellipse cx="${low[0].toFixed(1)}" cy="${(low[1] + 2.2).toFixed(1)}" rx="1.5" ry="2" fill="${bulbColors[c++ % 4]}"/>`);
  }
  // Pajarito amarillo en la cumbrera, mirando hacia el rayo.
  body.push(
    `<ellipse cx="50.5" cy="30.6" rx="3.4" ry="2.6" fill="#f2c230"/>`,
    `<circle cx="47.6" cy="27.8" r="2.3" fill="#f2c230"/>`,
    `<path d="M45.6 27.4 L43.4 27 L45.5 28.4 Z" fill="#e8892f"/>`,
    `<circle cx="47.1" cy="27.3" r="0.55" fill="#140f1e"/>`,
    `<path d="M48.3 25.6 L47.6 23.4 M49.3 25.9 L49.6 23.6 M47.4 25.7 L45.9 24" fill="none" stroke="#f2c230" stroke-width="0.9" stroke-linecap="round"/>`,
    `<path d="M53.5 31 L56.4 29.8" fill="none" stroke="#f2c230" stroke-width="1.4" stroke-linecap="round"/>`,
  );
  // Esporas flotando.
  for (const [x, y, r] of [[60, 20, 1], [79, 34, 1.3], [20, 58, 1.1], [82, 62, 0.9], [56, 44, 0.7], [73, 47, 1], [28, 50, 0.8], [64, 86, 1], [40, 87, 0.8]]) {
    body.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="#d9cfee"/>`);
  }
  // Borde de la placa en tinta.
  body.push(`<circle cx="50" cy="50" r="${R}" fill="none" stroke="currentColor" stroke-width="2.6"/>`);
  writeFileSync(
    join(out, '3-tormenta-en-el-tejado.svg'),
    svg(
      'Tormenta en el tejado',
      'La caseta roja de siempre, dibujada a plumilla, pero del otro lado: cielo violeta, un rayo rojo, enredaderas en las paredes y luces de colores en el alero. Arriba, un pajarito amarillo mira la tormenta.',
      body,
    ),
  );
}

console.log('Emblemas en', out);

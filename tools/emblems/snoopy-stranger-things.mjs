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

console.log('Emblemas en', out);

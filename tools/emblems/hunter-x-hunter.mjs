// Emblemas Hunter x Hunter. Genera los SVG en emblemas/hunter-x-hunter/.
// Uso: node tools/emblems/hunter-x-hunter.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HAIR_STREAKS, gonParts, toEmblem } from './gon-figure.mjs';
import { offsetPolygon, ringPath, svg } from './ink.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../emblemas/hunter-x-hunter');
mkdirSync(out, { recursive: true });

const r1 = (v) => Math.round(v * 10) / 10;
const ring = (list) => `M${list.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L')} Z`;
const mirror = (list) => list.map(([x, y]) => [Math.round((100 - x) * 10) / 10, y]);

// ---- 1. Todo a cambio ----
// Gon adulto de espaldas, de la cintura para arriba, en una sola tinta. La
// melena manda: una masa de puntas que cae casi hasta la cintura; unas ranuras
// finas siguen los mechones y dejan ver la tela. Hombros y brazos enormes
// asoman a los lados, y la cintura por debajo de las puntas.
{
  // Mitad derecha de la melena, de la coronilla a la punta central de abajo:
  // pocas puntas grandes arriba, mechones que caen hacia fuera y abajo.
  const right = [
    // Coronilla: puntas hacia arriba.
    [50, 2], [54, 10.5], [59, 2.5], [59.5, 12.5], [66.5, 7.5], [63, 17.5],
    // Laterales: mechones que caen, con la punta más abajo que su valle.
    [71.5, 27], [65, 24.5], [73.5, 39], [66.5, 36.5], [74.5, 52], [67.5, 49], [74, 65],
    [67, 62], [71.5, 78], [64.5, 73], [65.5, 89], [59.5, 80.5], [56, 94],
  ];
  // Un poco de asimetría para que no parezca calcada en espejo.
  const left = mirror(right.slice(1))
    .reverse()
    .map(([x, y], i) => [x + (i % 5 === 2 ? -1.2 : 0), y + (i % 4 === 1 ? 1.4 : 0)]);
  const hair = [...right, [50, 85], ...left];
  // Ranuras entre mechones (huecos), lejos de brazos y cintura.
  const slits = [
    [[44, 22], [45.3, 23], [41.6, 58]],
    [[50.6, 19], [51.9, 20], [51, 61]],
    [[56.8, 24.5], [58, 25.5], [60.4, 56]],
    [[38.4, 30], [39.5, 31], [37, 51]],
    [[61.6, 30.5], [62.6, 31.5], [63.6, 50]],
  ];

  // Hombro y brazo derecho, redondeados; el izquierdo, en espejo.
  const arm = [
    // Del cuello al hombro (trapecio), deltoides redondo y una muesca donde
    // empieza el brazo.
    [60, 29], [67, 30], [74, 31.5], [81, 34], [87, 38.5], [91, 45], [93, 53], [92.6, 60],
    [91.4, 64], [92.4, 72], [92, 84], [91.5, 95], [79, 95], [78.6, 84], [78, 74], [77.2, 66],
    [75.5, 60], [71.5, 50], [66, 42],
  ];
  const waist = [[30, 64], [70, 64], [68, 95], [32, 95]];

  // Cuerpo con un corte fino alrededor de la melena (evenodd: donde el cuerpo y
  // la melena ensanchada se pisan queda hueco; luego la melena se dibuja encima
  // y el hueco que sobra es la separación). Las ranuras van en los dos trazados.
  // Corte de 1,6 alrededor de la melena; la punta se alarga poco al ensanchar.
  const cut = offsetPolygon(hair, 1.6, 1.2);
  const bodyPath = `<path fill-rule="evenodd" d="${[arm, mirror(arm).reverse(), waist, cut, ...slits].map(ring).join(' ')}"/>`;
  const hairPath = `<path fill-rule="evenodd" d="${ring(hair)} ${slits.map(ring).join(' ')}"/>`;

  writeFileSync(
    join(out, '1-todo-a-cambio.svg'),
    svg(
      'Todo a cambio',
      'Una silueta de espaldas, hombros enormes y una melena que no se acaba. Lo que queda después de darlo todo.',
      [bodyPath, hairPath],
    ),
  );
}

// La figura en coordenadas de referencia, con la melena estriada (evenodd).
function gonFigure(fill) {
  const p = gonParts();
  const paint = fill ? ` fill="${fill}"` : '';
  const body = [p.backArm, p.backLeg, p.frontLeg, p.torso, p.shorts, p.head, p.frontArm]
    .map((part) => `<path${paint} d="${part.d}"/>`)
    .join('');
  const hair = `<path${paint} fill-rule="evenodd" d="${p.hair.d} ${HAIR_STREAKS.map(ringPath).join(' ')}"/>`;
  return body + hair;
}

// ---- 2. Por aquí (silueta pura) ----
// Gon adulto de cuerpo entero, casi de perfil, con el puño alzado y la melena
// subiendo en columna. Una sola tinta: la silueta lo dice todo.
{
  writeFileSync(
    join(out, '2-por-aqui.svg'),
    svg(
      'Por aquí',
      'Una figura de pie, casi de perfil, con el puño alzado y una melena que sube recta como una columna de humo.',
      [`<g transform="${toEmblem(0.114, 49, 94)}">${gonFigure()}</g>`],
    ),
  );
}

// ---- 3. Contraluz (sello) ----
// La misma figura en negro, recortada sobre un óvalo dorado; alrededor, un aura
// de llamas negras que se come los bordes. La melena se funde con la oscuridad
// de arriba. Borde del sello en tinta.
{
  const [cx, cy, rx, ry] = [50, 50, 36, 46];
  const N = 240;
  const outer = [];
  const inner = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const ex = Math.cos(a);
    const ey = Math.sin(a);
    outer.push([cx + rx * ex, cy + ry * ey]);
    // Grosor del aura: fino abajo (suelo iluminado), grueso a los lados y arriba.
    const low = Math.max(0, ey); // 1 abajo, 0 arriba y a los lados
    const base = 0.3 - 0.24 * low ** 1.5;
    // Lenguas de llama: picos agudos que se meten hacia dentro y suben.
    const wave = Math.abs(Math.sin(a * 7 + 0.6)) ** 3 * 0.14 + Math.abs(Math.sin(a * 13 + 2.1)) ** 4 * 0.06;
    const f = 1 - base - wave * (1 - 0.8 * low);
    inner.push([cx + rx * f * ex, cy + ry * f * ey - wave * 6 * (1 - low)]);
  }
  const body = [
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#d59f1f"/>`,
    // Resplandor detrás de la figura.
    `<ellipse cx="${cx}" cy="${cy + 6}" rx="${rx * 0.5}" ry="${ry * 0.62}" fill="#e6b43a"/>`,
    `<ellipse cx="${cx}" cy="${cy + 8}" rx="${rx * 0.3}" ry="${ry * 0.44}" fill="#f0c95a"/>`,
    `<g transform="${toEmblem(0.108, 49, 89)}">${gonFigure('#111116')}</g>`,
    `<path fill="#111116" fill-rule="evenodd" d="${ringPath(outer)} ${ringPath(inner)}"/>`,
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="currentColor" stroke-width="2.4"/>`,
  ];
  writeFileSync(
    join(out, '3-contraluz.svg'),
    svg(
      'Contraluz',
      'Una figura negra de pie, puño alzado, recortada contra un óvalo dorado y rodeada de llamas oscuras. La melena sube hasta perderse en la sombra.',
      body,
    ),
  );
}

console.log('Emblemas en', out);

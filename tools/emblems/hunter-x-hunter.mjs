// Emblemas Hunter x Hunter. Genera los SVG en emblemas/hunter-x-hunter/.
// Uso: node tools/emblems/hunter-x-hunter.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offsetPolygon, svg } from './ink.mjs';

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

console.log('Emblemas en', out);

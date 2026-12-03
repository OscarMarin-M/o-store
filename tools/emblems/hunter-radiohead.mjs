// Emblemas Hunter x Hunter × Radiohead. Genera los SVG en emblemas/hunter-radiohead/.
// Uso: node tools/emblems/hunter-radiohead.mjs
//
// Idea: el momento más famoso de una obra pintado con el lenguaje de la otra.
// - Hunter x Hunter: Gon adulto (la transformación), de espaldas: melena negra
//   enorme hasta las rodillas, pantalón corto verde, la caña de pescar.
// - Kid A (Stanley Donwood): montañas triangulares, «pirámides volando sobre
//   nosotros», cielo rojo anaranjado en franjas como de espátula, nieve blanca.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inkStroke, quad, svg } from './ink.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../emblemas/hunter-radiohead');
mkdirSync(out, { recursive: true });

const pts = (list) => list.map(([x, y]) => `${x},${y}`).join(' ');

// ---- 1. Hacia el glaciar ----
{
  const skin = '#c98d63';
  const hair = '#111116';
  const body = [
    // Placa: cielo rojo anaranjado con franjas de espátula.
    `<rect x="8" y="6" width="84" height="88" rx="10" fill="#d9472b"/>`,
    `<rect x="8" y="20" width="84" height="5" fill="#ea6a37"/>`,
    `<rect x="8" y="29" width="84" height="2.4" fill="#f39a52"/>`,
    `<rect x="8" y="35" width="84" height="6" fill="#f6b468"/>`,
    `<path d="M14 14 L38 12.6 M56 16 L86 14.4 M20 33 L44 32" fill="none" stroke="#9c2b22" stroke-width="1.3" stroke-linecap="round"/>`,
    // La pirámide que flota (Kid A).
    `<polygon points="${pts([[23, 12], [30, 24], [16, 24]])}" fill="#1a1418"/>`,
    `<polygon points="${pts([[23, 12], [30, 24], [24, 24]])}" fill="#3a2c33"/>`,
    // Cordillera de picos triangulares, hielo azul pálido con caras en sombra.
    `<polygon points="${pts([[8, 60], [15, 46], [21, 53], [30, 30], [38, 47], [45, 39], [53, 55], [61, 25], [70, 45], [77, 37], [85, 50], [92, 43], [92, 80], [8, 80]])}" fill="#c4d8e4"/>`,
    `<polygon points="${pts([[30, 30], [38, 47], [32, 50], [31, 40]])}" fill="#86a8c0"/>`,
    `<polygon points="${pts([[61, 25], [70, 45], [64, 49], [62, 37]])}" fill="#86a8c0"/>`,
    `<polygon points="${pts([[77, 37], [85, 50], [80, 52]])}" fill="#86a8c0"/>`,
    `<polygon points="${pts([[15, 46], [21, 53], [17, 55]])}" fill="#86a8c0"/>`,
    `<polygon points="${pts([[45, 39], [53, 55], [48, 56]])}" fill="#86a8c0"/>`,
    // Primer plano: nieve blanca espesa, con esquinas de la placa.
    `<path d="M8 74 L20 66 L34 70 L50 63 L66 70 L80 64 L92 69 L92 84 Q92 94 82 94 L18 94 Q8 94 8 84 Z" fill="#f2f5f6"/>`,
    `<path d="M14 82 L30 79 M58 86 L80 82 M36 90 L50 88" fill="none" stroke="#c4d8e4" stroke-width="1.6" stroke-linecap="round"/>`,
  ];

  // Gon adulto de espaldas, de pie en la nieve.
  // Caña de pescar: del puño derecho hacia arriba, con el sedal que cae en curva.
  body.push(
    inkStroke([[64, 58], [83, 11]], { thin: 1.2, thick: 1.8, wobble: 0.15, taper: 0.1, seed: 5 }).replace('<path', '<path fill="#24201f"'),
    inkStroke([[83, 11], ...quad([83, 11], [90, 40], [86, 66])], { thin: 0.6, thick: 0.8, wobble: 0.1, taper: 0.05, seed: 6 }).replace('<path', '<path fill="#f2f5f6"'),
  );
  // Piernas y botas.
  body.push(
    `<path d="M41 62 L46.5 62 L46 73 L41.5 73 Z" fill="${skin}"/>`,
    `<path d="M50.5 62 L56 62 L55.5 73 L51 73 Z" fill="${skin}"/>`,
    `<path d="M40.6 72 L46.6 72 L47.2 76 L40 76 Z" fill="#2c5a34"/>`,
    `<path d="M50.4 72 L56.4 72 L57 76 L49.8 76 Z" fill="#2c5a34"/>`,
    // Pantalón corto verde.
    `<path d="M39 54 L58 54 L58.5 64 L49.5 64 L48.5 60 L47.5 64 L38.5 64 Z" fill="#3f8a46"/>`,
    // Brazos: el izquierdo cuelga, el derecho sujeta la caña.
    `<path d="M35 38 Q31 46 31 56 L34.5 56.5 Q35.5 47 39 41 Z" fill="${skin}"/>`,
    `<path d="M61 38 Q65 46 64.5 56 L61 56.5 Q60.5 47 57.5 41 Z" fill="${skin}"/>`,
    `<circle cx="32.7" cy="57.4" r="2.1" fill="${skin}"/>`,
    `<circle cx="63.2" cy="57.6" r="2.3" fill="${skin}"/>`,
    // Espalda (asoma entre la melena y el pantalón).
    `<path d="M38 40 Q48 36 58 40 L58 55 L38 55 Z" fill="${skin}"/>`,
  );
  // Melena: una masa de puntas que cae hasta los muslos.
  const hairPts = [
    // Coronilla en punta, estrecha.
    [48, 17], [51, 23.5], [54.5, 16.5], [55.5, 24.5], [60, 21.5], [58.5, 28.5],
    // Lado derecho: cae ensanchándose, con puntas hacia fuera y abajo.
    [63, 32], [60, 35], [65, 41], [60.5, 42.5], [64.5, 50], [59.5, 50], [62, 58.5], [57, 56],
    // Puntas que cuelgan hasta los muslos.
    [56.5, 64], [53, 58.5], [51, 66.5], [48.5, 59], [46, 66.5], [44, 58.5], [40.5, 64], [40, 56],
    // Lado izquierdo, de vuelta arriba.
    [35, 58.5], [37.5, 50], [32.5, 50], [36.5, 42.5], [31.5, 41], [36.5, 35], [33.5, 32],
    [38, 28.5], [36.5, 21.5], [41, 24.5], [42, 16.5], [45, 23.5],
  ];
  body.push(`<polygon points="${pts(hairPts)}" fill="${hair}"/>`);
  // Brillo del pelo: unas pocas líneas de tinta (cambian con la tela).
  body.push(
    `<path d="M44.5 29 L44 47 M51.5 27 L52 49 M56.5 34 L57 46" fill="none" stroke="#3a3a46" stroke-width="1.1" stroke-linecap="round"/>`,
  );
  // Borde de la placa en tinta.
  body.push(`<rect x="8" y="6" width="84" height="88" rx="10" fill="none" stroke="currentColor" stroke-width="2.6"/>`);

  writeFileSync(
    join(out, '1-hacia-el-glaciar.svg'),
    svg(
      'Hacia el glaciar',
      'Un chico de melena imposible, caña al hombro, frente a una cordillera de picos triangulares bajo un cielo naranja; arriba flota una pirámide negra. Un final de arco pintado como la portada de un disco.',
      body,
    ),
  );
}

console.log('Emblemas en', out);

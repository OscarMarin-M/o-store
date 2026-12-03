// Figura de Gon adulto de pie, casi de perfil, puño alzado y la melena en
// columna hacia arriba. Dibujada a mano a partir de medidas de pose de una
// viñeta de referencia (cabeza, hombros, puños, rodillas, pies), con formas
// propias simplificadas: no es un calco.
//
// Coordenadas en «píxeles de referencia» (lienzo de 455×672; los pies tocan
// y = 640). `toEmblem` las lleva a la caja de 100×100.
import { smooth } from './ink.mjs';

/** Partes de la figura; cada una es una forma cerrada suave. */
export function gonParts() {
  // Melena: columna que sube desde la cabeza y se abre un poco arriba, con
  // puntas sueltas en la parte alta.
  const hair = smooth(
    [
      // Borde izquierdo subiendo desde la cabeza, abriéndose.
      [198, 168], [190, 130], [183, 80], [177, 30], [168, -20], [157, -62],
      // Mechones de distintas alturas, finos y con valles hondos.
      [138, -106], [166, -74], [162, -128], [184, -86], [190, -140], [204, -92],
      [214, -124], [226, -88], [240, -136], [248, -82], [272, -114],
      // Borde derecho bajando hasta la nuca.
      [264, -60], [258, -10], [252, 40], [248, 90], [246, 130], [252, 156],
      [238, 150], [222, 146],
    ],
    { sharp: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], tension: 0.9 },
  );
  // Cabeza de perfil mirando a la derecha (nariz y mentón apenas marcados).
  const head = smooth(
    [[208, 150], [232, 140], [250, 150], [256, 160], [252, 166], [254, 172], [246, 182], [230, 186], [212, 178]],
    { tension: 0.9 },
  );
  // Torso: espalda a la izquierda, pecho a la derecha; cintura estrecha.
  const torso = smooth(
    [
      [222, 178], [238, 190], [250, 204], [254, 232], [246, 262], [240, 296], [238, 324],
      [168, 326], [166, 296], [158, 258], [148, 222], [152, 200], [186, 186],
    ],
    { tension: 0.9 },
  );
  // Brazo de atrás, colgando con el puño cerrado.
  const backArm = smooth(
    [
      [152, 196], [136, 210], [124, 244], [118, 290], [118, 330], [116, 356], [118, 386],
      [136, 396], [156, 386], [156, 360], [150, 332], [152, 296], [160, 258], [166, 226],
    ],
    { tension: 0.9 },
  );
  // Brazo de delante, alzado: hombro, codo adelantado y puño a la altura del mentón.
  const frontArm = smooth(
    [
      [226, 194], [250, 200], [270, 228], [286, 256], [290, 236], [298, 212], [296, 194],
      [300, 174], [322, 170], [334, 190], [328, 216], [316, 236], [302, 270], [286, 290],
      [262, 286], [240, 252],
    ],
    { tension: 0.85 },
  );
  // Pantalón corto, algo acampanado, con la separación entre piernas.
  const shorts = smooth(
    [[166, 316], [240, 316], [256, 350], [268, 384], [222, 392], [206, 368], [196, 392], [160, 390], [158, 352]],
    { sharp: [5], tension: 0.8 },
  );
  // Pierna de atrás.
  const backLeg = smooth(
    [
      [160, 380], [200, 384], [198, 430], [192, 470], [196, 518], [184, 570], [172, 610],
      [168, 628], [150, 641], [114, 641], [116, 630], [144, 618], [144, 590], [148, 540],
      [150, 500], [154, 460], [154, 420],
    ],
    { tension: 0.85 },
  );
  // Pierna de delante.
  const frontLeg = smooth(
    [
      [212, 382], [262, 382], [254, 430], [236, 476], [244, 520], [250, 566], [248, 604],
      [264, 612], [302, 618], [306, 629], [272, 633], [230, 633], [220, 618], [218, 578],
      [206, 530], [200, 484], [204, 430],
    ],
    { tension: 0.85 },
  );
  return { hair, head, torso, backArm, frontArm, shorts, backLeg, frontLeg };
}

/** Estrías de la melena (huecos finos), en las mismas coordenadas. */
export const HAIR_STREAKS = [
  [[192, 90], [198, 90], [186, -70]],
  [[220, 124], [226, 124], [222, -96]],
  [[240, 70], [245, 70], [252, -80]],
];

/** Matriz que lleva la figura a la caja del emblema: escala `s`, centro en `cx`, pies en `feetY`. */
export function toEmblem(s, cx = 50, feetY = 94) {
  const tx = cx - 215 * s;
  const ty = feetY - 640 * s;
  return `matrix(${s} 0 0 ${s} ${Math.round(tx * 100) / 100} ${Math.round(ty * 100) / 100})`;
}

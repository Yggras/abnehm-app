import type { Stage } from '@abnehm/game-rules/catalog';

import { opacity, size } from '../design';
import {
  ball,
  box,
  dome,
  dot,
  leaf,
  pennant,
  post,
  pyramidRoof,
  rect,
  shadeRect,
  shadow,
  trunk,
  type ArtPoint,
  type ArtPrimitive,
  type ArtTone,
  type Motif,
} from './art-shapes';

// Grafiken der Entdeckungs-Baupläne und der Entdeckungs-Deko der Gebiete 2–7 (#205; Katalog:
// `packages/game-rules/content/areas.ts`). Gebiet 1 steht in `art.ts` (#204). Stil wie im Design-System › Insel:
// flächig, Licht von links oben, mittig auf dem Feld und höchstens zwei Felder hoch; jede Stufe bekommt ein
// sichtbares Detail dazu, größer macht sie `art.ts`. Immergrüne Pflanzen (Strandhafer, Seekiefer, Hauswurz, Efeu,
// Mangrove) bleiben in `island-foliage`, Laubgehölze tragen das Laub der Jahreszeit (`laub`). Motive, Maße und
// Farbwahl sind Designwerte aus #205, nicht belegt.

const tile = size.islandTile;

/** Immergrünes Grün: bleibt in jeder Jahreszeit gleich. */
const evergreen = 'islandFoliage' satisfies ArtTone;

/** Raute flach auf dem Boden mit halber Breite `a` um (x, y), etwa Wasser oder ein Sandhaufen. */
function patch(x: number, y: number, a: number, tone: ArtTone): ArtPrimitive {
  return { type: 'flaeche', points: [{ x, y: y - a / 2 }, { x: x + a, y }, { x, y: y + a / 2 }, { x: x - a, y }], tone };
}

/** Wasserfläche mit sichtbarer, dunklerer Vorderkante. */
function pool(a: number): ArtPrimitive[] {
  const b = a / 2;
  return [
    patch(0, 0, a, 'islandWater'),
    { type: 'flaeche', points: [{ x: 0, y: b }, { x: a, y: 0 }, { x: a, y: 1.5 }, { x: 0, y: b + 1.5 }], tone: 'islandWaterDeep' },
    { type: 'flaeche', points: [{ x: -a, y: 0 }, { x: 0, y: b }, { x: 0, y: b + 1.5 }, { x: -a, y: 1.5 }], tone: 'islandWaterDeep' },
  ];
}

/** Schräger Stab von `from` nach `to`, `w` breit, etwa ein Ruder oder ein Ast. */
function stick(from: ArtPoint, to: ArtPoint, w: number, tone: ArtTone): ArtPrimitive {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy);
  const [nx, ny] = [(-dy / length) * (w / 2), (dx / length) * (w / 2)];
  return {
    type: 'flaeche',
    points: [{ x: from.x + nx, y: from.y + ny }, { x: to.x + nx, y: to.y + ny }, { x: to.x - nx, y: to.y - ny }, { x: from.x - nx, y: from.y - ny }],
    tone,
  };
}

/** Spitzes Blatt oder Halm vom Fuß `from` zur Spitze `to`, `w` breit am Fuß. */
function blade(from: ArtPoint, to: ArtPoint, w: number, tone: ArtTone): ArtPrimitive {
  return { type: 'flaeche', points: [{ x: from.x - w / 2, y: from.y }, to, { x: from.x + w / 2, y: from.y }], tone };
}

// --- Kieselbucht (Level 8) ----------------------------------------------------------------------------

/** Ruderboot: ein Holzboot auf dem Gras; Stufe 2 mit Sitzbank und Rudern, Stufe 3 mit Wimpel am Bug. */
function ruderboot(stage: Stage): ArtPrimitive[] {
  const hull = [{ x: -21, y: -6 }, { x: -14, y: -11 }, { x: 14, y: -11 }, { x: 21, y: -6 }, { x: 14, y: 1 }, { x: -14, y: 1 }];
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.55),
    { type: 'flaeche', points: hull, tone: 'islandWood' },
    { type: 'flaeche', points: [{ x: -21, y: -6 }, { x: 21, y: -6 }, { x: 14, y: 1 }, { x: -14, y: 1 }], tone: 'ink', opacity: opacity.shadeLeft },
    { type: 'oval', x: -15, y: -11, width: 30, height: 6, tone: 'islandEarth' },
  ];
  if (stage >= 2) {
    drawing.push(
      rect(-2, -11, 4, 6, 'islandSand'),
      stick({ x: -6, y: -9 }, { x: -22, y: 2 }, 2, 'islandSand'),
      stick({ x: 6, y: -9 }, { x: 22, y: 2 }, 2, 'islandSand'),
    );
  }
  if (stage >= 3) drawing.push(...pennant(14, -26, 17, 6, 'islandRoof'));
  return drawing;
}

/** Netzgestell: ein Fischernetz zwischen zwei Pfosten; Stufe 2 mit Schwimmern, Stufe 3 mit einem Korb davor. */
function netzgestell(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.5),
    { type: 'flaeche', points: [{ x: -12, y: -26 }, { x: 12, y: -26 }, { x: 10, y: -8 }, { x: -10, y: -8 }], tone: 'islandStone', opacity: 0.55 },
    ...[-6, 0, 6].map((x) => rect(x - 0.5, -26, 1, 18, 'islandStone')),
    ...[-20, -14].map((y) => rect(-11, y - 0.5, 22, 1, 'islandStone')),
    post(-13, 0, 30, 2.5, 'islandWood'),
    post(13, 0, 30, 2.5, 'islandWood'),
    rect(-14, -30, 28, 2.5, 'islandWood'),
  ];
  if (stage >= 2) drawing.push(dot(-6, -8, 2.2, 'islandRoof'), dot(0, -8, 2.2, 'islandLamp'), dot(6, -8, 2.2, 'islandRoof'));
  if (stage >= 3) drawing.push(...box({ x: 0, y: 4 }, 6, 5, 'islandWater', 'islandWood'), dot(-2, -3, 1.6, 'islandStone'));
  return drawing;
}

/** Strandhafer: Grasbüschel auf einem Sandhügel; Stufe 2 mit mehr Halmen, Stufe 3 mit Ähren. */
function strandhafer(stage: Stage): ArtPrimitive[] {
  const tuft = (x: number, h: number): ArtPrimitive[] => [
    blade({ x, y: -3 }, { x: x - 5, y: -3 - h * 0.8 }, 2.4, evergreen),
    blade({ x, y: -3 }, { x: x + 1, y: -3 - h }, 2.4, evergreen),
    blade({ x, y: -3 }, { x: x + 6, y: -3 - h * 0.7 }, 2.4, evergreen),
  ];
  const drawing: ArtPrimitive[] = [{ type: 'oval', x: -16, y: -8, width: 32, height: 12, tone: 'islandSand' }, { type: 'halbkreis', x: 0, y: -2, r: 6, tone: 'ink', opacity: opacity.shadeRight }, ...tuft(-5, 18), ...tuft(6, 15)];
  if (stage >= 2) drawing.push(...tuft(0, 24));
  if (stage >= 3) drawing.push({ type: 'oval', x: -0.5, y: -31, width: 3, height: 8, tone: 'islandSand' }, { type: 'oval', x: -10.5, y: -21, width: 3, height: 7, tone: 'islandSand' });
  return drawing;
}

/** Zackiger Busch um (x, y), Radius r: ein Stern aus acht Spitzen. */
function spiky(x: number, y: number, r: number, tone: ArtTone): ArtPrimitive[] {
  const points = Array.from({ length: 16 }, (_, index) => {
    const angle = (Math.PI * index) / 8;
    const radius = index % 2 === 0 ? r : r * 0.72;
    return { x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle) * 0.9 };
  });
  return [{ type: 'flaeche', points, tone }, { type: 'halbkreis', x, y, r: r * 0.72, tone: 'ink', opacity: opacity.shadeRight }];
}

/** Sanddorn: ein dorniger Strauch voller orangefarbener Beeren; Stufe 2 dichter, Stufe 3 mit einem Zweig am Boden. */
function sanddorn(stage: Stage): ArtPrimitive[] {
  const berries = (points: readonly (readonly [number, number])[]) => points.map(([x, y]) => dot(x, y, 1.6, 'islandFoliageAutumn'));
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...trunk(6, 3), ...spiky(0, -15, 12, 'laub'), ...berries([[-5, -17], [-1, -12], [4, -18], [6, -12], [-7, -11]])];
  if (stage >= 2) drawing.push(...spiky(-4, -25, 7, 'laub'), ...berries([[-6, -26], [-2, -23]]));
  if (stage >= 3) drawing.push(stick({ x: 6, y: 3 }, { x: 16, y: 0 }, 1.5, 'islandEarth'), ...berries([[12, 0], [15, -1]]));
  return drawing;
}

// --- Waldrand (Level 13) ------------------------------------------------------------------------------

/** Stirnseite eines Holzscheits an (x, y). */
function logEnd(x: number, y: number, r: number): ArtPrimitive[] {
  return [dot(x, y, r, 'islandWood'), dot(x - 0.5, y - 0.5, r * 0.6, 'islandSand')];
}

/** Holzstapel: Scheite übereinander; Stufe 2 eine Lage höher, Stufe 3 mit Hackklotz und Beil. */
function holzstapel(stage: Stage): ArtPrimitive[] {
  const layers = stage >= 2 ? 3 : 2;
  const r = 4.5;
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.55),
    // Der Stapel reicht nach hinten oben, die Stirnseiten zeigen nach links vorn.
    { type: 'flaeche', points: [{ x: -14, y: -2 }, { x: -4, y: -2 - 2 * r * layers }, { x: 12, y: -10 - 2 * r * layers }, { x: 12, y: -10 }, { x: 0, y: -2 }], tone: 'islandEarth' },
    { type: 'flaeche', points: [{ x: 0, y: -2 }, { x: 12, y: -10 }, { x: 12, y: -10 - 2 * r * layers }, { x: 0, y: -2 - 2 * r * layers }], tone: 'ink', opacity: opacity.shadeRight },
  ];
  for (let layer = 0; layer < layers; layer += 1) {
    const count = layers - layer + 1;
    for (let index = 0; index < count; index += 1) drawing.push(...logEnd(-14 + r + layer * r + index * 2 * r - 2, -r - layer * 2 * r * 0.85, r));
  }
  if (stage >= 3) drawing.push(...box({ x: 15, y: 3 }, 4, 5, 'islandSand', 'islandWood'), stick({ x: 14, y: -2 }, { x: 18, y: -9 }, 1.5, 'islandWood'), rect(16, -11, 4, 3, 'islandStone'));
  return drawing;
}

/** Hochsitz: ein Ansitz auf vier Beinen; Stufe 2 mit Kanzel, Stufe 3 mit Dach und Leiter. */
function hochsitz(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    stick({ x: -12, y: 0 }, { x: -7, y: -24 }, 2.2, 'islandWood'),
    stick({ x: 12, y: 0 }, { x: 7, y: -24 }, 2.2, 'islandWood'),
    stick({ x: -6, y: 4 }, { x: -4, y: -22 }, 2.2, 'islandWood'),
    stick({ x: 6, y: 4 }, { x: 4, y: -22 }, 2.2, 'islandWood'),
    ...box({ x: 0, y: -22 }, 11, 2, 'islandWood', 'islandWood'),
    stick({ x: -11, y: -8 }, { x: 11, y: -14 }, 1.4, 'islandWood'),
  ];
  if (stage >= 2) drawing.push(...box({ x: 0, y: -24 }, 9, 10, 'islandWood', 'islandWood'), rect(-6, -31, 5, 3, 'ink'));
  if (stage >= 3) {
    drawing.push(...pyramidRoof({ x: 0, y: -24 }, 10, 10, 8, 'islandRoofAlt'));
    drawing.push(stick({ x: -16, y: 3 }, { x: -9, y: -22 }, 1.2, 'islandSand'), stick({ x: -12, y: 4 }, { x: -6, y: -21 }, 1.2, 'islandSand'));
  }
  return drawing;
}

/** Moospolster: bemooste Steine; Stufe 2 mit einem zweiten Stein, Stufe 3 mit kleinen weißen Blüten. */
function moospolster(stage: Stage): ArtPrimitive[] {
  const stone = (x: number, y: number, r: number): ArtPrimitive[] => [...ball(x, y, r, 'islandStone'), { type: 'oval', x: x - r, y: y - r - 1, width: 2 * r, height: r, tone: evergreen }];
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...stone(-4, -6, 9)];
  if (stage >= 2) drawing.push(...stone(9, -3, 6));
  if (stage >= 3) drawing.push(dot(-8, -15, 1.4, 'surfaceCard'), dot(-2, -16, 1.4, 'surfaceCard'), dot(8, -9, 1.4, 'surfaceCard'));
  return drawing;
}

/** Holunder: ein Strauch mit weißen Blütendolden; Stufe 2 mit mehr Dolden, Stufe 3 mit dunklen Beeren. */
function holunder(stage: Stage): ArtPrimitive[] {
  const umbel = (x: number, y: number): ArtPrimitive => ({ type: 'oval', x: x - 4, y: y - 1.5, width: 8, height: 3, tone: 'surfaceCard' });
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...trunk(10, 3), ...ball(-4, -20, 10, 'laub'), ...ball(6, -18, 9, 'laub'), umbel(-6, -24), umbel(5, -19)];
  if (stage >= 2) drawing.push(umbel(-1, -14), umbel(8, -26));
  if (stage >= 3) drawing.push(dot(-9, -16, 1.4, 'ink'), dot(-7, -14, 1.4, 'ink'), dot(10, -14, 1.4, 'ink'));
  return drawing;
}

// --- Dünenstrand (Level 19) ---------------------------------------------------------------------------

/** Strandkorb: Korb mit Haube und Sitz; Stufe 2 mit Streifen, Stufe 3 mit Fußbank und Handtuch. */
function strandkorb(stage: Stage): ArtPrimitive[] {
  const hood = [{ x: -13, y: -12 }, ...dome(0, -30, 13, 8), { x: 13, y: -12 }];
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    ...box({ x: 0, y: 0 }, 13, 12, 'islandSand', 'islandWood'),
    { type: 'flaeche', points: hood, tone: 'islandRoofAlt' },
    { type: 'flaeche', points: [{ x: -9, y: -14 }, ...dome(0, -28, 9, 5), { x: 9, y: -14 }], tone: 'ink', opacity: opacity.shadeLeft },
    { type: 'flaeche', points: [{ x: 0, y: -38 }, ...dome(0, -30, 13, 8, 0.5, 1), { x: 13, y: -12 }, { x: 0, y: -12 }], tone: 'ink', opacity: opacity.shadeRight },
  ];
  if (stage >= 2) drawing.push(rect(-13, -22, 26, 2.5, 'surfaceCard'), rect(-13, -16, 26, 2.5, 'surfaceCard'));
  if (stage >= 3) drawing.push(...box({ x: -6, y: 9 }, 6, 3, 'islandSand', 'islandWood'), rect(4, -6, 9, 4, 'islandRoof'));
  return drawing;
}

/** Sonnenschirm: Mast mit Schirm; Stufe 2 mit Streifen, Stufe 3 mit Handtuch und Eimer. */
function sonnenschirm(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.55),
    post(0, 0, 32, 2, 'islandWood'),
    { type: 'flaeche', points: [{ x: -20, y: -26 }, ...dome(0, -26, 20, 10), { x: 20, y: -26 }], tone: 'islandRoof' },
    { type: 'flaeche', points: dome(0, -26, 20, 10, 0.5, 1).concat([{ x: 0, y: -26 }]), tone: 'ink', opacity: opacity.shadeRight },
  ];
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -12, y: -26 }, ...dome(0, -26, 20, 10, 0.2, 0.35), { x: -5, y: -26 }], tone: 'surfaceCard' },
      { type: 'flaeche', points: [{ x: 5, y: -26 }, ...dome(0, -26, 20, 10, 0.65, 0.8), { x: 12, y: -26 }], tone: 'surfaceCard' },
    );
  }
  if (stage >= 3) drawing.push(patch(-9, 2, 9, 'islandRoofAlt'), ...box({ x: 11, y: 2 }, 3, 5, 'islandLamp', 'islandLamp'));
  return drawing;
}

/** Distelkopf: eine stachelige Kugel an (x, y). */
function thistle(x: number, y: number, r: number): ArtPrimitive[] {
  return [rect(x - 0.6, y, 1.2, -y, evergreen), ...spiky(x, y, r, 'islandRoofAlt')];
}

/** Stranddistel: silbrige, stachelige Blätter mit blauen Köpfen; Stufe 2 mit drittem Kopf, Stufe 3 mit Muschel. */
function stranddistel(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.4),
    blade({ x: -2, y: 0 }, { x: -14, y: -8 }, 5, 'islandStone'),
    blade({ x: 2, y: 0 }, { x: 13, y: -9 }, 5, 'islandStone'),
    blade({ x: 0, y: 0 }, { x: -3, y: -12 }, 5, 'islandStone'),
    ...thistle(-5, -18, 4),
    ...thistle(5, -22, 4),
  ];
  if (stage >= 2) drawing.push(...thistle(0, -30, 3.5));
  if (stage >= 3) drawing.push({ type: 'flaeche', points: [{ x: 9, y: 3 }, { x: 11, y: -1 }, { x: 15, y: -2 }, { x: 17, y: 1 }, { x: 14, y: 4 }], tone: 'islandSand' });
  return drawing;
}

/** Seekiefer: ein vom Wind geneigter Stamm mit flacher, immergrüner Krone; jede Stufe eine Lage Krone mehr. */
function seekiefer(stage: Stage): ArtPrimitive[] {
  const crown = (x: number, y: number, width: number): ArtPrimitive[] => [
    { type: 'oval', x: x - width / 2, y: y - 5, width, height: 10, tone: evergreen },
    { type: 'flaeche', points: [{ x, y: y + 5 }, { x: x + width / 2, y }, { x: x + width / 2 - 2, y: y + 3 }], tone: 'ink', opacity: opacity.shadeRight },
  ];
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    { type: 'flaeche', points: [{ x: -2, y: 0 }, { x: 2, y: 0 }, { x: 7, y: -24 }, { x: 4, y: -25 }], tone: 'islandEarth' },
    ...crown(4, -28, 30),
  ];
  if (stage >= 2) drawing.push(...crown(-6, -22, 16));
  if (stage >= 3) drawing.push(...crown(9, -36, 18), dot(-3, -18, 1.8, 'islandEarth'));
  return drawing;
}

// --- Steingarten (Level 26) ---------------------------------------------------------------------------

/** Rosenbogen: ein Holzbogen; Stufe 2 berankt, Stufe 3 mit Rosen. */
function rosenbogen(stage: Stage): ArtPrimitive[] {
  const outer = dome(0, -24, 14, 12);
  const inner = dome(0, -24, 11, 9);
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    post(-12.5, 0, 24, 3, 'islandWood'),
    post(12.5, 0, 24, 3, 'islandWood'),
    { type: 'flaeche', points: [...outer, ...[...inner].reverse()], tone: 'islandWood' },
    shadeRect(12.5, -24, 1.5, 24),
  ];
  if (stage >= 2) drawing.push(leaf(-12, -18, 6, 9), leaf(12, -14, 6, 9), leaf(-7, -33, 8, 5), leaf(7, -34, 8, 5));
  if (stage >= 3) drawing.push(dot(-12, -20, 2.2, 'islandRoof'), dot(-6, -34, 2.2, 'islandRoof'), dot(8, -33, 2.2, 'islandRoof'), dot(12, -12, 2.2, 'islandRoof'));
  return drawing;
}

/** Steinbrücke: ein gewölbter Steinbogen über einem Bach; Stufe 2 mit Geländerpfosten, Stufe 3 mit Blumentöpfen. */
function steinbruecke(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    ...pool(20),
    { type: 'flaeche', points: [{ x: -20, y: -2 }, { x: -16, y: -10 }, ...dome(0, -10, 16, 6).slice(1, -1), { x: 16, y: -10 }, { x: 20, y: -2 }, { x: 20, y: 2 }, { x: -20, y: 2 }], tone: 'islandStone' },
    { type: 'flaeche', points: [{ x: -8, y: 2 }, ...dome(0, 2, 8, 7), { x: 8, y: 2 }], tone: 'islandWaterDeep' },
    { type: 'flaeche', points: [{ x: 0, y: -16 }, ...dome(0, -10, 16, 6, 0.5, 1).slice(1, -1), { x: 16, y: -10 }, { x: 20, y: -2 }, { x: 20, y: 2 }, { x: 8, y: 2 }], tone: 'ink', opacity: opacity.shadeRight },
  ];
  if (stage >= 2) drawing.push(post(-15, -9, 8, 2.5, 'islandStone'), post(15, -9, 8, 2.5, 'islandStone'), post(-5, -15, 7, 2, 'islandStone'), post(5, -15, 7, 2, 'islandStone'));
  if (stage >= 3) drawing.push(...box({ x: -18, y: 4 }, 3, 4, 'islandEarth', 'islandRoof'), dot(-18, -3, 2.5, 'islandRoof'));
  return drawing;
}

/** Rosette einer Hauswurz an (x, y): spitze Blätter im Kreis mit rötlichen Spitzen. */
function rosette(x: number, y: number, r: number): ArtPrimitive[] {
  const points = Array.from({ length: 14 }, (_, index) => {
    const angle = (Math.PI * index) / 7;
    const radius = index % 2 === 0 ? r : r * 0.45;
    return { x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle) * 0.6 };
  });
  return [{ type: 'flaeche', points, tone: evergreen }, dot(x, y, r * 0.3, 'islandRoof')];
}

/** Hauswurz: Rosetten in einer Steinschale; Stufe 2 mit zweiter Rosette, Stufe 3 mit Blütenstiel. */
function hauswurz(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...box({ x: 0, y: 0 }, 14, 6, 'islandEarth', 'islandStone'), ...rosette(-4, -9, 7)];
  if (stage >= 2) drawing.push(...rosette(6, -6, 5));
  if (stage >= 3) drawing.push(rect(-4.5, -26, 1.5, 16, evergreen), dot(-3.75, -27, 3, 'islandRoof'));
  return drawing;
}

/** Efeuranke: Efeu an einem Holzpfahl; Stufe 2 dichter, Stufe 3 mit einer Krone aus Efeu. */
function efeuranke(stage: Stage): ArtPrimitive[] {
  const ivy = (points: readonly (readonly [number, number])[]) => points.map(([x, y]) => leaf(x, y, 5, 3.5, evergreen));
  const drawing: ArtPrimitive[] = [shadow(tile * 0.2), ...box({ x: 0, y: 0 }, 3, 34, 'islandWood', 'islandWood'), ...ivy([[-2, -4], [2, -10], [-3, -16], [1, -23]])];
  if (stage >= 2) drawing.push(...ivy([[3, -2], [-2, -12], [3, -19], [-2, -28]]));
  if (stage >= 3) drawing.push(...ball(0, -38, 6, evergreen));
  return drawing;
}

// --- Windhöhe (Level 34) ------------------------------------------------------------------------------

/** Windmühle: ein Turm mit Kappe und vier Flügeln; Stufe 2 mit Tür und Fenster, Stufe 3 mit Mehlsäcken. */
function windmuehle(stage: Stage): ArtPrimitive[] {
  const hub = { x: 0, y: -32 };
  const sail = (angle: number): ArtPrimitive => {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const along = (t: number, side: number) => ({ x: hub.x + dx * t - dy * side, y: hub.y + dy * t + dx * side });
    return { type: 'flaeche', points: [along(3, -2.5), along(14, -2.5), along(14, 2.5), along(3, 2.5)], tone: 'surfaceCard' };
  };
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.4),
    { type: 'flaeche', points: [{ x: -9, y: 0 }, { x: -6, y: -28 }, { x: 6, y: -28 }, { x: 9, y: 0 }], tone: 'islandSand' },
    { type: 'flaeche', points: [{ x: 0, y: -28 }, { x: 6, y: -28 }, { x: 9, y: 0 }, { x: 0, y: 0 }], tone: 'ink', opacity: opacity.shadeRight },
    { type: 'flaeche', points: [{ x: -8, y: -28 }, ...dome(0, -28, 8, 6), { x: 8, y: -28 }], tone: 'islandRoof' },
    ...[Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4].map(sail),
    dot(hub.x, hub.y, 2, 'islandWood'),
  ];
  if (stage >= 2) drawing.push(rect(-3, -9, 5, 9, 'islandWood'), rect(-2, -21, 3, 3, 'ink'));
  if (stage >= 3) drawing.push(...box({ x: 10, y: 1 }, 3.5, 5, 'surfaceCard', 'islandSand'), ...box({ x: 13, y: 4 }, 3.5, 5, 'surfaceCard', 'islandSand'));
  return drawing;
}

/** Wetterhahn: ein Mast mit Windrichtungspfeil; Stufe 2 mit Hahn darauf, Stufe 3 mit Windrose. */
function wetterhahn(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.25),
    ...box({ x: 0, y: 0 }, 4, 3, 'islandStone', 'islandStone'),
    post(0, -3, 30, 2, 'islandWood'),
    rect(-12, -28, 22, 1.6, 'islandWood'),
    { type: 'flaeche', points: [{ x: 10, y: -30.5 }, { x: 15, y: -27.2 }, { x: 10, y: -24 }], tone: 'islandWood' },
    { type: 'flaeche', points: [{ x: -12, y: -31 }, { x: -9, y: -27.2 }, { x: -12, y: -23.5 }, { x: -15, y: -23.5 }, { x: -13, y: -27.2 }, { x: -15, y: -31 }], tone: 'islandWood' },
  ];
  if (stage >= 2) {
    drawing.push(
      { type: 'oval', x: -6, y: -42, width: 11, height: 8, tone: 'islandRoof' },
      dot(5, -43, 3, 'islandRoof'),
      { type: 'flaeche', points: [{ x: -6, y: -40 }, { x: -11, y: -48 }, { x: -4, y: -42 }], tone: 'islandRoof' },
      { type: 'flaeche', points: [{ x: 7.5, y: -44 }, { x: 11, y: -43 }, { x: 7.5, y: -42 }], tone: 'islandLamp' },
    );
  }
  if (stage >= 3) drawing.push(rect(-8, -17, 16, 1.4, 'islandWood'), rect(-0.7, -21, 1.4, 8, 'islandWood'), dot(-8, -16.3, 1.4, 'islandLamp'), dot(8, -16.3, 1.4, 'islandLamp'));
  return drawing;
}

/** Pusteblume an (x, y): Stiel und Samenkugel. */
function dandelion(x: number, y: number, r: number): ArtPrimitive[] {
  return [rect(x - 0.6, y, 1.2, -y, 'laub'), dot(x, y, r, 'surfaceCard'), dot(x, y, r * 0.3, 'islandStone')];
}

/** Pusteblumen: zwei Samenkugeln; Stufe 2 mit einer dritten und Blättern, Stufe 3 mit fliegenden Samen. */
function pusteblumen(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [leaf(-4, -1, 10, 3), leaf(5, 0, 10, 3), ...dandelion(-6, -22, 5), ...dandelion(5, -27, 5.5)];
  if (stage >= 2) drawing.push(...dandelion(1, -14, 4), leaf(-10, -3, 8, 2.5));
  if (stage >= 3) drawing.push(dot(13, -34, 1.2, 'surfaceCard'), dot(16, -30, 1, 'surfaceCard'), dot(11, -39, 1, 'surfaceCard'));
  return drawing;
}

/** Mohnblüte an (x, y): Stiel, rote Blüte und dunkle Mitte. */
function poppy(x: number, y: number, r: number): ArtPrimitive[] {
  return [rect(x - 0.6, y, 1.2, -y, 'laub'), dot(x, y, r, 'islandRoof'), { type: 'halbkreis', x, y, r, tone: 'ink', opacity: opacity.shadeRight }, dot(x, y, r * 0.35, 'ink')];
}

/** Mohnblumen: drei Blüten; Stufe 2 mit zwei mehr, Stufe 3 mit Getreideähren dazwischen. */
function mohnblumen(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [...poppy(-7, -14, 4), ...poppy(1, -20, 4.5), ...poppy(8, -12, 4)];
  if (stage >= 2) drawing.push(...poppy(-2, -8, 3.5), ...poppy(12, -22, 3.5));
  if (stage >= 3) drawing.push(rect(-12.6, -24, 1.2, 24, 'islandSand'), { type: 'oval', x: -14.5, y: -30, width: 5, height: 9, tone: 'islandSand' });
  return drawing;
}

// --- Lagunenriff (Level 43) ---------------------------------------------------------------------------

/** Pfahlhütte: Hütte auf Pfählen über Wasser; Stufe 2 mit Schilfdach, Stufe 3 mit Leiter und Wimpel. */
function pfahlhuette(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    ...pool(18),
    ...[-12, -4, 4, 12].map((x) => post(x, Math.abs(x) === 4 ? 5 : 1, Math.abs(x) === 4 ? 15 : 11, 2, 'islandWood')),
    ...box({ x: 0, y: -10 }, 13, 2, 'islandWood', 'islandWood'),
    ...box({ x: 0, y: -12 }, 10, 10, 'islandSand', 'islandWood'),
    rect(-7, -19, 4, 6, 'ink'),
  ];
  if (stage >= 2) drawing.push(...pyramidRoof({ x: 0, y: -12 }, 11, 10, 9, 'islandSand'));
  if (stage >= 3) drawing.push(stick({ x: -18, y: 4 }, { x: -12, y: -10 }, 1.2, 'islandWood'), stick({ x: -15, y: 5 }, { x: -9, y: -9 }, 1.2, 'islandWood'), ...pennant(0, -38, 7, 5, 'islandRoofAlt'));
  return drawing;
}

/** Schatztruhe: eine Holztruhe; Stufe 2 offen mit Gold, Stufe 3 mit Münzen und einer Perle davor. */
function schatztruhe(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...box({ x: 0, y: 0 }, 13, 10, 'islandWood', 'islandWood'), rect(-13.5, -7, 27, 2, 'islandLamp')];
  if (stage === 1) drawing.push({ type: 'flaeche', points: [{ x: -13, y: -10 }, ...dome(0, -16, 13, 6).slice(1, -1), { x: 13, y: -10 }], tone: 'islandWood' });
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: 0, y: -16.5 }, { x: 13, y: -10 }, { x: 0, y: -3.5 }, { x: -13, y: -10 }], tone: 'islandLamp' },
      { type: 'flaeche', points: [{ x: -13, y: -10 }, { x: 0, y: -16.5 }, { x: 0, y: -30 }, { x: -13, y: -23 }], tone: 'islandWood' },
      ...ball(-3, -12, 2.5, 'islandLamp'),
    );
  }
  if (stage >= 3) drawing.push(dot(9, 7, 2, 'islandLamp'), dot(13, 5, 2, 'islandLamp'), ...ball(-12, 6, 2, 'surfaceCard'));
  return drawing;
}

/** Korallenast an (x, y): ein verzweigter Stamm. */
function coral(x: number, y: number, h: number, tone: ArtTone): ArtPrimitive[] {
  return [
    stick({ x, y }, { x, y: y - h }, 2.4, tone),
    stick({ x, y: y - h * 0.4 }, { x: x - h * 0.35, y: y - h * 0.8 }, 2, tone),
    stick({ x, y: y - h * 0.5 }, { x: x + h * 0.35, y: y - h * 0.85 }, 2, tone),
  ];
}

/** Korallenbecken: ein Wasserbecken mit Korallen; Stufe 2 mit einer zweiten, Stufe 3 mit einem Fisch. */
function korallenbecken(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [...box({ x: 0, y: 2 }, 18, 5, 'islandWater', 'islandStone'), ...coral(-5, -3, 16, 'islandRoof')];
  if (stage >= 2) drawing.push(...coral(7, -1, 12, 'islandFoliageAutumn'));
  if (stage >= 3) drawing.push({ type: 'oval', x: 0, y: -2, width: 6, height: 3, tone: 'islandLamp' }, { type: 'flaeche', points: [{ x: 6, y: -0.5 }, { x: 9, y: -2.5 }, { x: 9, y: 1.5 }], tone: 'islandLamp' });
  return drawing;
}

/** Mangrove: ein Baum auf Stelzwurzeln im Wasser; Stufe 2 mit größerer Krone, Stufe 3 mit mehr Wurzeln. */
function mangrove(stage: Stage): ArtPrimitive[] {
  const root = (to: number, lift: number): ArtPrimitive => stick({ x: 0, y: -lift }, { x: to, y: 1 }, 1.6, 'islandEarth');
  const drawing: ArtPrimitive[] = [...pool(18), root(-9, 8), root(9, 8), ...trunk(26, 3.5), ...ball(0, -30, 11, evergreen)];
  if (stage >= 2) drawing.push(...ball(-9, -25, 7, evergreen), ...ball(9, -26, 7, evergreen));
  if (stage >= 3) drawing.push(root(-14, 11), root(14, 11), root(-4, 6));
  return drawing;
}

// --- Entdeckungs-Deko ---------------------------------------------------------------------------------

/** Deko der Gebiete 2–7 je Grafikschlüssel; flach und klein, sie steht wie ein Objekt mittig auf ihrem Feld. */
export const areaDecorations: Readonly<Record<string, () => ArtPrimitive[]>> = {
  /** Kieselbucht: eine rote Krabbe mit erhobenen Scheren. */
  krabbe: () => [
    shadow(26),
    ...[-1, 1].flatMap((side) => [stick({ x: 6 * side, y: -5 }, { x: 13 * side, y: 0 }, 1.4, 'islandRoof'), stick({ x: 4 * side, y: -4 }, { x: 10 * side, y: 2 }, 1.4, 'islandRoof')]),
    { type: 'oval', x: -9, y: -11, width: 18, height: 10, tone: 'islandRoof' },
    { type: 'halbkreis', x: 0, y: -6, r: 5, tone: 'ink', opacity: opacity.shadeRight },
    dot(-11, -14, 3, 'islandRoof'),
    dot(11, -14, 3, 'islandRoof'),
    rect(-3.5, -15, 1, 4, 'islandRoof'),
    rect(2.5, -15, 1, 4, 'islandRoof'),
    dot(-3, -15.5, 1.3, 'ink'),
    dot(3, -15.5, 1.3, 'ink'),
  ],
  /** Waldrand: ein großer Tannenzapfen. */
  tannenzapfen: () => [
    shadow(18),
    { type: 'oval', x: -6, y: -20, width: 12, height: 20, tone: 'islandEarth' },
    ...[-15, -10, -5].flatMap((y) => [
      { type: 'flaeche', points: [{ x: -5, y }, { x: 0, y: y - 3 }, { x: 5, y }, { x: 0, y: y + 2 }], tone: 'islandWood' } as const,
    ]),
    { type: 'halbkreis', x: 0, y: -10, r: 6, tone: 'ink', opacity: opacity.shadeRight },
    rect(-0.75, -23, 1.5, 3, 'islandWood'),
  ],
  /** Dünenstrand: eine Sandburg mit zwei Türmen und Fähnchen. */
  sandburg: () => [
    shadow(30),
    ...box({ x: 0, y: 0 }, 13, 7, 'islandSand', 'islandSand'),
    ...box({ x: -8, y: -3 }, 4, 9, 'islandSand', 'islandSand'),
    ...box({ x: 8, y: -3 }, 4, 9, 'islandSand', 'islandSand'),
    rect(-1.5, -6, 3, 4, 'ink'),
    ...pennant(8, -24, 10, 5, 'islandRoof'),
  ],
  /** Steingarten: ein Schneckenhaus mit Spirale, passend zur Spirale. */
  schneckenhaus: () => [
    shadow(22),
    ...ball(0, -9, 9, 'islandSand'),
    { type: 'kreis', x: 1, y: -9, r: 6, tone: 'islandWood', opacity: 0.5 },
    { type: 'kreis', x: 2, y: -9, r: 3.5, tone: 'islandSand' },
    { type: 'kreis', x: 2.5, y: -9, r: 1.5, tone: 'islandWood', opacity: 0.5 },
  ],
  /** Windhöhe: eine große Feder, passend zum Flügling. */
  feder: () => [
    shadow(30),
    { type: 'flaeche', points: [{ x: -15, y: -2 }, { x: -8, y: -10 }, { x: 4, y: -14 }, { x: 15, y: -13 }, { x: 6, y: -6 }, { x: -6, y: -1 }], tone: 'surfaceCard' },
    { type: 'flaeche', points: [{ x: 15, y: -13 }, { x: 6, y: -6 }, { x: -6, y: -1 }, { x: -2, y: -6 }], tone: 'islandRoofAlt', opacity: 0.5 },
    stick({ x: -17, y: 0 }, { x: 15, y: -13 }, 1, 'islandWood'),
  ],
  /** Lagunenriff: ein gepunktetes Drachenei in einem Nest aus Sand, passend zum Lagunendrachen. */
  drachenei: () => [
    shadow(24),
    { type: 'oval', x: -12, y: -6, width: 24, height: 9, tone: 'islandSand' },
    { type: 'oval', x: -7, y: -24, width: 14, height: 22, tone: 'islandRoofAlt' },
    { type: 'halbkreis', x: 0, y: -13, r: 7, tone: 'ink', opacity: opacity.shadeRight },
    dot(-3, -18, 1.8, 'islandLamp'),
    dot(2, -12, 1.5, 'islandLamp'),
    dot(-2, -8, 1.2, 'islandLamp'),
    { type: 'oval', x: -12, y: -3, width: 24, height: 6, tone: 'islandSand' },
  ],
};

/** Motive der Entdeckungs-Baupläne der Gebiete 2–7 je Bauplanschlüssel. */
export const areaMotifs: Readonly<Record<string, Motif>> = {
  ruderboot: { draw: ruderboot, light: null },
  netzgestell: { draw: netzgestell, light: null },
  strandhafer: { draw: strandhafer, light: null },
  sanddorn: { draw: sanddorn, light: null },
  holzstapel: { draw: holzstapel, light: null },
  hochsitz: { draw: hochsitz, light: null },
  moospolster: { draw: moospolster, light: null },
  holunder: { draw: holunder, light: null },
  strandkorb: { draw: strandkorb, light: null },
  sonnenschirm: { draw: sonnenschirm, light: null },
  stranddistel: { draw: stranddistel, light: null },
  seekiefer: { draw: seekiefer, light: null },
  rosenbogen: { draw: rosenbogen, light: null },
  steinbruecke: { draw: steinbruecke, light: null },
  hauswurz: { draw: hauswurz, light: null },
  efeuranke: { draw: efeuranke, light: null },
  windmuehle: { draw: windmuehle, light: null },
  wetterhahn: { draw: wetterhahn, light: null },
  pusteblumen: { draw: pusteblumen, light: null },
  mohnblumen: { draw: mohnblumen, light: null },
  pfahlhuette: { draw: pfahlhuette, light: null },
  schatztruhe: { draw: schatztruhe, light: null },
  korallenbecken: { draw: korallenbecken, light: null },
  mangrove: { draw: mangrove, light: null },
};

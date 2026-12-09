import type { Stage } from '@abnehm/game-rules/catalog';

import { opacity, size } from '../design';
import { ball, box, dome, dot, post, pyramidRoof, rect, shadeRect, shadow, wallPatch, type ArtPoint, type ArtPrimitive, type ArtTone, type Motif } from './art-shapes';

// Grafiken der Level-Baupläne der Rolle Natur, Level 2–20 (#217; Katalog: `packages/game-rules/content/levels-natur.ts`).
// Beete, Sträucher und Bäume im Stil des Design-Systems › Insel: flächig, Licht von links oben, mittig auf dem Feld und
// höchstens zwei Felder hoch. Jede Stufe bekommt ein sichtbares Detail dazu; größer macht sie `art.ts`. Laubbäume und
// Sträucher tragen das Laub der Jahreszeit (`laub`); immergrüne Pflanzen (Buchs, Farn, Bambus, Palme, Tanne) bleiben in
// `island-foliage`. Motive, Maße und diese Farbwahl sind Designwerte aus #217, nicht belegt.

const tile = size.islandTile;

/** Immergrünes Grün: bleibt in jeder Jahreszeit gleich. */
const evergreen = 'islandFoliage' satisfies ArtTone;

/** Deckkraft des Fluglochs im Bienenkorb, wie das Ofenloch des Backofens (#214). */
const hiveEntrance = 0.6;

// --- Bausteine ---------------------------------------------------------------------------------------

/** Flaches Beet als Raute mit halber Breite `a` um die Feldmitte, mit sichtbarer Vorderkante. */
function bed(a: number, tone: ArtTone): ArtPrimitive[] {
  const b = a / 2;
  const edge = 2;
  const left = [{ x: -a, y: 0 }, { x: 0, y: b }, { x: 0, y: b + edge }, { x: -a, y: edge }];
  const right = [{ x: 0, y: b }, { x: a, y: 0 }, { x: a, y: edge }, { x: 0, y: b + edge }];
  return [
    { type: 'flaeche', points: [{ x: 0, y: -b }, { x: a, y: 0 }, { x: 0, y: b }, { x: -a, y: 0 }], tone },
    { type: 'flaeche', points: left, tone },
    { type: 'flaeche', points: left, tone: 'ink', opacity: opacity.shadeLeft },
    { type: 'flaeche', points: right, tone },
    { type: 'flaeche', points: right, tone: 'ink', opacity: opacity.shadeRight },
  ];
}

/** Liegendes Blatt als Oval um (x, y). */
function leaf(x: number, y: number, width: number, height: number, tone: ArtTone = 'laub'): ArtPrimitive {
  return { type: 'oval', x: x - width / 2, y: y - height / 2, width, height, tone };
}

/** Schmales Blatt von `from` nach `to`, `w` breit an der dicksten Stelle (40 % der Länge). */
function blade(from: ArtPoint, to: ArtPoint, w: number): ArtPoint[] {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy);
  const [nx, ny] = [(-dy / length) * w, (dx / length) * w];
  const mid = { x: from.x + dx * 0.4, y: from.y + dy * 0.4 };
  return [from, { x: mid.x + nx, y: mid.y + ny }, to, { x: mid.x - nx, y: mid.y - ny }];
}

/** Ein Blatt aus `blade`; nach rechts weisende liegen zusätzlich im Schatten. */
function shadedBlade(from: ArtPoint, to: ArtPoint, w: number, tone: ArtTone): ArtPrimitive[] {
  const points = blade(from, to, w);
  const drawing: ArtPrimitive[] = [{ type: 'flaeche', points, tone }];
  if (to.x - from.x > 3) drawing.push({ type: 'flaeche', points, tone: 'ink', opacity: opacity.shadeRight });
  return drawing;
}

/** Baumstamm mit Fuß in der Feldmitte, `h` hoch und `w` breit, rechte Hälfte im Schatten. */
function trunk(h: number, w: number, tone: ArtTone = 'islandEarth'): ArtPrimitive[] {
  return [rect(-w / 2, -h, w, h, tone), shadeRect(0, -h, w / 2, h)];
}

type Bloom = Readonly<{ x: number; y: number; tone: ArtTone }>;

/** Von hinten nach vorn: kleineres y zuerst. */
function backToFront<T extends { y: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.y - b.y);
}

// --- Motive ------------------------------------------------------------------------------------------

/** Tulpe mit Fuß bei (x, y), `h` hoch: Stiel, Blatt und Blütenkelch. */
function tulip({ x, y, tone }: Bloom, h: number): ArtPrimitive[] {
  const top = y - h;
  return [
    rect(x - 0.6, top, 1.2, h, 'laub'),
    leaf(x - 2, y - 3, 4, 2),
    {
      type: 'flaeche',
      points: [{ x: x - 2.2, y: top }, { x: x - 2.6, y: top - 3.5 }, { x: x - 1.2, y: top - 2.2 }, { x, y: top - 4 }, { x: x + 1.2, y: top - 2.2 }, { x: x + 2.6, y: top - 3.5 }, { x: x + 2.2, y: top }, { x: x + 1.2, y: top + 1.2 }, { x: x - 1.2, y: top + 1.2 }],
      tone,
    },
  ];
}

/** Tulpenbeet: drei Tulpen im Beet; Stufe 2 mit zwei mehr, Stufe 3 mit Randsteinen. */
function tulpenbeet(stage: Stage): ArtPrimitive[] {
  const tulips: (Bloom & { h: number })[] = [
    { x: -8, y: -1, tone: 'islandRoof', h: 10 },
    { x: 0, y: -4, tone: 'islandLamp', h: 11 },
    { x: 7, y: 1, tone: 'surfaceCard', h: 9 },
  ];
  if (stage >= 2) tulips.push({ x: -13, y: 1, tone: 'islandLamp', h: 9 }, { x: 3, y: 5, tone: 'islandRoof', h: 8 });
  const drawing: ArtPrimitive[] = [...bed(17, 'islandEarth'), ...backToFront(tulips).flatMap((bloom) => tulip(bloom, bloom.h))];
  if (stage >= 3) drawing.push(dot(-12, 4.5, 1.6, 'islandStone'), dot(-5, 8, 1.6, 'islandStone'), dot(5, 8, 1.6, 'islandStone'), dot(12, 4.5, 1.6, 'islandStone'));
  return drawing;
}

/** Buchskugel: geschnittene Kugel im Tontopf; Stufe 2 mit zweiter Kugel obenauf, Stufe 3 mit zwei kleinen am Fuß. */
function buchskugel(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.3), ...box({ x: 0, y: 0 }, 7, 7, 'islandEarth', 'islandRoof'), ...ball(0, -15, 9, evergreen)];
  if (stage >= 2) drawing.push(...ball(0, -28, 6, evergreen));
  if (stage >= 3) drawing.push(...ball(-11, 4, 3.5, evergreen), ...ball(11, 4, 3.5, evergreen));
  return drawing;
}

/** Kräuterbeet: Hochbeet aus Holz mit Kräutern; Stufe 2 mit einem Büschel mehr und Blüten, Stufe 3 mit Steckschildern. */
function kraeuterbeet(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...box({ x: 0, y: 0 }, 16, 6, 'islandEarth', 'islandWood')];
  drawing.push(...ball(-7, -9, 3.5, 'laub'), ...ball(1, -11, 4, 'laub'), ...ball(7, -6, 3, 'laub'));
  if (stage >= 2) drawing.push(...ball(-1, -5, 3, 'laub'), dot(-8, -11.5, 1, 'surfaceCard'), dot(2, -14, 1, 'surfaceCard'));
  if (stage >= 3) drawing.push(post(10, -3, 8, 1, 'islandWood'), rect(8, -14, 5, 3.5, 'islandSand'), post(-11, -3, 8, 1, 'islandWood'), rect(-13, -14, 5, 3.5, 'islandSand'));
  return drawing;
}

/** Ein Wedel des Farns, vom Fuß in Richtung `angle` (Grad, 90 = senkrecht), `length` lang. */
function frond(angle: number, length: number): ArtPrimitive[] {
  const radians = (angle * Math.PI) / 180;
  const from = { x: 0, y: -3 };
  return shadedBlade(from, { x: from.x + Math.cos(radians) * length, y: from.y - Math.sin(radians) * length * 0.9 }, 3.5, evergreen);
}

/** Farn: fünf Wedel; Stufe 2 mit zwei längeren dahinter, Stufe 3 mit eingerolltem Trieb und Stein. */
function farn(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.4)];
  if (stage >= 2) drawing.push(...frond(110, 23), ...frond(70, 23));
  for (const angle of [160, 125, 90, 55, 20]) drawing.push(...frond(angle, 18));
  if (stage >= 3) drawing.push(dot(-4, -7, 1.8, evergreen), ...ball(10, 5, 3, 'islandStone'));
  return drawing;
}

/** Erdbeerpflanze bei (x, y): drei Blätter und zwei Beeren. */
function strawberry(x: number, y: number): ArtPrimitive[] {
  return [leaf(x - 2.5, y - 2, 5, 3), leaf(x + 2, y - 2.5, 5, 3), leaf(x, y - 4, 5, 3), dot(x - 2, y, 1.4, 'islandRoof'), dot(x + 2.5, y + 0.5, 1.4, 'islandRoof')];
}

/** Erdbeerbeet: Pflanzen auf Stroh; Stufe 2 mit zwei Pflanzen mehr, Stufe 3 mit Blüten. */
function erdbeerbeet(stage: Stage): ArtPrimitive[] {
  const plants = [{ x: -8, y: 0 }, { x: 2, y: -4 }, { x: 7, y: 2 }];
  if (stage >= 2) plants.push({ x: -2, y: 4 }, { x: 12, y: -1 });
  const sorted = backToFront(plants);
  const drawing: ArtPrimitive[] = [...bed(18, 'islandSand'), ...sorted.flatMap(({ x, y }) => strawberry(x, y))];
  if (stage >= 3) drawing.push(...sorted.map(({ x, y }) => dot(x, y - 4.5, 1.1, 'surfaceCard')));
  return drawing;
}

/** Rosenbusch: breiter Busch mit roten und weißen Rosen; Stufe 2 höher mit mehr Rosen, Stufe 3 mit Blütenblättern davor. */
function rosenbusch(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5)];
  if (stage >= 2) drawing.push(...ball(0, -19, 6, 'laub'));
  drawing.push(dot(0, -12, 8, 'laub'), dot(-9, -7, 7, 'laub'), ...ball(9, -7, 7, 'laub'));
  const roses: Bloom[] = [
    { x: -10, y: -9, tone: 'islandRoof' },
    { x: -3, y: -15, tone: 'surfaceCard' },
    { x: 4, y: -8, tone: 'islandRoof' },
    { x: 11, y: -10, tone: 'surfaceCard' },
  ];
  if (stage >= 2) roses.push({ x: -1, y: -21, tone: 'islandRoof' }, { x: -6, y: -5, tone: 'surfaceCard' });
  drawing.push(...roses.map(({ x, y, tone }) => dot(x, y, 2.3, tone)));
  if (stage >= 3) drawing.push(dot(-13, 3, 1, 'islandRoof'), dot(12, 5, 1, 'islandRoof'), dot(3, 6, 1, 'surfaceCard'));
  return drawing;
}

/** Möhre bei (x, y): Kraut und orange Schulter. */
function carrot(x: number, y: number): ArtPrimitive[] {
  return [
    { type: 'flaeche', points: [{ x: x - 2.5, y }, { x: x - 1.5, y: y - 6 }, { x, y: y - 2 }, { x: x + 1.5, y: y - 6 }, { x: x + 2.5, y }], tone: 'laub' },
    dot(x, y + 0.5, 1.3, 'islandFoliageAutumn'),
  ];
}

/** Kohlkopf bei (x, y). */
function cabbage(x: number, y: number): ArtPrimitive[] {
  return [...ball(x, y - 2.5, 3.5, 'islandRoofAlt'), dot(x - 0.8, y - 3.2, 1.3, 'laub')];
}

/** Gemüsebeet: Möhren und Kohl; Stufe 2 mit zwei Pflanzen mehr, Stufe 3 mit einer Vogelscheuche dahinter. */
function gemuesebeet(stage: Stage): ArtPrimitive[] {
  const plants: { x: number; y: number; draw: (x: number, y: number) => ArtPrimitive[] }[] = [
    { x: -11, y: 0, draw: carrot },
    { x: -5, y: -3, draw: carrot },
    { x: 1, y: -6, draw: carrot },
    { x: -3, y: 4, draw: cabbage },
    { x: 4, y: 1, draw: cabbage },
    { x: 10, y: -2, draw: cabbage },
  ];
  if (stage >= 2) plants.push({ x: 5, y: 5, draw: carrot }, { x: 12, y: 2, draw: carrot });
  const drawing: ArtPrimitive[] = [...bed(19, 'islandEarth')];
  if (stage >= 3) {
    drawing.push(
      post(-1, -6, 24, 1.5, 'islandWood'),
      rect(-9, -22, 16, 1.5, 'islandWood'),
      { type: 'flaeche', points: [{ x: -6, y: -23 }, { x: 4, y: -23 }, { x: 3, y: -13 }, { x: -5, y: -13 }], tone: 'islandRoof' },
      dot(-1, -26, 3, 'islandSand'),
      { type: 'flaeche', points: [{ x: -5, y: -27 }, { x: 3, y: -27 }, { x: -1, y: -33 }], tone: 'islandEarth' },
    );
  }
  drawing.push(...backToFront(plants).flatMap(({ x, y, draw }) => draw(x, y)));
  return drawing;
}

/** Insektenhotel: Holzkasten mit gefüllten Fächern unter einem Dach; Stufe 2 mit Brutlöchern, Stufe 3 mit Biene und Blüte. */
function insektenhotel(stage: Stage): ArtPrimitive[] {
  const at = { x: 0, y: 0 };
  const [a, h] = [11, 22];
  const b = a / 2;
  const onLeftWall = (u: number, v: number) => ({ x: at.x - a + a * u, y: at.y + b * u - h * v });
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.4),
    ...box(at, a, h, 'islandWood', 'islandWood'),
    wallPatch(at, a, h, 'links', [0.1, 0.46], [0.08, 0.44], 'islandSand'),
    wallPatch(at, a, h, 'links', [0.54, 0.9], [0.08, 0.44], 'islandEarth'),
    wallPatch(at, a, h, 'links', [0.1, 0.9], [0.52, 0.9], 'islandStone'),
    wallPatch(at, a, h, 'rechts', [0.1, 0.9], [0.08, 0.9], 'islandEarth', opacity.shadeRight),
    ...pyramidRoof(at, a + 2, h, 9, 'islandRoof'),
  ];
  if (stage >= 2) {
    for (const [u, v] of [[0.25, 0.64], [0.5, 0.64], [0.75, 0.64], [0.38, 0.78], [0.62, 0.78]] as const) {
      const { x, y } = onLeftWall(u, v);
      drawing.push(dot(x, y, 0.9, 'ink'));
    }
  }
  if (stage >= 3) drawing.push(dot(14, -22, 1.8, 'islandLamp'), rect(13.6, -23.5, 0.8, 3, 'ink'), leaf(-13, 5, 5, 2.5), dot(-13, 3, 2, 'islandRoof'));
  return drawing;
}

/** Hortensie: runder Busch mit großen Blütenbällen; Stufe 2 mit zwei Bällen mehr, Stufe 3 mit einem zweiten Busch davor. */
function hortensie(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...ball(0, -14, 9, 'laub'), dot(-8, -8, 8, 'laub'), ...ball(8, -8, 8, 'laub')];
  drawing.push(...ball(-9, -11, 3.5, 'islandRoofAlt'), ...ball(2, -19, 3.5, 'surfaceCard'), ...ball(9, -10, 3.5, 'islandRoofAlt'));
  if (stage >= 2) drawing.push(...ball(-6, -18, 3.5, 'islandRoofAlt'), ...ball(-2, -8, 3.5, 'surfaceCard'));
  if (stage >= 3) drawing.push(...ball(-14, 1, 5, 'laub'), ...ball(-14, -1, 2.8, 'surfaceCard'));
  return drawing;
}

/** Bachlauf: ein Bach quer über das Feld mit Steinen am Ufer; Stufe 2 mit kleinem Wasserfall, Stufe 3 mit Schilf. */
function bachlauf(stage: Stage): ArtPrimitive[] {
  const line = [{ x: -20, y: -4 }, { x: -10, y: -6 }, { x: 0, y: -1 }, { x: 10, y: 3 }, { x: 20, y: 1 }];
  const upper = line.map(({ x, y }) => ({ x, y: y - 3 }));
  const lower = line.map(({ x, y }) => ({ x, y: y + 3 }));
  const bank = line.map(({ x, y }) => ({ x, y: y + 4.5 }));
  const drawing: ArtPrimitive[] = [];
  if (stage >= 2) drawing.push(...box({ x: -18, y: -6 }, 5, 7, 'islandStone', 'islandStone'), rect(-17, -13, 3, 9, 'islandWater'));
  drawing.push(
    ...ball(6, -6, 3.5, 'islandStone'),
    { type: 'flaeche', points: [...lower, ...[...bank].reverse()], tone: 'islandWaterDeep' },
    { type: 'flaeche', points: [...upper, ...[...lower].reverse()], tone: 'islandWater' },
    ...ball(-12, 2, 3, 'islandStone'),
    ...ball(15, 7, 2.5, 'islandStone'),
  );
  if (stage >= 3) drawing.push(rect(17.5, -12, 1.2, 12, 'laub'), rect(20, -9, 1.2, 9, 'laub'), leaf(18, -1, 6, 2.5));
  return drawing;
}

/** Bienenkorb: Strohkorb auf einer Holzbank; Stufe 2 mit Schutzdach, Stufe 3 mit Bienen. */
function bienenkorb(stage: Stage): ArtPrimitive[] {
  const base = -6;
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45)];
  if (stage >= 2) drawing.push(post(-12, -4, 28, 1.5, 'islandWood'), post(12, -4, 28, 1.5, 'islandWood'));
  drawing.push(
    ...box({ x: 0, y: 0 }, 13, 6, 'islandWood', 'islandWood'),
    { type: 'flaeche', points: dome(0, base, 10, 15), tone: 'islandSand' },
    rect(-9.6, -10.6, 19.2, 1.2, 'islandEarth'),
    rect(-8, -15.6, 16, 1.2, 'islandEarth'),
    rect(-5, -19.6, 10, 1.2, 'islandEarth'),
    { type: 'flaeche', points: [...dome(0, base, 10, 15, 0.5, 1), { x: 0, y: base }], tone: 'ink', opacity: opacity.shadeRight },
    { type: 'flaeche', points: dome(-2, base, 2.5, 3), tone: 'ink', opacity: hiveEntrance },
  );
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -15, y: -30 }, { x: 0, y: -37 }, { x: 15, y: -30 }, { x: 15, y: -27.5 }, { x: 0, y: -34.5 }, { x: -15, y: -27.5 }], tone: 'islandWood' },
      { type: 'flaeche', points: [{ x: 0, y: -37 }, { x: 15, y: -30 }, { x: 15, y: -27.5 }, { x: 0, y: -34.5 }], tone: 'ink', opacity: opacity.shadeRight },
    );
  }
  if (stage >= 3) drawing.push(dot(9, -15, 1.4, 'islandLamp'), dot(13, -20, 1.4, 'islandLamp'), dot(-12, -17, 1.4, 'islandLamp'));
  return drawing;
}

/** Birke: weißer Stamm mit dunklen Flecken und lockerer Krone; Stufe 2 mit zweitem Stamm, Stufe 3 mit voller Krone und Gras. */
function birke(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.35)];
  if (stage >= 3) drawing.push(...ball(9, -36, 5, 'laub'));
  if (stage >= 2) drawing.push({ type: 'flaeche', points: [{ x: -2, y: 0 }, { x: -0.5, y: 0 }, { x: -7, y: -24 }, { x: -8.5, y: -24 }], tone: 'surfaceCard' }, ...ball(-10, -27, 5, 'laub'));
  drawing.push(
    ...trunk(30, 3.6, 'surfaceCard'),
    rect(-1.8, -8, 2.5, 1, 'ink'),
    rect(-0.5, -17, 2.3, 1, 'ink'),
    rect(-1.8, -24, 2, 1, 'ink'),
    ...ball(0, -37, 6, 'laub'),
    ...ball(-6, -30, 7, 'laub'),
    ...ball(6, -28, 6, 'laub'),
  );
  if (stage >= 3) drawing.push(leaf(-7, 3, 7, 2.5), leaf(7, 4, 7, 2.5));
  return drawing;
}

/** Bambushalm mit Fuß bei x, `h` hoch: Halm mit zwei Knoten und zwei Blättern an der Spitze. */
function bambooCane(x: number, h: number): ArtPrimitive[] {
  return [
    rect(x - 1.2, -h, 2.4, h, 'islandGrassAutumn'),
    shadeRect(x, -h, 1.2, h),
    shadeRect(x - 1.2, -h * 0.35, 2.4, 0.8),
    shadeRect(x - 1.2, -h * 0.7, 2.4, 0.8),
    leaf(x + 3.5, -h + 2, 7, 2.5, evergreen),
    leaf(x - 3.5, -h + 5, 7, 2.5, evergreen),
  ];
}

/** Bambus: drei Halme; Stufe 2 mit zwei mehr, Stufe 3 mit jungen Sprossen am Fuß. */
function bambus(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.4)];
  if (stage >= 2) drawing.push(...bambooCane(-11, 26), ...bambooCane(10, 24));
  drawing.push(...bambooCane(-5, 34), ...bambooCane(1, 40), ...bambooCane(6, 30));
  if (stage >= 3) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -5, y: 4 }, { x: -1, y: 4 }, { x: -3, y: -3 }], tone: 'islandEarth' },
      { type: 'flaeche', points: [{ x: 7, y: 4 }, { x: 10, y: 4 }, { x: 8.5, y: -1 }], tone: 'islandEarth' },
    );
  }
  return drawing;
}

/** Kirschbaum: Stamm mit zwei Ästen und breiter, wolkiger Krone voller Blüten; Stufe 2 mit mehr Blüten, Stufe 3 mit Blütenblättern im Gras. */
function kirschbaum(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    ...trunk(16, 4),
    { type: 'flaeche', points: [{ x: -1, y: -15 }, { x: 1, y: -15 }, { x: -6, y: -24 }, { x: -8, y: -23 }], tone: 'islandEarth' },
    { type: 'flaeche', points: [{ x: 0, y: -15 }, { x: 2, y: -16 }, { x: 8, y: -24 }, { x: 6, y: -25 }], tone: 'islandEarth' },
    ...ball(-5, -32, 7, 'laub'),
    ...ball(5, -33, 7, 'laub'),
    ...ball(-13, -26, 6, 'laub'),
    ...ball(13, -27, 6, 'laub'),
    ...ball(0, -25, 6, 'laub'),
  ];
  const blossoms = [[-12, -28], [-5, -34], [3, -30], [11, -25], [-7, -24], [6, -37]];
  if (stage >= 2) blossoms.push([0, -24], [-15, -23], [14, -30], [-2, -38]);
  drawing.push(...blossoms.map(([x, y]) => dot(x!, y!, 1.6, 'surfaceCard')));
  if (stage >= 3) drawing.push(dot(-12, 4, 1, 'surfaceCard'), dot(10, 5, 1, 'surfaceCard'), dot(2, 7, 1, 'surfaceCard'));
  return drawing;
}

/** Ein Palmwedel vom Kronenansatz `from`, um (dx, dy) zur Spitze, in der Mitte um `lift` nach oben gewölbt. */
function palmFrond(from: ArtPoint, dx: number, dy: number, lift: number): ArtPrimitive[] {
  const points = [
    from,
    { x: from.x + dx * 0.5, y: from.y + dy * 0.5 - lift - 2 },
    { x: from.x + dx, y: from.y + dy },
    { x: from.x + dx * 0.5, y: from.y + dy * 0.5 - lift + 2 },
  ];
  const drawing: ArtPrimitive[] = [{ type: 'flaeche', points, tone: evergreen }];
  if (dx > 3) drawing.push({ type: 'flaeche', points, tone: 'ink', opacity: opacity.shadeRight });
  return drawing;
}

/** Palme: schräger Stamm mit Wedeln; Stufe 2 mit Kokosnüssen und einem Wedel mehr, Stufe 3 auf einem Sandhügel. */
function palme(stage: Stage): ArtPrimitive[] {
  const crown = { x: -2.5, y: -31 };
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45)];
  if (stage >= 3) drawing.push({ type: 'oval', x: -13, y: -4, width: 26, height: 8, tone: 'islandSand' }, dot(9, 1, 2, 'islandEarth'));
  drawing.push(
    { type: 'flaeche', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: -1, y: -31 }, { x: -4, y: -31 }], tone: 'islandEarth' },
    { type: 'flaeche', points: [{ x: 2, y: 0 }, { x: 4, y: 0 }, { x: -1, y: -31 }, { x: -2.5, y: -31 }], tone: 'ink', opacity: opacity.shadeRight },
  );
  if (stage >= 2) drawing.push(...palmFrond(crown, -3, -11, 1));
  drawing.push(...palmFrond(crown, -10, -6, 3), ...palmFrond(crown, 10, -7, 3), ...palmFrond(crown, -17, 7, 6), ...palmFrond(crown, 17, 7, 6));
  if (stage >= 2) drawing.push(dot(-4, -29, 2, 'islandEarth'), dot(-0.5, -28, 2, 'islandEarth'));
  return drawing;
}

/** Eine Etage der Tanne: Dreieck über der Grundlinie `base`, halbe Breite `w`, `h` hoch, rechte Hälfte im Schatten. */
function firTier(x: number, base: number, w: number, h: number): ArtPrimitive[] {
  return [
    { type: 'flaeche', points: [{ x: x - w, y: base }, { x: x + w, y: base }, { x, y: base - h }], tone: evergreen },
    { type: 'flaeche', points: [{ x, y: base - h }, { x: x + w, y: base }, { x, y: base }], tone: 'ink', opacity: opacity.shadeRight },
  ];
}

/** Tanne: drei Etagen auf kurzem Stamm; Stufe 2 mit einer vierten Etage als Spitze, Stufe 3 mit Zapfen und einer jungen Tanne daneben. */
function tanne(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...trunk(8, 4), ...firTier(0, -6, 14, 16), ...firTier(0, -15, 11, 14), ...firTier(0, -24, 8, 13)];
  if (stage >= 2) drawing.push(...firTier(0, -31, 5.5, 12));
  if (stage >= 3) drawing.push(cone(-8, -6), cone(7, -15), ...firTier(14, 6, 4.5, 10), cone(-12, 6));
  return drawing;
}

/** Zapfen mit Spitze unten bei (x, y). */
function cone(x: number, y: number): ArtPrimitive {
  return { type: 'oval', x: x - 1.6, y: y - 4, width: 3.2, height: 5, tone: 'islandEarth' };
}

/** Trauerweide: Kuppelkrone mit hängenden Zweigen; Stufe 2 mit zwei Zweigen mehr, Stufe 3 mit einem Tümpel davor. */
function trauerweide(stage: Stage): ArtPrimitive[] {
  const crownBase = -22;
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...trunk(24, 5)];
  if (stage >= 3) drawing.push({ type: 'oval', x: 2, y: 1, width: 16, height: 6, tone: 'islandWater' }, leaf(12, 3.5, 4, 2));
  drawing.push(
    { type: 'flaeche', points: dome(0, crownBase, 17, 18), tone: 'laub' },
    { type: 'flaeche', points: [...dome(0, crownBase, 17, 18, 0.5, 1), { x: 0, y: crownBase }], tone: 'ink', opacity: opacity.shadeRight },
  );
  const strands: [number, number][] = [[-16, 16], [-10, 20], [10, 20], [16, 16]];
  if (stage >= 2) strands.push([-13, 18], [13, 18]);
  for (const [x, length] of strands) {
    drawing.push(rect(x - 1.2, crownBase - 2, 2.4, length, 'laub'));
    if (x > 0) drawing.push(shadeRect(x - 1.2, crownBase - 2, 2.4, length));
  }
  return drawing;
}

/** Blütenkerze der Kastanie mit Fuß bei (x, y). */
function candle(x: number, y: number): ArtPrimitive {
  return { type: 'flaeche', points: [{ x: x - 1.4, y }, { x: x + 1.4, y }, { x, y: y - 4.5 }], tone: 'surfaceCard' };
}

/** Kastanie: runde Krone mit weißen Blütenkerzen; Stufe 2 mit mehr Kerzen, Stufe 3 mit Kastanien im Gras. */
function kastanie(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...trunk(18, 5), ...ball(0, -31, 9, 'laub'), ...ball(-9, -25, 9, 'laub'), ...ball(9, -25, 9, 'laub')];
  const candles = [[-11, -27], [-4, -33], [4, -30], [11, -26], [-7, -20], [6, -21]];
  if (stage >= 2) candles.push([0, -37], [-14, -21], [14, -21], [0, -24]);
  drawing.push(...candles.map(([x, y]) => candle(x!, y!)));
  if (stage >= 3) drawing.push(dot(-11, 4, 1.8, 'islandEarth'), dot(9, 6, 1.8, 'islandEarth'), dot(13, 3, 1.8, 'islandEarth'));
  return drawing;
}

/** Eichel mit Hütchen, Mitte bei (x, y); hell, damit sie vor Sommer- und Herbstlaub steht. */
function acorn(x: number, y: number): ArtPrimitive[] {
  return [{ type: 'oval', x: x - 1.5, y: y - 1.5, width: 3, height: 4, tone: 'islandSand' }, { type: 'oval', x: x - 1.8, y: y - 2.5, width: 3.6, height: 2, tone: 'islandEarth' }];
}

/** Eiche: dicker Stamm mit breitem Fuß und großer, gelappter Krone; Stufe 2 mit Eicheln, Stufe 3 mit Schaukel. */
function eiche(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.5),
    { type: 'flaeche', points: [{ x: -6, y: 0 }, { x: -3.5, y: -3 }, { x: -3.5, y: -18 }, { x: 3.5, y: -18 }, { x: 3.5, y: -3 }, { x: 6, y: 0 }], tone: 'islandEarth' },
    { type: 'flaeche', points: [{ x: 0, y: -18 }, { x: 3.5, y: -18 }, { x: 3.5, y: -3 }, { x: 6, y: 0 }, { x: 0, y: 0 }], tone: 'ink', opacity: opacity.shadeRight },
    ...ball(0, -31, 9, 'laub'),
    ...ball(-11, -26, 8, 'laub'),
    ...ball(11, -26, 8, 'laub'),
    ...ball(-4, -21, 7, 'laub'),
    ...ball(5, -20, 7, 'laub'),
  ];
  if (stage >= 2) drawing.push(...[[-9, -24], [8, -29], [2, -18], [-3, -34]].flatMap(([x, y]) => acorn(x!, y!)));
  if (stage >= 3) drawing.push(rect(-15, -19, 0.8, 13, 'islandSand'), rect(-9, -19, 0.8, 13, 'islandSand'), rect(-16, -6, 8, 2, 'islandWood'));
  return drawing;
}

/** Motiv je Level-Bauplan der Rolle Natur; keiner leuchtet abends. */
export const naturLevelMotifs: Readonly<Record<string, Motif>> = {
  tulpenbeet: { draw: tulpenbeet, light: null },
  buchskugel: { draw: buchskugel, light: null },
  kraeuterbeet: { draw: kraeuterbeet, light: null },
  farn: { draw: farn, light: null },
  erdbeerbeet: { draw: erdbeerbeet, light: null },
  rosenbusch: { draw: rosenbusch, light: null },
  gemuesebeet: { draw: gemuesebeet, light: null },
  insektenhotel: { draw: insektenhotel, light: null },
  hortensie: { draw: hortensie, light: null },
  bachlauf: { draw: bachlauf, light: null },
  bienenkorb: { draw: bienenkorb, light: null },
  birke: { draw: birke, light: null },
  bambus: { draw: bambus, light: null },
  kirschbaum: { draw: kirschbaum, light: null },
  palme: { draw: palme, light: null },
  tanne: { draw: tanne, light: null },
  trauerweide: { draw: trauerweide, light: null },
  kastanie: { draw: kastanie, light: null },
  eiche: { draw: eiche, light: null },
};

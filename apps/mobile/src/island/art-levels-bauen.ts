import type { Stage } from '@abnehm/game-rules/catalog';

import { opacity, size } from '../design';
import { ball, box, dot, post, pyramidRoof, rect, shadeRect, shadow, wallPatch, type ArtPrimitive, type Motif } from './art-shapes';

// Grafiken der Level-Baupläne der Rolle Bauen, Level 2–20 (#214; Katalog: `packages/game-rules/content/levels-bauen.ts`).
// Kleine Bauwerke aus Holz und Stein im Stil des Design-Systems › Insel: flächig, Licht von links oben, mittig auf dem
// Feld und höchstens zwei Felder hoch. Jede Stufe bekommt ein sichtbares Detail dazu; größer macht sie `art.ts`.
// Motive und Maße sind Designwerte aus #214, nicht belegt.

const tile = size.islandTile;

/** Gartenzaun: Latten entlang der Felddiagonale; Stufe 2 länger mit zweitem Riegel, Stufe 3 mit Rankblüten. */
function gartenzaun(stage: Stage): ArtPrimitive[] {
  const along = (t: number) => ({ x: t, y: t / 2 });
  const span = stage >= 2 ? 20 : 14;
  const rail = (lift: number): ArtPrimitive => {
    const [from, to] = [along(-span - 2), along(span + 2)];
    return { type: 'flaeche', points: [{ x: from.x, y: from.y - lift }, { x: to.x, y: to.y - lift }, { x: to.x, y: to.y - lift + 2.5 }, { x: from.x, y: from.y - lift + 2.5 }], tone: 'islandWood' };
  };
  const picket = (t: number): ArtPrimitive[] => {
    const { x, y } = along(t);
    return [
      rect(x - 1.75, y - 13, 3.5, 13, 'islandSand'),
      { type: 'flaeche', points: [{ x: x - 1.75, y: y - 13 }, { x, y: y - 16 }, { x: x + 1.75, y: y - 13 }], tone: 'islandSand' },
      shadeRect(x, y - 13, 1.75, 13),
    ];
  };
  const positions = stage >= 2 ? [-20, -13, -6.5, 0, 6.5, 13, 20] : [-14, -7, 0, 7, 14];
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...positions.flatMap(picket), rail(9)];
  if (stage >= 2) drawing.push(rail(4));
  if (stage >= 3) {
    drawing.push(
      { type: 'oval', x: -18, y: -16, width: 10, height: 5, tone: 'laub' },
      { type: 'oval', x: 6, y: -6, width: 10, height: 5, tone: 'laub' },
      dot(-15, -15, 2, 'islandRoof'),
      dot(9, -5, 2, 'islandRoof'),
      dot(12, -4, 1.6, 'surfaceCard'),
    );
  }
  return drawing;
}

/** Holzkiste mit Querlatte auf der linken Seite. */
function crate(x: number, y: number, a: number, h: number): ArtPrimitive[] {
  const at = { x, y };
  return [...box(at, a, h, 'islandSand', 'islandWood'), wallPatch(at, a, h, 'links', [0, 1], [0.42, 0.58], 'ink', opacity.shadeLeft)];
}

/** Kistenstapel: zwei Kisten; Stufe 2 mit einer dritten obenauf, Stufe 3 mit einem Sack daneben. */
function kistenstapel(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...crate(-6, -2, 9, 11), ...crate(8, 4, 7, 8)];
  if (stage >= 2) drawing.push(...crate(-5, -13, 7, 8));
  if (stage >= 3) {
    drawing.push(
      { type: 'oval', x: -23, y: -5, width: 12, height: 11, tone: 'islandSand' },
      { type: 'halbkreis', x: -17, y: 0.5, r: 5.5, tone: 'ink', opacity: opacity.shadeRight },
      { type: 'flaeche', points: [{ x: -19.5, y: -9 }, { x: -14.5, y: -9 }, { x: -16, y: -4.5 }, { x: -18, y: -4.5 }], tone: 'islandSand' },
      rect(-18.5, -5.5, 3, 1.5, 'islandEarth'),
    );
  }
  return drawing;
}

/** Schubkarre, nach rechts geschoben; Stufe 2 voller Erde, Stufe 3 mit einer Schaufel darin. */
function schubkarre(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.5),
    // Griffe nach links hinten, Stütze unter der Wanne.
    { type: 'flaeche', points: [{ x: -20, y: -12 }, { x: -6, y: -9 }, { x: -6, y: -7.5 }, { x: -20, y: -10.5 }], tone: 'islandWood' },
    rect(-7, -8, 2, 8, 'islandWood'),
    { type: 'flaeche', points: [{ x: -10, y: -16 }, { x: 12, y: -16 }, { x: 7, y: -6 }, { x: -6, y: -6 }], tone: 'islandRoofAlt' },
    { type: 'flaeche', points: [{ x: 2, y: -16 }, { x: 12, y: -16 }, { x: 7, y: -6 }, { x: 2, y: -6 }], tone: 'ink', opacity: opacity.shadeRight },
    { type: 'oval', x: -10, y: -18, width: 22, height: 4, tone: 'islandRoofAlt' },
    ...ball(9, -4, 4.5, 'islandEarth'),
    dot(9, -4, 1.4, 'ink'),
  ];
  if (stage >= 2) drawing.push({ type: 'oval', x: -8, y: -21, width: 18, height: 6, tone: 'islandEarth' });
  if (stage >= 3) drawing.push({ type: 'flaeche', points: [{ x: 4, y: -20 }, { x: 14, y: -34 }, { x: 15.5, y: -33 }, { x: 5.5, y: -19 }], tone: 'islandWood' }, rect(11.5, -35.5, 7, 2, 'islandWood'));
  return drawing;
}

/** Regentonne: Holzfass voll Wasser; Stufe 2 mit Zapfhahn und Eimer, Stufe 3 mit Gießkanne. */
function regentonne(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.4),
    { type: 'oval', x: -10, y: -4, width: 20, height: 8, tone: 'islandWood' },
    rect(-10, -24, 20, 24, 'islandWood'),
    shadeRect(0, -24, 10, 24),
    rect(-10, -19, 20, 2, 'islandEarth'),
    rect(-10, -7, 20, 2, 'islandEarth'),
    { type: 'oval', x: -10, y: -28, width: 20, height: 8, tone: 'islandWood' },
    { type: 'oval', x: -8, y: -27, width: 16, height: 6, tone: 'islandWater' },
  ];
  if (stage >= 2) drawing.push(rect(-12, -10, 4, 2, 'islandStone'), ...box({ x: -15, y: 4 }, 4, 6, 'islandWater', 'islandStone'));
  if (stage >= 3) {
    drawing.push(
      { type: 'flaeche', points: [{ x: 18, y: -1 }, { x: 23, y: -8 }, { x: 24, y: -7 }, { x: 19.5, y: 1 }], tone: 'islandRoofAlt' },
      { type: 'oval', x: 10, y: 2, width: 10, height: 4, tone: 'islandRoofAlt' },
      rect(10, -4, 10, 8, 'islandRoofAlt'),
      shadeRect(15, -4, 5, 8),
      { type: 'oval', x: 10, y: -6, width: 10, height: 4, tone: 'islandRoofAlt' },
      { type: 'oval', x: 12, y: -5.5, width: 6, height: 2.5, tone: 'ink', opacity: opacity.shadeLeft },
    );
  }
  return drawing;
}

/** Gartentisch: Tischplatte auf Beinen; Stufe 2 mit zwei Hockern, Stufe 3 mit Sonnenschirm. */
function gartentisch(stage: Stage): ArtPrimitive[] {
  const legs = [post(-12, 0, 11, 2, 'islandWood'), post(0, 6, 11, 2, 'islandWood'), post(12, 0, 11, 2, 'islandWood')];
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5)];
  if (stage >= 3) drawing.push(post(0, -12, 24, 1.5, 'islandWood'));
  if (stage >= 2) drawing.push(...box({ x: -18, y: 6 }, 4, 6, 'islandSand', 'islandWood'));
  drawing.push(...legs, ...box({ x: 0, y: -11 }, 14, 2, 'islandSand', 'islandWood'));
  if (stage >= 2) drawing.push(...box({ x: 16, y: 8 }, 4, 6, 'islandSand', 'islandWood'));
  if (stage >= 3) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -16, y: -31 }, { x: 0, y: -40 }, { x: 0, y: -33 }], tone: 'islandRoof' },
      { type: 'flaeche', points: [{ x: 0, y: -40 }, { x: 16, y: -31 }, { x: 0, y: -33 }], tone: 'surfaceCard' },
      { type: 'flaeche', points: [{ x: 0, y: -40 }, { x: 16, y: -31 }, { x: 0, y: -33 }], tone: 'ink', opacity: opacity.shadeRight },
    );
  }
  return drawing;
}

/** Hängematte zwischen zwei Pfosten; Stufe 2 mit Kissen, Stufe 3 mit Sonnensegel darüber. */
function haengematte(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.55),
    ...box({ x: -18, y: -2 }, 2.5, 30, 'islandWood', 'islandWood'),
    {
      type: 'flaeche',
      points: [{ x: -17, y: -26 }, { x: -8, y: -14 }, { x: 0, y: -11 }, { x: 8, y: -12 }, { x: 17, y: -22 }, { x: 17, y: -19 }, { x: 8, y: -7 }, { x: 0, y: -6 }, { x: -8, y: -9 }, { x: -17, y: -23 }],
      tone: 'islandRoofAlt',
    },
    { type: 'flaeche', points: [{ x: -4, y: -11.5 }, { x: 4, y: -11.5 }, { x: 4, y: -6.3 }, { x: -4, y: -6.3 }], tone: 'islandSand' },
    ...box({ x: 18, y: 2 }, 2.5, 30, 'islandWood', 'islandWood'),
  ];
  if (stage >= 2) drawing.push({ type: 'oval', x: -12.5, y: -16, width: 7, height: 4, tone: 'surfaceCard' });
  if (stage >= 3) drawing.push({ type: 'flaeche', points: [{ x: -18, y: -34 }, { x: 18, y: -30 }, { x: 10, y: -36 }, { x: -10, y: -38 }], tone: 'islandSand' });
  return drawing;
}

/** Gartentor: Pforte zwischen zwei Steinpfeilern; Stufe 2 mit Kugeln auf den Pfeilern, Stufe 3 mit Rosenbogen. */
function gartentor(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...box({ x: -14, y: -5 }, 4.5, 20, 'islandStone', 'islandStone')];
  for (const t of [-8, -4, 0, 4, 8]) drawing.push(rect(t - 1.25, t / 2 - 15, 2.5, 15, 'islandWood'));
  drawing.push({ type: 'flaeche', points: [{ x: -10, y: -14 }, { x: 10, y: -4 }, { x: 10, y: -1.5 }, { x: -10, y: -11.5 }], tone: 'islandWood' });
  drawing.push(...box({ x: 14, y: 5 }, 4.5, 20, 'islandStone', 'islandStone'));
  if (stage >= 2) drawing.push(...ball(-14, -29, 3.5, 'islandStone'), ...ball(14, -19, 3.5, 'islandStone'));
  if (stage >= 3) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -15, y: -33 }, { x: -8, y: -42 }, { x: 4, y: -40 }, { x: 15, y: -23 }, { x: 12, y: -23 }, { x: 3, y: -37 }, { x: -7, y: -39 }, { x: -12, y: -33 }], tone: 'laub' },
      dot(-9, -40, 2, 'islandRoof'),
      dot(2, -39, 2, 'islandRoof'),
      dot(11, -28, 2, 'islandRoof'),
    );
  }
  return drawing;
}

/** Wasserpumpe mit Schwengel auf einer Steinplatte; Stufe 2 mit Trog, Stufe 3 mit Wasserstrahl. */
function wasserpumpe(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45), ...box({ x: -3, y: 0 }, 10, 3, 'islandStone', 'islandStone')];
  if (stage >= 2) drawing.push(...box({ x: 11, y: 4 }, 6, 6, 'islandWater', 'islandWood'));
  drawing.push(
    rect(-6.5, -26, 7, 25, 'islandRoofAlt'),
    shadeRect(-3, -26, 3.5, 25),
    { type: 'oval', x: -7.5, y: -29, width: 9, height: 4, tone: 'islandRoofAlt' },
    { type: 'flaeche', points: [{ x: 0, y: -21 }, { x: 9, y: -19 }, { x: 9, y: -16 }, { x: 0, y: -17 }], tone: 'islandRoofAlt' },
    { type: 'flaeche', points: [{ x: -4, y: -28 }, { x: -18, y: -36 }, { x: -17, y: -38 }, { x: -3, y: -30 }], tone: 'islandWood' },
  );
  if (stage >= 3) drawing.push(rect(7, -16, 2, 13, 'islandWater'), dot(8, -3, 2, 'islandWater'));
  return drawing;
}

/** Werkbank: Platte auf Beinen mit Ablage und Schraubstock; Stufe 2 mit Werkzeugbrett dahinter, Stufe 3 mit Brettern und Hammer. */
function werkbank(stage: Stage): ArtPrimitive[] {
  const top = { x: 0, y: -12 };
  const drawing: ArtPrimitive[] = [shadow(tile * 0.55)];
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -16, y: -34 }, { x: 4, y: -24 }, { x: 4, y: -12 }, { x: -16, y: -22 }], tone: 'islandWood' },
      rect(-12, -29, 1.5, 8, 'ink'),
      { type: 'flaeche', points: [{ x: -7, y: -27 }, { x: -3, y: -25 }, { x: -3, y: -18 }, { x: -7, y: -20 }], tone: 'islandStone' },
    );
  }
  drawing.push(
    post(-14, -1, 11, 2.5, 'islandWood'),
    post(14, -1, 11, 2.5, 'islandWood'),
    ...box({ x: 0, y: -3 }, 13, 1.5, 'islandWood', 'islandWood'),
    post(0, 7, 12, 2.5, 'islandWood'),
    ...box(top, 16, 3, 'islandSand', 'islandWood'),
    ...box({ x: 10, y: -15 }, 3, 4, 'islandStone', 'islandStone'),
  );
  if (stage >= 3) drawing.push(...box({ x: -6, y: -16 }, 7, 2, 'islandWood', 'islandWood'), ...box({ x: -6, y: -18 }, 6, 2, 'islandSand', 'islandWood'), rect(2, -22, 6, 2.5, 'islandStone'), rect(4, -20, 1.5, 4, 'islandEarth'));
  return drawing;
}

/** Geräteschuppen mit Tür und Zeltdach; Stufe 2 mit Rechen an der Wand, Stufe 3 mit Fenster und Blumenkasten. */
function geraeteschuppen(stage: Stage): ArtPrimitive[] {
  const at = { x: 0, y: 0 };
  const [a, h] = [15, 16];
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.55),
    ...box(at, a, h, 'islandWood', 'islandWood'),
    wallPatch(at, a, h, 'links', [0.35, 0.75], [0, 0.75], 'ink', 0.3),
    ...pyramidRoof(at, a, h, 12, 'islandRoofAlt'),
  ];
  if (stage >= 2) drawing.push(rect(-18.5, -18, 1.5, 20, 'islandWood'), rect(-21, -20, 6.5, 2, 'islandStone'));
  if (stage >= 3) drawing.push(wallPatch(at, a, h, 'rechts', [0.4, 0.75], [0.4, 0.8], 'islandLamp'), wallPatch(at, a, h, 'rechts', [0.35, 0.8], [0.18, 0.35], 'islandRoof'));
  return drawing;
}

/** Litfaßsäule mit Plakaten; Stufe 2 mit zwei Plakaten mehr, Stufe 3 mit Knauf und Steinsockel. */
function litfasssaeule(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.35)];
  if (stage >= 3) drawing.push(...box({ x: 0, y: 2 }, 9, 3, 'islandStone', 'islandStone'));
  drawing.push(
    { type: 'oval', x: -7, y: -3, width: 14, height: 6, tone: 'islandRoofAlt' },
    rect(-7, -32, 14, 32, 'islandRoofAlt'),
    rect(-5.5, -27, 7, 10, 'surfaceCard'),
  );
  if (stage >= 2) drawing.push(rect(-6, -15, 6, 9, 'islandLamp'), rect(1.5, -22, 5, 12, 'islandRoof'));
  drawing.push(
    { type: 'flaeche', points: [{ x: 0, y: -32 }, { x: 7, y: -32 }, { x: 7, y: 0 }, { x: 0, y: 0 }], tone: 'ink', opacity: opacity.shadeRight },
    { type: 'oval', x: -9, y: -35, width: 18, height: 5, tone: 'islandRoofAlt' },
    { type: 'kreis', x: 0, y: -36, r: 6, tone: 'islandRoofAlt' },
    { type: 'halbkreis', x: 0, y: -36, r: 6, tone: 'ink', opacity: opacity.shadeRight },
  );
  if (stage >= 3) drawing.push(...ball(0, -43, 2, 'islandLamp'));
  return drawing;
}

/** Pavillon: Zeltdach auf Säulen über einem Steinboden; Stufe 2 mit Geländer, Stufe 3 mit Knauf und Blumenampel. */
function pavillon(stage: Stage): ArtPrimitive[] {
  const [a, b] = [17, 8.5];
  const columns = [post(-a + 2, -3, 20, 2.5, 'surfaceCard'), post(0, b - 4, 20, 2.5, 'surfaceCard'), post(a - 2, -3, 20, 2.5, 'surfaceCard')];
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...box({ x: 0, y: 0 }, a + 1, 3, 'islandStone', 'islandStone'), ...columns];
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -a + 2, y: -11 }, { x: 0, y: b - 13 }, { x: 0, y: b - 11 }, { x: -a + 2, y: -9 }], tone: 'surfaceCard' },
      { type: 'flaeche', points: [{ x: 0, y: b - 13 }, { x: a - 2, y: -11 }, { x: a - 2, y: -9 }, { x: 0, y: b - 11 }], tone: 'surfaceCard' },
    );
  }
  drawing.push(...pyramidRoof({ x: 0, y: -3 }, a + 2, 20, 14, 'islandRoof'));
  if (stage >= 3) drawing.push(...ball(0, -38.5, 2, 'islandLamp'), rect(-8.5, -18, 1, 4, 'ink'), ...ball(-8, -12, 3.5, 'laub'), dot(-9, -13, 1.2, 'islandRoof'));
  return drawing;
}

/** Sonnenuhr: Zifferblatt auf einer Steinsäule; Stufe 2 mit Stundenmarken und Sockel, Stufe 3 mit Blumenring. */
function sonnenuhr(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.4)];
  if (stage >= 3) {
    drawing.push(
      { type: 'oval', x: -17, y: -2, width: 10, height: 5, tone: 'laub' },
      { type: 'oval', x: 7, y: -2, width: 10, height: 5, tone: 'laub' },
      dot(-13, -1, 2, 'islandLamp'),
      dot(11, -1, 2, 'islandRoof'),
    );
  }
  if (stage >= 2) drawing.push(...box({ x: 0, y: 2 }, 9, 3, 'islandStone', 'islandStone'));
  drawing.push(
    ...box({ x: 0, y: -1 }, 4.5, 15, 'islandStone', 'islandStone'),
    { type: 'flaeche', points: [{ x: 0, y: -23 }, { x: 12, y: -17 }, { x: 0, y: -11 }, { x: -12, y: -17 }], tone: 'islandSand' },
    { type: 'flaeche', points: [{ x: 0, y: -17 }, { x: 8, y: -15 }, { x: 0, y: -16 }], tone: 'ink', opacity: opacity.shadeLeft },
    { type: 'flaeche', points: [{ x: -1, y: -17 }, { x: 4, y: -27 }, { x: 4, y: -18 }], tone: 'islandEarth' },
  );
  if (stage >= 2) drawing.push(dot(-8, -17, 1, 'ink'), dot(0, -21, 1, 'ink'), dot(8, -17, 1, 'ink'), dot(0, -13, 1, 'ink'));
  return drawing;
}

/** Marktstand: Theke unter einem gestreiften Dach; Stufe 2 mit Obst auf der Theke, Stufe 3 mit Schild und Kürbis. */
function marktstand(stage: Stage): ArtPrimitive[] {
  const at = { x: 0, y: 0 };
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), post(-15, -7, 30, 2, 'islandWood'), post(15, -7, 30, 2, 'islandWood'), ...box(at, 15, 11, 'islandSand', 'islandWood')];
  drawing.push(wallPatch(at, 15, 11, 'links', [0, 1], [0.6, 0.75], 'islandSand'));
  if (stage >= 2) {
    drawing.push(dot(-7, -13, 2.5, 'islandRoof'), dot(-3, -11, 2.5, 'islandRoof'), dot(2, -14, 2.5, 'islandLamp'), dot(6, -12, 2.5, 'islandLamp'), dot(-1, -16, 2.5, 'laub'));
  }
  // Markise in Streifen, warm und hell im Wechsel.
  for (let stripe = 0; stripe < 5; stripe += 1) {
    const x0 = -18 + stripe * 7.2;
    drawing.push({ type: 'flaeche', points: [{ x: x0, y: -36 }, { x: x0 + 7.2, y: -36 }, { x: x0 + 7.2, y: -28 }, { x: x0, y: -28 }], tone: stripe % 2 === 0 ? 'islandRoof' : 'surfaceCard' });
  }
  drawing.push({ type: 'flaeche', points: [{ x: 0, y: -36 }, { x: 18, y: -36 }, { x: 18, y: -28 }, { x: 0, y: -28 }], tone: 'ink', opacity: opacity.shadeRight });
  if (stage >= 3) drawing.push(rect(-8, -26, 12, 5, 'islandSand'), rect(-6, -24, 8, 1, 'ink'), ...ball(12, 8, 4, 'islandFoliageAutumn'));
  return drawing;
}

/** Punkte eines halben Ovals über der Grundlinie `cy`, von links nach rechts. */
function dome(cx: number, cy: number, rx: number, ry: number, from = 0, to = 1): { x: number; y: number }[] {
  return Array.from({ length: 13 }, (_, step) => {
    const angle = Math.PI * (1 - (from + ((to - from) * step) / 12));
    return { x: cx + rx * Math.cos(angle), y: cy - ry * Math.sin(angle) };
  });
}

/** Backofen: Kuppel aus Lehm auf einem Steinsockel; Stufe 2 mit Brennholz, Stufe 3 mit Rauch aus dem Schornstein. */
function backofen(stage: Stage): ArtPrimitive[] {
  const base = -6;
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...box({ x: 0, y: 0 }, 15, 6, 'islandStone', 'islandStone')];
  if (stage >= 3) drawing.push(rect(5, -29, 4, 12, 'islandStone'));
  drawing.push(
    { type: 'flaeche', points: dome(0, base, 13, 15), tone: 'islandEarth' },
    { type: 'flaeche', points: [...dome(0, base, 13, 15, 0.5, 1), { x: 0, y: base }], tone: 'ink', opacity: opacity.shadeRight },
    { type: 'flaeche', points: dome(-5, base, 4.5, 7), tone: 'ink', opacity: 0.6 },
  );
  if (stage >= 2) drawing.push(...box({ x: 16, y: 5 }, 5, 4, 'islandEarth', 'islandWood'), ...box({ x: 16, y: 1 }, 4, 3, 'islandEarth', 'islandWood'));
  if (stage >= 3) drawing.push(dot(8, -32, 3, 'surfaceCard'), dot(11, -36, 2.5, 'surfaceCard'));
  return drawing;
}

/** Gewächshaus aus Glas mit Pflanzen darin; Stufe 2 mit Tür und mehr Pflanzen, Stufe 3 mit Blumentöpfen davor. */
function gewaechshaus(stage: Stage): ArtPrimitive[] {
  const at = { x: 0, y: 0 };
  const [a, h, r] = [16, 13, 10];
  const b = a / 2;
  const drawing: ArtPrimitive[] = [shadow(tile * 0.5), ...box(at, a, h, 'islandWater', 'islandWater')];
  drawing.push(...ball(-9, -4, 4, 'laub'), ...ball(7, -3, 4, 'laub'));
  if (stage >= 2) drawing.push(...ball(-2, -6, 3.5, 'laub'), wallPatch(at, a, h, 'links', [0.4, 0.7], [0, 0.85], 'surfaceCard', 0.7));
  // Sprossen und Dachkanten aus hellem Holz über dem gläsernen Zeltdach.
  for (const u of [0, 0.5, 1]) drawing.push(wallPatch(at, a, h, 'links', [u - 0.03, u + 0.03], [0, 1], 'surfaceCard'));
  for (const u of [0.5, 0.97]) drawing.push(wallPatch(at, a, h, 'rechts', [u - 0.03, u + 0.03], [0, 1], 'surfaceCard'));
  drawing.push(...pyramidRoof(at, a, h, r, 'islandWater'));
  const apex = { x: 0, y: -h - r };
  for (const corner of [{ x: -a, y: -h }, { x: 0, y: -h + b }, { x: a, y: -h }]) {
    drawing.push({ type: 'flaeche', points: [{ x: apex.x - 0.7, y: apex.y }, { x: apex.x + 0.7, y: apex.y }, { x: corner.x + 0.7, y: corner.y }, { x: corner.x - 0.7, y: corner.y }], tone: 'surfaceCard' });
  }
  if (stage >= 3) drawing.push(...box({ x: -16, y: 9 }, 3, 4, 'islandEarth', 'islandRoof'), dot(-16, 2, 2.5, 'islandLamp'), ...box({ x: 16, y: 9 }, 3, 4, 'islandEarth', 'islandRoof'), dot(16, 2, 2.5, 'islandRoof'));
  return drawing;
}

/** Glockenstuhl: Glocke in einem Holzgestell; Stufe 2 mit Dach und Steinsockel, Stufe 3 mit Zugseil und Wimpel. */
function glockenstuhl(stage: Stage): ArtPrimitive[] {
  const drawing: ArtPrimitive[] = [shadow(tile * 0.45)];
  if (stage >= 2) drawing.push(...box({ x: 0, y: 2 }, 13, 3, 'islandStone', 'islandStone'));
  drawing.push(
    post(-10, 0, 26, 3, 'islandWood'),
    post(10, 0, 26, 3, 'islandWood'),
    rect(-12, -26, 24, 3, 'islandWood'),
    { type: 'flaeche', points: [{ x: -5, y: -10 }, { x: -3.5, y: -20 }, { x: 0, y: -23 }, { x: 3.5, y: -20 }, { x: 5, y: -10 }], tone: 'islandLamp' },
    { type: 'flaeche', points: [{ x: 0, y: -23 }, { x: 3.5, y: -20 }, { x: 5, y: -10 }, { x: 0, y: -10 }], tone: 'ink', opacity: opacity.shadeRight },
    dot(0, -9, 1.5, 'islandEarth'),
  );
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -15, y: -25 }, { x: 0, y: -35 }, { x: 0, y: -25 }], tone: 'islandRoof' },
      { type: 'flaeche', points: [{ x: 0, y: -35 }, { x: 15, y: -25 }, { x: 0, y: -25 }], tone: 'islandRoof' },
      { type: 'flaeche', points: [{ x: 0, y: -35 }, { x: 15, y: -25 }, { x: 0, y: -25 }], tone: 'ink', opacity: opacity.shadeRight },
    );
  }
  if (stage >= 3) drawing.push(rect(4, -10, 1, 8, 'islandSand'), rect(-0.5, -42, 1, 7, 'islandWood'), { type: 'flaeche', points: [{ x: 0.5, y: -42 }, { x: 7, y: -40 }, { x: 0.5, y: -38 }], tone: 'islandRoofAlt' });
  return drawing;
}

/** Baumhaus: Hütte auf einem Baum; Stufe 2 mit Leiter und Fenster, Stufe 3 mit Wimpel auf dem Dach. */
function baumhaus(stage: Stage): ArtPrimitive[] {
  const hut = { x: 0, y: -18 };
  const [a, h] = [11, 9];
  const drawing: ArtPrimitive[] = [
    shadow(tile * 0.45),
    ...ball(0, -24, 15, 'laub'),
    rect(-3, -18, 6, 18, 'islandEarth'),
    shadeRect(0, -18, 3, 18),
    ...box(hut, a, h, 'islandWood', 'islandWood'),
    ...pyramidRoof(hut, a + 1, h, 8, 'islandRoof'),
  ];
  if (stage >= 2) {
    drawing.push(rect(-12, -13, 1.2, 13, 'islandWood'), rect(-7, -11, 1.2, 11, 'islandWood'));
    for (const y of [-3, -7, -11]) drawing.push(rect(-12, y, 6, 1.2, 'islandWood'));
    drawing.push(wallPatch(hut, a, h, 'rechts', [0.35, 0.7], [0.3, 0.75], 'islandLamp'));
  }
  if (stage >= 3) drawing.push(rect(-0.5, -42, 1, 7, 'islandWood'), { type: 'flaeche', points: [{ x: 0.5, y: -42 }, { x: 7, y: -40 }, { x: 0.5, y: -38 }], tone: 'islandRoofAlt' });
  return drawing;
}

/** Aussichtsturm: Plattform auf schrägen Beinen; Stufe 2 mit Leiter und Geländer, Stufe 3 mit Fahne auf dem Dach. */
function aussichtsturm(stage: Stage): ArtPrimitive[] {
  const deck = { x: 0, y: -18 };
  const top = deck.y - 3;
  const leg = (x0: number, y0: number, x1: number): ArtPrimitive => ({
    type: 'flaeche',
    points: [{ x: x0 - 1.5, y: y0 }, { x: x0 + 1.5, y: y0 }, { x: x1 + 1.5, y: deck.y }, { x: x1 - 1.5, y: deck.y }],
    tone: 'islandWood',
  });
  const drawing: ArtPrimitive[] = [shadow(tile * 0.4), leg(-14, 0, -9), leg(14, 0, 9), leg(0, 7, 0)];
  if (stage >= 2) {
    drawing.push(rect(-4, deck.y, 1.2, 24, 'islandSand'), rect(3, deck.y, 1.2, 24, 'islandSand'));
    for (const y of [0, -6, -12]) drawing.push(rect(-4, y, 8, 1.2, 'islandSand'));
  }
  drawing.push(...box(deck, 12, 3, 'islandSand', 'islandWood'));
  if (stage >= 2) {
    drawing.push(
      { type: 'flaeche', points: [{ x: -12, y: top - 5 }, { x: 0, y: top + 1 }, { x: 0, y: top + 2.5 }, { x: -12, y: top - 3.5 }], tone: 'islandWood' },
      { type: 'flaeche', points: [{ x: 0, y: top + 1 }, { x: 12, y: top - 5 }, { x: 12, y: top - 3.5 }, { x: 0, y: top + 2.5 }], tone: 'islandWood' },
    );
  }
  drawing.push(post(-11, top, 8, 1.5, 'islandWood'), post(11, top, 8, 1.5, 'islandWood'), ...pyramidRoof({ x: 0, y: top }, 13, 8, 8, 'islandRoofAlt'));
  if (stage >= 3) drawing.push(rect(-0.5, -42, 1, 5, 'islandWood'), { type: 'flaeche', points: [{ x: 0.5, y: -42 }, { x: 7, y: -40.5 }, { x: 0.5, y: -39 }], tone: 'islandRoof' });
  return drawing;
}

/** Motiv je Level-Bauplan der Rolle Bauen; keiner leuchtet abends. */
export const bauenLevelMotifs: Readonly<Record<string, Motif>> = {
  gartenzaun: { draw: gartenzaun, light: null },
  kistenstapel: { draw: kistenstapel, light: null },
  schubkarre: { draw: schubkarre, light: null },
  regentonne: { draw: regentonne, light: null },
  gartentisch: { draw: gartentisch, light: null },
  haengematte: { draw: haengematte, light: null },
  gartentor: { draw: gartentor, light: null },
  wasserpumpe: { draw: wasserpumpe, light: null },
  werkbank: { draw: werkbank, light: null },
  geraeteschuppen: { draw: geraeteschuppen, light: null },
  litfasssaeule: { draw: litfasssaeule, light: null },
  pavillon: { draw: pavillon, light: null },
  sonnenuhr: { draw: sonnenuhr, light: null },
  marktstand: { draw: marktstand, light: null },
  backofen: { draw: backofen, light: null },
  gewaechshaus: { draw: gewaechshaus, light: null },
  glockenstuhl: { draw: glockenstuhl, light: null },
  baumhaus: { draw: baumhaus, light: null },
  aussichtsturm: { draw: aussichtsturm, light: null },
};

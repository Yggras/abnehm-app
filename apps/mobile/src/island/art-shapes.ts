import type { Stage } from '@abnehm/game-rules/catalog';

import { opacity, type ColorToken } from '../design';

// Grundformen und Bausteine der Inselgrafiken (Design-System › Insel): flächig, ohne Konturen und Verläufe,
// zweitönig mit Licht von links oben. Rechte Seiten dunkelt `ink` mit `opacity-shade-right` ab, linke mit
// `opacity-shade-left`, der Schlagschatten fällt nach rechts unten (`opacity-cast-shadow`). Koordinaten sind dp
// bei Zoom 1 um die Feldmitte; y wächst nach unten. Die Motive stehen in `art.ts` und je Levelbereich in
// eigenen Dateien (`art-levels-bauen.ts`, `art-levels-natur.ts`).

export type ArtPoint = Readonly<{ x: number; y: number }>;

/** Farbe einer Grundform; `laub` ist das Laub der Jahreszeit. */
export type ArtTone = ColorToken | 'laub';

export type ArtPrimitive =
  | Readonly<{ type: 'flaeche'; points: readonly ArtPoint[]; tone: ArtTone; opacity?: number }>
  | Readonly<{ type: 'kreis'; x: number; y: number; r: number; tone: ArtTone; opacity?: number }>
  /** Rechte Hälfte eines Kreises, die Schattenseite bei Licht von links oben. */
  | Readonly<{ type: 'halbkreis'; x: number; y: number; r: number; tone: ArtTone; opacity?: number }>
  | Readonly<{ type: 'oval'; x: number; y: number; width: number; height: number; tone: ArtTone; opacity?: number }>;

/** Motiv eines Bauplans: Zeichnung je Stufe und, falls es abends leuchtet, wo (Stufe 1, vor dem Skalieren). */
export type Motif = Readonly<{ draw: (stage: Stage) => ArtPrimitive[]; light: ArtPoint | null }>;

/**
 * Deckkraft von Öffnungen in `ink` bzw. hellem Glas: Schuppentür (`door`), tiefe Öffnungen wie Ofenloch und Flugloch
 * (`deep`), Glastür des Gewächshauses (`glassDoor`). Designwerte aus #214, nicht belegt.
 */
export const openings = { door: 0.3, deep: 0.6, glassDoor: 0.7 } as const;

/** Schlagschatten nach rechts unten um die Feldmitte; auch Momo steht darauf (`IslandArt.tsx`). */
export function shadow(width: number): ArtPrimitive {
  return { type: 'oval', x: -width / 2 + 4, y: -2, width, height: width / 2.4, tone: 'ink', opacity: opacity.castShadow };
}

/** Quader auf dem Boden: Grundriss eine Raute mit halber Breite `a` um `at`, Höhe `h`. */
export function box(at: ArtPoint, a: number, h: number, top: ArtTone, side: ArtTone): ArtPrimitive[] {
  const b = a / 2;
  const { x, y } = at;
  const left = [{ x: x - a, y: y - h }, { x, y: y - h + b }, { x, y: y + b }, { x: x - a, y }];
  const right = [{ x, y: y - h + b }, { x: x + a, y: y - h }, { x: x + a, y }, { x, y: y + b }];
  return [
    { type: 'flaeche', points: left, tone: side },
    { type: 'flaeche', points: left, tone: 'ink', opacity: opacity.shadeLeft },
    { type: 'flaeche', points: right, tone: side },
    { type: 'flaeche', points: right, tone: 'ink', opacity: opacity.shadeRight },
    { type: 'flaeche', points: [{ x, y: y - h - b }, { x: x + a, y: y - h }, { x, y: y - h + b }, { x: x - a, y: y - h }], tone: top },
  ];
}

/**
 * Ein Ausschnitt einer Seitenwand des Quaders `box(at, a, h, …)`, etwa Tür oder Fenster: `u` läuft entlang der
 * Wand von hinten (0) nach vorn (1), `v` von unten (0) bis zur Oberkante (1).
 */
export function wallPatch(
  at: ArtPoint,
  a: number,
  h: number,
  side: 'links' | 'rechts',
  [u0, u1]: readonly [number, number],
  [v0, v1]: readonly [number, number],
  tone: ArtTone,
  shade?: number,
): ArtPrimitive {
  const b = a / 2;
  const point = (u: number, v: number): ArtPoint =>
    side === 'links' ? { x: at.x - a + a * u, y: at.y + b * u - h * v } : { x: at.x + a - a * u, y: at.y + b * u - h * v };
  const points = [point(u0, v0), point(u1, v0), point(u1, v1), point(u0, v1)];
  return shade === undefined ? { type: 'flaeche', points, tone } : { type: 'flaeche', points, tone, opacity: shade };
}

/** Zeltdach über der Oberseite des Quaders `box(at, a, h, …)`, `r` hoch; die rechte Dachfläche liegt im Schatten. */
export function pyramidRoof(at: ArtPoint, a: number, h: number, r: number, tone: ArtTone): ArtPrimitive[] {
  const b = a / 2;
  const { x, y } = at;
  const apex = { x, y: y - h - r };
  const left = [{ x: x - a, y: y - h }, { x, y: y - h + b }, apex];
  const right = [{ x, y: y - h + b }, { x: x + a, y: y - h }, apex];
  return [
    { type: 'flaeche', points: left, tone },
    { type: 'flaeche', points: right, tone },
    { type: 'flaeche', points: right, tone: 'ink', opacity: opacity.shadeRight },
  ];
}

/** Kugel mit Schattenseite rechts, etwa Laub oder ein Busch. */
export function ball(x: number, y: number, r: number, tone: ArtTone): ArtPrimitive[] {
  return [
    { type: 'kreis', x, y, r, tone },
    { type: 'halbkreis', x, y, r, tone: 'ink', opacity: opacity.shadeRight },
  ];
}

/** Eine Fläche und dieselbe Fläche in `ink` mit `opacity-shade-right` darüber: die Schattenseite. */
export function shadedFace(points: readonly ArtPoint[], tone: ArtTone): ArtPrimitive[] {
  return [
    { type: 'flaeche', points, tone },
    { type: 'flaeche', points, tone: 'ink', opacity: opacity.shadeRight },
  ];
}

/** Liegendes Blatt als Oval um (x, y), standardmäßig im Laub der Jahreszeit. */
export function leaf(x: number, y: number, width: number, height: number, tone: ArtTone = 'laub'): ArtPrimitive {
  return { type: 'oval', x: x - width / 2, y: y - height / 2, width, height, tone };
}

/** Baumstamm mit Fuß in der Feldmitte, `h` hoch und `w` breit, rechte Hälfte im Schatten. */
export function trunk(h: number, w: number, tone: ArtTone = 'islandEarth'): ArtPrimitive[] {
  return [rect(-w / 2, -h, w, h, tone), shadeRect(0, -h, w / 2, h)];
}

/** Flaches Beet als Raute mit halber Breite `a` um die Feldmitte, mit sichtbarer Vorderkante (2 dp). */
export function bed(a: number, tone: ArtTone): ArtPrimitive[] {
  const b = a / 2;
  const edge = 2;
  const left = [{ x: -a, y: 0 }, { x: 0, y: b }, { x: 0, y: b + edge }, { x: -a, y: edge }];
  const right = [{ x: 0, y: b }, { x: a, y: 0 }, { x: a, y: edge }, { x: 0, y: b + edge }];
  return [
    { type: 'flaeche', points: [{ x: 0, y: -b }, { x: a, y: 0 }, { x: 0, y: b }, { x: -a, y: 0 }], tone },
    { type: 'flaeche', points: left, tone },
    { type: 'flaeche', points: left, tone: 'ink', opacity: opacity.shadeLeft },
    ...shadedFace(right, tone),
  ];
}

export function dot(x: number, y: number, r: number, tone: ArtTone): ArtPrimitive {
  return { type: 'kreis', x, y, r, tone };
}

export function rect(x: number, y: number, width: number, height: number, tone: ArtTone): ArtPrimitive {
  return { type: 'flaeche', points: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }], tone };
}

/** Schattenseite eines Rechtecks bei Licht von links oben: `ink` mit `opacity-shade-right`. */
export function shadeRect(x: number, y: number, width: number, height: number): ArtPrimitive {
  return { ...rect(x, y, width, height, 'ink'), opacity: opacity.shadeRight };
}

/** Wimpel nach rechts an einer Stange bei x: Stange von `top` an `pole` lang, Fahne `flag` hoch. */
export function pennant(x: number, top: number, pole: number, flag: number, tone: ArtTone): ArtPrimitive[] {
  return [
    rect(x - 0.5, top, 1, pole, 'islandWood'),
    { type: 'flaeche', points: [{ x: x + 0.5, y: top }, { x: x + 7, y: top + flag / 2 }, { x: x + 0.5, y: top + flag }], tone },
  ];
}

/** Senkrechter Pfosten mit Fuß bei (x, y), `h` hoch und `w` breit. */
export function post(x: number, y: number, h: number, w: number, tone: ArtTone): ArtPrimitive {
  return rect(x - w / 2, y - h, w, h, tone);
}

/**
 * Punkte eines halben Ovals über der Grundlinie `cy`, von links nach rechts, etwa eine Kuppel; `from` und `to`
 * schneiden davon einen Teil aus (0 links, 1 rechts).
 */
export function dome(cx: number, cy: number, rx: number, ry: number, from = 0, to = 1): ArtPoint[] {
  return Array.from({ length: 13 }, (_, step) => {
    const angle = Math.PI * (1 - (from + ((to - from) * step) / 12));
    return { x: cx + rx * Math.cos(angle), y: cy - ry * Math.sin(angle) };
  });
}

export function scaled(drawing: readonly ArtPrimitive[], k: number): ArtPrimitive[] {
  return drawing.map((shape) => {
    switch (shape.type) {
      case 'flaeche':
        return { ...shape, points: shape.points.map(({ x, y }) => ({ x: x * k, y: y * k })) };
      case 'kreis':
      case 'halbkreis':
        return { ...shape, x: shape.x * k, y: shape.y * k, r: shape.r * k };
      case 'oval':
        return { ...shape, x: shape.x * k, y: shape.y * k, width: shape.width * k, height: shape.height * k };
    }
  });
}

import type { ColorToken } from '../design';
import { polygonPath } from './IslandArt';
import type { Polygon, SceneItem } from './scene-model';

// Boden der Insel in wenigen Pfaden (#205). Mit allen sieben Gebieten hat die Insel fast tausend Bodenzellen; ein
// eigener Skia-Pfad je Feld, Erdkante und Inselschatten sprengte den Lastrahmen des Spikes (Spezifikation 4,
// Abschnitt 7: 1.382 Elemente). Gleichartige Flächen einer zusammenhängenden Folge der Zeichenliste teilen sich
// deshalb einen Pfad: erst die Grundfarben, darüber Bereichsfärbung und Schatten. Felder überlappen sich nicht,
// Erdkanten nur an gemeinsamen Rändern, also bleibt das Bild gleich. Das Szenenmodell bleibt je Feld, damit Treffer,
// Bau-Modus und Tests weiter mit Feldschlüsseln arbeiten.

/** Einträge, die `groundPaths` bündelt. */
export type GroundItem = Extract<SceneItem, Readonly<{ type: 'inselschatten' | 'seite' | 'feld' }>>;

export function isGroundItem(item: SceneItem): item is GroundItem {
  return item.type === 'inselschatten' || item.type === 'seite' || item.type === 'feld';
}

/** Ein gebündelter Pfad: alle Flächen einer Farbe und Deckkraft. */
export type GroundPath = Readonly<{ key: string; path: string; tone: ColorToken; opacity: number }>;

/** Bündelt eine Folge von Bodeneinträgen; Grundfarben kommen vor Färbung und Schatten, sonst in erster Reihenfolge. */
export function groundPaths(items: readonly GroundItem[]): GroundPath[] {
  const passes = new Map<string, { pass: number; type: GroundItem['type']; tone: ColorToken; opacity: number; polygons: Polygon[] }>();
  const add = (pass: number, type: GroundItem['type'], tone: ColorToken, opacity: number, polygon: Polygon) => {
    const key = `${type}-${pass}-${tone}-${opacity}`;
    const entry = passes.get(key) ?? { pass, type, tone, opacity, polygons: [] };
    entry.polygons.push(polygon);
    passes.set(key, entry);
  };
  for (const item of items) {
    add(0, item.type, item.tone, 1, item.polygon);
    if (item.type === 'seite') add(1, item.type, 'ink', item.shade, item.polygon);
    if (item.type === 'feld' && item.tint !== null) add(1, item.type, item.tint.tone, item.tint.opacity, item.polygon);
  }
  return [...passes]
    .sort(([, a], [, b]) => a.pass - b.pass)
    .map(([key, { tone, opacity, polygons }]) => ({ key, path: polygons.map(polygonPath).join(' '), tone, opacity }));
}

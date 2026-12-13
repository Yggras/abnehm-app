import type { Polygon } from './scene-model';
import { groundPaths, type GroundItem } from './ground-paths';

// Bündelung des Bodens (#205): Mit allen sieben Gebieten hat die Insel fast tausend Bodenzellen. Je Zelle ein eigener
// Skia-Pfad sprengte den Lastrahmen des Spikes (Spezifikation 4, Abschnitt 7); gleichartige Flächen teilen sich deshalb
// einen Pfad. Felder überlappen sich nicht, also bleibt das Bild gleich.

const diamond = (x: number): Polygon => [{ x, y: 0 }, { x: x + 32, y: 16 }, { x, y: 32 }, { x: x - 32, y: 16 }];

const field = (x: number, tone: 'islandGrass' | 'islandSand', tint: boolean): GroundItem => ({
  layer: 'felder',
  type: 'feld',
  field: `grundinsel:${x}:0`,
  polygon: diamond(64 * x),
  tone,
  tint: tint ? { tone: 'self', opacity: 0.28 } : null,
});

test('fasst Felder je Farbe zu einem Pfad zusammen; die Bereichsfärbung liegt darüber', () => {
  const paths = groundPaths([field(0, 'islandGrass', true), field(1, 'islandSand', false), field(2, 'islandGrass', true)]);

  expect(paths.map(({ tone, opacity }) => [tone, opacity])).toEqual([
    ['islandGrass', 1],
    ['islandSand', 1],
    ['self', 0.28],
  ]);
  // Jeder Pfad enthält alle seine Rauten als eigene Teilpfade.
  expect(paths.map(({ path }) => path.split('Z').length - 1)).toEqual([2, 1, 2]);
});

test('zeichnet die Erdschicht zuerst in Erde und darüber den Schatten je Seite', () => {
  const side = (shade: number): GroundItem => ({ layer: 'sockel', type: 'seite', field: 'grundinsel:0:0', side: shade < 0.2 ? 'links' : 'rechts', polygon: diamond(0), tone: 'islandEarth', shade });

  expect(groundPaths([side(0.12), side(0.24), side(0.12)]).map(({ tone, opacity }) => [tone, opacity])).toEqual([
    ['islandEarth', 1],
    ['ink', 0.12],
    ['ink', 0.24],
  ]);
});

test('gibt jedem Pfad einen stabilen Schlüssel', () => {
  const items = [field(0, 'islandGrass', false), field(1, 'islandSand', false)];
  expect(groundPaths(items).map(({ key }) => key)).toEqual(groundPaths([...items].reverse()).map(({ key }) => key).reverse());
});

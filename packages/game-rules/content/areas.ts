import type { Area, Blueprint, Deko, FieldPlanEntry, FieldSide, LandscapeTemplate } from '../src/catalog.ts';
import { rect, stageArt } from './define.ts';

// Gebiete (Spezifikation 4, Abschnitte 4 und 5): An jedem Formlevel schaltet ein festes Gebiet frei, Gebiet 1 aus
// #204, die Gebiete 2–7 und die Landschaftsvorlagen der endlosen Gebiete aus #205. Motive, Namen und Lage sind
// Designwerte aus diesen Tickets, nicht belegt; die Grafiken zeichnet die App (`apps/mobile/src/island/art.ts` und
// `art-areas.ts`). Jeder Entdeckungs-Bauplan hat als Preislevel das Freischaltlevel seines Gebiets, wie in #204.
//
// Lage (Festlegung in #205): Jedes Gebiet besteht aus zwei Blöcken von 8 × 5 Feldern, einem je Seite. Seite a
// liegt links (kleines x), Seite b rechts, wie auf der Grundinsel. Die Gebiete legen sich als Ring um die
// Grundinsel; vorn bleibt der Strand, und Gebiet 7 ragt als Landzunge nach hinten. Dort wachsen die endlosen
// Gebiete weiter (`fieldPlacement` in `src/areas.ts`). Weil alle festen Gebiete schon vor der Freischaltung unter
// Nebel zu sehen sind, zeigt die Insel von Anfang an ihren Umriss.
//
//   y \ x        −8 … −1    0 … 7      8 … 15     16 … 23
//   −15 … −11               7a          7b                    Lagunenriff (43)
//   −10 … −6     6a          5a          5b          6b       Steingarten (26), Windhöhe (34)
//    −5 … −1     3a          1a          1b          3b       Schilfwiese (4), Waldrand (13)
//     0 … 4      2a       Grundinsel (16 × 12)       2b       Kieselbucht (8)
//     5 … 9      4a                                  4b       Dünenstrand (19)
//    10 … 11     4 Strand    Strand der Grundinsel   4 Strand
//
// Je Seite bringt ein Gebiet 10 Felder Ecke und 30 Felder Rollenbereich, den Zuwachs aus Abschnitt 3. Die Ecke
// (2 × 5 Felder) liegt immer an der Ecke derselben Seite, sodass jede Person eine zusammenhängende Ecke behält.

const discoveryBlueprint = (key: string, name: string, role: Blueprint['role'], priceLevel: number): Blueprint => ({
  key, name, role, origin: 'entdeckung', priceLevel, art: stageArt(key),
});

/** Ein Gebiet mit zwei Entdeckungs-Bauplänen je Rolle und einer Entdeckungs-Deko; die Baupläne kosten nach dem Freischaltlevel. */
type AreaContent = Readonly<{
  key: string;
  name: string;
  unlockLevel: number;
  fields: readonly FieldPlanEntry[];
  bauen: readonly [readonly [key: string, name: string], readonly [key: string, name: string]];
  natur: readonly [readonly [key: string, name: string], readonly [key: string, name: string]];
  deko: readonly [key: string, name: string];
}>;

/**
 * Ein Block von 8 × 5 Feldern einer Seite ab (x, y), mit der Ecke als Spalten `cornerColumns` (relativ zum Block) und
 * dem Rest als Rollenbereich.
 */
function block(x: number, y: number, side: FieldSide, cornerColumns: readonly [number, number]): FieldPlanEntry[] {
  return rect(x, y, 8, 5, { kind: 'rollenbereich', side }).map((field) =>
    cornerColumns.includes(field.x - x) ? { x: field.x, y: field.y, kind: 'ecke', side } : field,
  );
}

/** Ein Gebiet aus einem Block links (Seite a) und einem rechts (Seite b), die Ecke je zur Inselmitte hin. */
const wings = (y: number) => [...block(-8, y, 'a', [6, 7]), ...block(16, y, 'b', [0, 1])];

/** Ein Gebiet über der Breite der Grundinsel, die Ecke je am äußeren Rand wie bei der Grundinsel. */
const centre = (y: number) => [...block(0, y, 'a', [0, 1]), ...block(8, y, 'b', [6, 7])];

const areaContents: readonly AreaContent[] = [
  // Gebiet 1 aus #204: ein Streifen hinter der Grundinsel, aufgeteilt wie `centre`, in der Reihenfolge aus #204.
  {
    key: 'schilfwiese',
    name: 'Schilfwiese',
    unlockLevel: 4,
    fields: [
      ...rect(0, -5, 2, 5, { kind: 'ecke', side: 'a' }),
      ...rect(2, -5, 6, 5, { kind: 'rollenbereich', side: 'a' }),
      ...rect(8, -5, 6, 5, { kind: 'rollenbereich', side: 'b' }),
      ...rect(14, -5, 2, 5, { kind: 'ecke', side: 'b' }),
    ],
    bauen: [['steinmauer', 'Steinmauer'], ['briefkasten', 'Briefkasten']],
    natur: [['seerosenteich', 'Seerosenteich'], ['schilfgras', 'Schilfgras']],
    deko: ['steinfrosch', 'Steinfrosch'],
  },
  // Mit dem Krabbler: eine Bucht aus Kieseln links und rechts der Grundinsel.
  {
    key: 'kieselbucht',
    name: 'Kieselbucht',
    unlockLevel: 8,
    fields: wings(0),
    bauen: [['ruderboot', 'Ruderboot'], ['netzgestell', 'Netzgestell']],
    natur: [['strandhafer', 'Strandhafer'], ['sanddorn', 'Sanddorn']],
    deko: ['krabbe', 'Krabbe'],
  },
  {
    key: 'waldrand',
    name: 'Waldrand',
    unlockLevel: 13,
    fields: wings(-5),
    bauen: [['holzstapel', 'Holzstapel'], ['hochsitz', 'Hochsitz']],
    natur: [['moospolster', 'Moospolster'], ['holunder', 'Holunder']],
    deko: ['tannenzapfen', 'Tannenzapfen'],
  },
  // Vorn mit Strand, damit der Strand über die ganze Breite der Insel reicht.
  {
    key: 'duenenstrand',
    name: 'Dünenstrand',
    unlockLevel: 19,
    fields: [...wings(5), ...rect(-8, 10, 8, 2, { kind: 'strand' }), ...rect(16, 10, 8, 2, { kind: 'strand' })],
    bauen: [['strandkorb', 'Strandkorb'], ['sonnenschirm', 'Sonnenschirm']],
    natur: [['stranddistel', 'Stranddistel'], ['seekiefer', 'Seekiefer']],
    deko: ['sandburg', 'Sandburg'],
  },
  // Mit der Spirale: ein Steingarten mit einem Schneckenhaus als Fund.
  {
    key: 'steingarten',
    name: 'Steingarten',
    unlockLevel: 26,
    fields: centre(-10),
    bauen: [['rosenbogen', 'Rosenbogen'], ['steinbruecke', 'Steinbrücke']],
    natur: [['hauswurz', 'Hauswurz'], ['efeuranke', 'Efeuranke']],
    deko: ['schneckenhaus', 'Schneckenhaus'],
  },
  // Mit dem Flügling: eine windige Höhe.
  {
    key: 'windhoehe',
    name: 'Windhöhe',
    unlockLevel: 34,
    fields: wings(-10),
    bauen: [['windmuehle', 'Windmühle'], ['wetterhahn', 'Wetterhahn']],
    natur: [['pusteblumen', 'Pusteblumen'], ['mohnblumen', 'Mohnblumen']],
    deko: ['feder', 'Feder'],
  },
  // Mit dem Lagunendrachen: ein Riff als Landzunge nach hinten.
  {
    key: 'lagunenriff',
    name: 'Lagunenriff',
    unlockLevel: 43,
    fields: centre(-15),
    bauen: [['pfahlhuette', 'Pfahlhütte'], ['schatztruhe', 'Schatztruhe']],
    natur: [['korallenbecken', 'Korallenbecken'], ['mangrove', 'Mangrove']],
    deko: ['drachenei', 'Drachenei'],
  },
];

export const areaBlueprints: readonly Blueprint[] = areaContents.flatMap(({ unlockLevel, bauen, natur }) => [
  ...bauen.map(([key, name]) => discoveryBlueprint(key, name, 'bauen', unlockLevel)),
  ...natur.map(([key, name]) => discoveryBlueprint(key, name, 'natur', unlockLevel)),
]);

export const areaDeko: readonly Deko[] = areaContents.map(({ deko: [key, name] }) => ({ key, name, origin: 'entdeckung', art: key }));

export const areas: readonly Area[] = areaContents.map(({ key, name, unlockLevel, fields, bauen, natur, deko }) => ({
  key,
  name,
  unlockLevel,
  fields,
  discoveryBlueprints: { bauen: [bauen[0][0], bauen[1][0]], natur: [natur[0][0], natur[1][0]] },
  discoveryDeko: [deko[0]],
}));

// Landschaftsvorlagen (Abschnitte 4 und 5): Ab Level 49 kommt alle 6 Level ein endloses Gebiet aus der nächsten Vorlage,
// reihum. Jede füllt das Band von 16 × 5 Feldern hinter der Landzunge (`landscapeBand` in `src/areas.ts`), Seite a links,
// Seite b rechts; sie unterscheiden sich in Name, Lage der Ecke und dem wiederverwendeten Entdeckungs-Bauplan je Rolle.
// Endlose Gebiete bringen keine Deko (Festlegung in #204).

/** Das Band einer Vorlage mit der Ecke je Seite im Rechteck `corner[seite]` ({ x, y, Breite, Höhe }); der Rest ist Rollenbereich. */
function band(corner: Readonly<Record<FieldSide, readonly [x: number, y: number, width: number, height: number]>>): FieldPlanEntry[] {
  const inCorner = (side: FieldSide, x: number, y: number) => {
    const [cx, cy, width, height] = corner[side];
    return x >= cx && x < cx + width && y >= cy && y < cy + height;
  };
  return Array.from({ length: 16 * 5 }, (_, index) => {
    const [x, y] = [index % 16, Math.floor(index / 16)];
    const side: FieldSide = x < 8 ? 'a' : 'b';
    return { x, y, kind: inCorner(side, x, y) ? 'ecke' : 'rollenbereich', side };
  });
}

export const landscapeTemplates: readonly LandscapeTemplate[] = [
  // Die Ecke setzt die der Landzunge fort, am äußeren Rand.
  { key: 'wiesenland', name: 'Wiesenland', fields: band({ a: [0, 0, 2, 5], b: [14, 0, 2, 5] }), discoveryBlueprints: { bauen: 'wetterhahn', natur: 'pusteblumen' } },
  // Die Ecken treffen sich in der Mitte.
  { key: 'waeldchen', name: 'Wäldchen', fields: band({ a: [6, 0, 2, 5], b: [8, 0, 2, 5] }), discoveryBlueprints: { bauen: 'holzstapel', natur: 'holunder' } },
  // Die Ecke liegt als zwei Reihen ganz hinten.
  { key: 'blumenau', name: 'Blumenau', fields: band({ a: [0, 0, 5, 2], b: [11, 0, 5, 2] }), discoveryBlueprints: { bauen: 'rosenbogen', natur: 'mohnblumen' } },
];

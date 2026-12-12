import { describe, expect, it } from 'vitest';

import { gameCatalog } from '../content/index.ts';
import { areaUnlockAt, fieldPlacement } from '../src/areas.ts';
import { indexCatalog } from '../src/catalog.ts';
import { fieldQuota } from '../src/fields.ts';
import { basePrice, upgradePrice } from '../src/prices.ts';
import { unlocksAt } from '../src/unlocks.ts';

// Nachweis für #179: erster Inhalt des ausgelieferten Katalogs (Abschnitte 4 und 5 von #83).

const count = (kind: string, side?: string) =>
  gameCatalog.baseIsland.fields.filter((field) => field.kind === kind && (side === undefined || ('side' in field && field.side === side))).length;

describe('Grundinsel', () => {
  it('hat Strand, Lichtung und Gemeinschaftsplatz', () => {
    expect(count('strand')).toBeGreaterThan(0);
    expect(count('lichtung')).toBeGreaterThan(0);
    expect(count('gemeinschaftsplatz')).toBeGreaterThanOrEqual(9); // Platz für neun Wahrzeichen
  });

  it.each(['a', 'b'])('gibt Seite %s die Startfelder: 20 Ecke und 40 Rollenbereich', (side) => {
    expect(count('ecke', side)).toBe(20);
    expect(count('rollenbereich', side)).toBe(40);
  });
});

describe('Schlüpfen', () => {
  const start = unlocksAt(gameCatalog, 1);
  const index = indexCatalog(gameCatalog);
  const blueprintsOf = (role: string) =>
    start.blueprints.flatMap(({ key }) => {
      const found = index.find('bauplan', key);
      return found.type === 'found' && found.entry.role === role ? [found.entry] : [];
    });

  it.each(['bauen', 'natur'])('schaltet je Rolle drei Start-Baupläne zu 1, 2 und 3 Energie frei: %s', (role) => {
    expect(blueprintsOf(role).map(basePrice).sort()).toEqual([1, 2, 3]);
  });

  it('beginnt mit Gemeinschaftsprojekt 1 auf dem Gemeinschaftsplatz', () => {
    const [first] = gameCatalog.projects;
    expect(first).toBeDefined();
    const site = index.find('feld', first!.site);
    expect(site).toMatchObject({ type: 'found', entry: { kind: 'gemeinschaftsplatz' } });
    expect(index.find('gemeinschaftsprojekt', first!.key)).toMatchObject({ type: 'found', entry: { sequenceNumber: 1 } });
  });
});

// Nachweis für #187: Der vertikale Schnitt des Momo-Rigs bringt je ein Accessoire für Kopf und Hals.
describe('Momo-Accessoires', () => {
  it('gibt es je eines für Kopf und Hals: Strohhütchen und Muschelkette', () => {
    expect(gameCatalog.accessories.map(({ name, slot }) => [slot, name])).toEqual([
      ['kopf', 'Strohhütchen'],
      ['hals', 'Muschelkette'],
    ]);
  });

  it('passen auf alle acht Formen', () => {
    for (const accessory of gameCatalog.accessories) expect(Object.keys(accessory.fit)).toHaveLength(8);
  });
});

describe('Besucher mit Wunsch (#202)', () => {
  it('gibt es mindestens acht, je mit Tier, Wunsch und Belohnungspool', () => {
    expect(gameCatalog.visitorTemplates.length).toBeGreaterThanOrEqual(8);
    for (const visitor of gameCatalog.visitorTemplates) {
      expect(visitor.animal).not.toBe('');
      expect(visitor.wish).toBe('bauplan_bauen');
      expect(visitor.rewards.deko.length).toBeGreaterThan(0);
    }
  });

  it('bringen jeder Rolle eigene Besucher-Baupläne', () => {
    for (const role of ['bauen', 'natur'] as const) {
      const keys = gameCatalog.blueprints.filter((b) => b.origin === 'besucher' && b.role === role).map((b) => b.key);
      expect(keys.length).toBeGreaterThan(0);
      for (const visitor of gameCatalog.visitorTemplates) expect(visitor.rewards.blueprints.some((key) => keys.includes(key))).toBe(true);
    }
  });
});

// Nachweis für #204 und #205: die sieben festen Gebiete (Abschnitte 4 und 5 von #83). Lage, Namen und Motive sind
// Designwerte, nicht belegt; die Lage beschreibt `content/areas.ts`.
describe('Gebiete 1–7 (#204, #205)', () => {
  const placeField = fieldPlacement(gameCatalog);
  const sides = { a: 'person-a', b: 'person-b' } as const;
  const index = indexCatalog(gameCatalog);
  const formLevels = [
    { level: 4, form: 'huepfer', area: 'schilfwiese' },
    { level: 8, form: 'krabbler', area: 'kieselbucht' },
    { level: 13, form: 'aufrechter', area: 'waldrand' },
    { level: 19, form: 'springer', area: 'duenenstrand' },
    { level: 26, form: 'spirale', area: 'steingarten' },
    { level: 34, form: 'fluegling', area: 'windhoehe' },
    { level: 43, form: 'lagunendrache', area: 'lagunenriff' },
  ] as const;
  const roleOf = (key: string) => {
    const found = index.find('bauplan', key);
    return found.type === 'found' ? found.entry.role : null;
  };
  const owned = (fields: readonly { key: string }[], side: 'a' | 'b', kind: string) =>
    fields.filter(({ key }) => {
      const field = placeField(key)!;
      return field.kind === kind && 'side' in field && field.side === side;
    }).length;

  it('sind genau die sieben Gebiete der Formlevel', () => {
    expect(gameCatalog.areas.map(({ key, unlockLevel }) => [unlockLevel, key])).toEqual(formLevels.map(({ level, area }) => [level, area]));
  });

  it.each(formLevels)('schaltet mit der Form $form bei Level $level das Gebiet $area frei', ({ level, form, area }) => {
    expect(unlocksAt(gameCatalog, level)).toMatchObject({ form, area: { type: 'gebiet', key: area } });
  });

  it.each(formLevels)('Level $level: je Person 10 Felder Ecke und 30 Felder Rollenbereich, mit stabilen Feldschlüsseln', ({ level, area }) => {
    const unlock = areaUnlockAt(gameCatalog, { level, sides })!;
    for (const person of Object.values(sides)) {
      const kinds = unlock.fields.filter((field) => field.ownerPersonId === person).map((field) => placeField(field.key)!.kind);
      expect(kinds.filter((kind) => kind === 'ecke')).toHaveLength(10);
      expect(kinds.filter((kind) => kind === 'rollenbereich')).toHaveLength(30);
    }
    for (const field of unlock.fields) {
      const { x, y } = placeField(field.key)!;
      expect(field.key).toBe(`${area}:${x}:${y}`);
    }
  });

  it.each(formLevels)('Level $level: zwei Entdeckungs-Baupläne je Rolle mit Grafiken je Stufe 1–3 und Entdeckungs-Deko', ({ level }) => {
    const { discovery } = areaUnlockAt(gameCatalog, { level, sides })!;
    expect(discovery.blueprints.map(roleOf)).toEqual(['bauen', 'bauen', 'natur', 'natur']);
    for (const key of discovery.blueprints) {
      const found = index.find('bauplan', key);
      expect(found).toMatchObject({ type: 'found', entry: { origin: 'entdeckung', priceLevel: level } });
      expect(found.type === 'found' && new Set(found.entry.art).size).toBe(3);
    }
    expect(discovery.deko).toHaveLength(1);
    expect(index.find('deko', discovery.deko[0]!)).toMatchObject({ type: 'found', entry: { origin: 'entdeckung' } });
  });

  it('nutzt jeden Entdeckungs-Bauplan nur in einem Gebiet', () => {
    const keys = gameCatalog.areas.flatMap((area) => [...area.discoveryBlueprints.bauen, ...area.discoveryBlueprints.natur]);
    expect(new Set(keys).size).toBe(28);
  });

  // Spielregel (Abschnitt 3): zum Schlüpfen 20 Ecke und 40 Rollenbereich je Person, je Gebiet +10 und +30.
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('nach %i Gebieten stimmen die Felder je Person mit dem Feldkontingent überein', (areas) => {
    const fields = [
      ...gameCatalog.baseIsland.fields.map((field) => ({ key: `grundinsel:${field.x}:${field.y}` })),
      ...formLevels.slice(0, areas).flatMap(({ level }) => areaUnlockAt(gameCatalog, { level, sides })!.fields),
    ];
    for (const side of ['a', 'b'] as const) {
      expect({ ecke: owned(fields, side, 'ecke'), rollenbereich: owned(fields, side, 'rollenbereich') }).toEqual(fieldQuota(areas));
    }
  });

  it('legt die Gebiete ohne Lücke an die Insel: Jedes grenzt an Felder, die vor ihm da waren', () => {
    const occupied = new Set(gameCatalog.baseIsland.fields.map(({ x, y }) => `${x}:${y}`));
    for (const area of gameCatalog.areas) {
      const touches = area.fields.some(({ x, y }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => occupied.has(`${x + dx!}:${y + dy!}`)));
      expect(touches, area.key).toBe(true);
      for (const { x, y } of area.fields) occupied.add(`${x}:${y}`);
    }
  });

  it('setzt die Ecke jedes Gebiets an die Ecke derselben Seite', () => {
    const corner = new Map(gameCatalog.baseIsland.fields.flatMap((field) => (field.kind === 'ecke' ? [[`${field.x}:${field.y}`, field.side] as const] : [])));
    for (const area of gameCatalog.areas) {
      const ecke = area.fields.filter((field) => field.kind === 'ecke');
      const touches = ecke.some((field) => 'side' in field && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => corner.get(`${field.x + dx!}:${field.y + dy!}`) === field.side));
      expect(touches, area.key).toBe(true);
      for (const field of ecke) if ('side' in field) corner.set(`${field.x}:${field.y}`, field.side);
    }
  });
});

// Nachweis für #205: Landschaftsvorlagen der endlosen Gebiete ab Level 49 (Abschnitte 4 und 5 von #83).
describe('Landschaftsvorlagen (#205)', () => {
  const sides = { a: 'person-a', b: 'person-b' } as const;
  const fixedDiscoveries = new Set(gameCatalog.areas.flatMap((area) => [...area.discoveryBlueprints.bauen, ...area.discoveryBlueprints.natur]));
  const index = indexCatalog(gameCatalog);

  it('gibt es mindestens drei, je mit einem wiederverwendeten Entdeckungs-Bauplan je Rolle', () => {
    expect(gameCatalog.landscapeTemplates.length).toBeGreaterThanOrEqual(3);
    for (const template of gameCatalog.landscapeTemplates) {
      for (const role of ['bauen', 'natur'] as const) {
        const key = template.discoveryBlueprints[role];
        expect(fixedDiscoveries.has(key), key).toBe(true);
        expect(index.find('bauplan', key)).toMatchObject({ type: 'found', entry: { role, origin: 'entdeckung' } });
      }
    }
  });

  it('gibt jeder Vorlage eine eigene Aufteilung der Ecke', () => {
    const corners = gameCatalog.landscapeTemplates.map((template) => JSON.stringify(template.fields.filter((field) => field.kind === 'ecke')));
    expect(new Set(corners).size).toBe(gameCatalog.landscapeTemplates.length);
  });

  it.each([
    { level: 49, k: 1 },
    { level: 55, k: 2 },
    { level: 61, k: 3 },
  ])('Level $level bringt das endlose Gebiet $k aus Vorlage $k, ohne neue Form', ({ level, k }) => {
    const template = gameCatalog.landscapeTemplates[k - 1]!;
    const unlock = areaUnlockAt(gameCatalog, { level, sides })!;
    expect(unlocksAt(gameCatalog, level)).toMatchObject({ form: null, area: { type: 'endlos', template: template.key, k } });
    expect(unlock.discovery).toEqual({
      areaKey: `endlos_${k}_${template.key}`,
      blueprints: [template.discoveryBlueprints.bauen, template.discoveryBlueprints.natur],
      deko: [],
    });
    for (const person of Object.values(sides)) expect(unlock.fields.filter((field) => field.ownerPersonId === person)).toHaveLength(40);
  });

  it('legt das erste endlose Gebiet direkt hinter Gebiet 7', () => {
    const placeField = fieldPlacement(gameCatalog);
    const top = Math.min(...gameCatalog.areas.flatMap((area) => area.fields.map(({ y }) => y)));
    const { fields } = areaUnlockAt(gameCatalog, { level: 49, sides })!;
    expect(Math.max(...fields.map(({ key }) => placeField(key)!.y))).toBe(top - 1);
    const lagune = new Set(gameCatalog.areas.at(-1)!.fields.filter(({ y }) => y === top).map(({ x }) => x));
    expect(fields.some(({ key }) => lagune.has(placeField(key)!.x))).toBe(true);
  });
});

// Nachweis für #214 und #217: Level-Freischaltungen der Rollen Bauen und Natur für die Level 2–20 (Abschnitte 4 und 5
// von #83).
describe.each([
  { role: 'bauen', name: 'Bauen', ticket: '#214' },
  { role: 'natur', name: 'Natur', ticket: '#217' },
] as const)('Baupläne der Rolle $name, Level 2–20 ($ticket)', ({ role, name }) => {
  const levels = Array.from({ length: 19 }, (_, offset) => offset + 2);
  const index = indexCatalog(gameCatalog);
  const levelBlueprintsAt = (level: number) =>
    unlocksAt(gameCatalog, level).blueprints.flatMap(({ key, reason }) => {
      const found = index.find('bauplan', key);
      return reason === 'level' && found.type === 'found' && found.entry.role === role ? [found.entry] : [];
    });

  it.each(levels)(`schaltet auf Level %i genau einen Bauplan der Rolle ${name} frei`, (level) => {
    const unlocks = gameCatalog.levelUnlocks.filter((unlock) => unlock.level === level && unlock.role === role);
    expect(unlocks).toHaveLength(1);
    expect(levelBlueprintsAt(level)).toHaveLength(1);
    const [blueprint] = levelBlueprintsAt(level);
    expect(blueprint).toMatchObject({ key: unlocks[0]!.blueprint, role, origin: 'level', priceLevel: level });
    expect(new Set(blueprint!.art).size).toBe(3);
  });

  it('nutzt jeden Bauplan für genau ein Level', () => {
    const keys = levels.map((level) => levelBlueprintsAt(level)[0]?.key);
    expect(new Set(keys).size).toBe(levels.length);
  });

  // Grundpreis = min(round(3 + 0,6 × P), 24), kaufmännisch gerundet, mit P = Level; von Hand gerechnet.
  it('folgt mit seinen Preisen der Preisformel der Spielregeln', () => {
    const expected = [4, 5, 5, 6, 7, 7, 8, 8, 9, 10, 10, 11, 11, 12, 13, 13, 14, 14, 15];
    expect(levels.map((level) => basePrice(levelBlueprintsAt(level)[0]!))).toEqual(expected);
    for (const blueprint of levels.map((level) => levelBlueprintsAt(level)[0]!)) {
      expect([upgradePrice(blueprint, 2), upgradePrice(blueprint, 3)]).toEqual([2 * basePrice(blueprint), 3 * basePrice(blueprint)]);
    }
  });
});

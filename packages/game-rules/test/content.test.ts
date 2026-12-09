import { describe, expect, it } from 'vitest';

import { gameCatalog } from '../content/index.ts';
import { areaUnlockAt, fieldPlacement } from '../src/areas.ts';
import { indexCatalog } from '../src/catalog.ts';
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

describe('Gebiet 1 (#204)', () => {
  const placeField = fieldPlacement(gameCatalog);
  const sides = { a: 'person-a', b: 'person-b' } as const;
  const unlock = areaUnlockAt(gameCatalog, { level: 4, sides })!;
  const index = indexCatalog(gameCatalog);

  it('schaltet mit dem Hüpfer bei Level 4 die Schilfwiese frei', () => {
    expect(unlocksAt(gameCatalog, 4)).toMatchObject({ form: 'huepfer', area: { type: 'gebiet', key: 'schilfwiese' } });
  });

  it('bringt je Person 10 Felder Ecke und 30 Felder Rollenbereich, angrenzend an die Grundinsel', () => {
    const kinds = (person: string) =>
      unlock.fields.filter((field) => field.ownerPersonId === person).map((field) => placeField(field.key)!.kind);
    for (const person of Object.values(sides)) {
      expect(kinds(person).filter((kind) => kind === 'ecke')).toHaveLength(10);
      expect(kinds(person).filter((kind) => kind === 'rollenbereich')).toHaveLength(30);
    }
    expect(placeField('schilfwiese:0:-1')).toEqual({ x: 0, y: -1, kind: 'ecke', side: 'a' });
  });

  it('bringt zwei Entdeckungs-Baupläne je Rolle und Entdeckungs-Deko', () => {
    const roleOf = (key: string) => {
      const found = index.find('bauplan', key);
      return found.type === 'found' ? found.entry.role : null;
    };
    expect(unlock.discovery.blueprints.map(roleOf)).toEqual(['bauen', 'bauen', 'natur', 'natur']);
    expect(unlock.discovery.deko).toEqual(['steinfrosch']);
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

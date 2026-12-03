import { describe, expect, it } from 'vitest';

import { testCatalog } from '../fixtures/index.ts';
import {
  fulfillsMomoWish,
  momoWishDue,
  momoWishOccasionKey,
  momoWishSequenceOf,
  planIslandDay,
  planMomoWish,
  resolveMomoWishReward,
  zoneOf,
  type MomoWishInput,
  type ObjectZone,
} from '../src/events.ts';
import { indexCatalog } from '../src/catalog.ts';

// Nachweis für #206: Momos Wunsch nach Abschnitt 9 von #83. Wahrheitstabellen für den 14-Tage-Takt, die
// Abwechslung beider Personen und das Katalogende, mit dem Test-Katalog (drei Accessoires).

const catalog = testCatalog();
const accessories = ['t_hut', 't_kette', 't_schleife'];
// Philipp hat die Rollenwahl angenommen; er bekommt den ersten Wunsch.
const philipp = '0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01';
const anna = '0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b02';
const island = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const fresh = { personalToday: 0, openPersonal: 0 };

function input(overrides: Partial<MomoWishInput> = {}): MomoWishInput {
  return {
    islandId: island,
    date: '2026-10-28',
    cappedToday: 0,
    last: null,
    persons: [
      { personId: philipp, ...fresh },
      { personId: anna, ...fresh },
    ],
    ownedAccessories: new Set(),
    promisedAccessories: new Set(),
    ...overrides,
  };
}

describe('14-Tage-Takt', () => {
  it.each([
    [null, true], // vor dem ersten Wunsch (Nutzerentscheidung in #206: sofort ab dem ersten Inseltag)
    ['2026-10-28', false], // am selben Tag
    ['2026-10-15', false], // 13 Tage: knapp darunter
    ['2026-10-14', true], // 14 Tage: exakt an der Schwelle
    ['2026-10-13', true], // 15 Tage: darüber
    ['2026-03-30', true], // über die Zeitumstellung hinweg
  ])('letzter Wunsch am %s → am 2026-10-28 fällig: %s', (lastDate, due) => {
    expect(momoWishDue(lastDate, '2026-10-28')).toBe(due);
  });

  it('kommt nur, wenn er fällig ist', () => {
    expect(planMomoWish(catalog, input({ last: { sequence: 1, date: '2026-10-15' } }))).toBeNull();
    expect(planMomoWish(catalog, input({ last: { sequence: 1, date: '2026-10-14' } }))).not.toBeNull();
  });
});

describe('Abwechslung', () => {
  it.each([
    [null, 1, philipp], // erster Wunsch an die Person, die die Rollenwahl angenommen hat
    [1, 2, anna],
    [2, 3, philipp],
    [3, 4, anna],
  ])('nach Wunsch %s kommt Wunsch %i an %s', (lastSequence, sequence, recipient) => {
    const last = lastSequence === null ? null : { sequence: lastSequence, date: '2026-10-01' };
    expect(planMomoWish(catalog, input({ last }))).toMatchObject({
      sequence,
      occasionKey: `momowunsch:${sequence}`,
      responsiblePersonId: recipient,
      details: { wish: { type: 'objekt_in_ecke' }, reward: { type: 'accessoire' } },
    });
  });

  it.each([
    ['schon ein neues Ereignis heute', { personalToday: 1, openPersonal: 1 }],
    ['vier offene Ereignisse', { personalToday: 0, openPersonal: 4 }],
  ])('wartet bei %s auf ihre Person und geht nicht an die andere', (_, day) => {
    const blocked = input({ persons: [{ personId: philipp, ...day }, { personId: anna, ...fresh }] });
    expect(planMomoWish(catalog, blocked)).toBeNull();
  });

  it('zählt zum Tagesdeckel: bei vollem Deckel kommt er nicht', () => {
    expect(planMomoWish(catalog, input({ cappedToday: 1 }))).not.toBeNull();
    expect(planMomoWish(catalog, input({ cappedToday: 2 }))).toBeNull();
  });
});

describe('Katalogende', () => {
  it.each([
    [[], [], accessories],
    [['t_hut'], [], ['t_kette', 't_schleife']],
    [['t_hut', 't_kette'], [], ['t_schleife']], // das letzte Stück
    [['t_hut'], ['t_kette'], ['t_schleife']], // einem offenen Wunsch versprochen
  ])('Schrank %j, versprochen %j → Belohnung aus %j', (owned, promised, candidates) => {
    const wish = planMomoWish(catalog, input({ ownedAccessories: new Set(owned), promisedAccessories: new Set(promised) }));
    expect(candidates).toContain(wish?.details.reward.key);
  });

  it.each([
    [accessories, []], // alle Stücke im Schrank
    [['t_hut', 't_kette'], ['t_schleife']], // das letzte ist schon einem offenen Wunsch versprochen
  ])('setzt aus, wenn kein Stück mehr frei ist: Schrank %j, versprochen %j', (owned, promised) => {
    expect(planMomoWish(catalog, input({ ownedAccessories: new Set(owned), promisedAccessories: new Set(promised) }))).toBeNull();
  });

  it('kommt wieder, wenn ein Katalog-Update ein neues Stück bringt', () => {
    const updated = { ...catalog, accessories: [...catalog.accessories, { ...catalog.accessories[0]!, key: 't_neu', name: 'Neu', art: 't_neu' }] };
    const owned = new Set(accessories);
    expect(planMomoWish(catalog, input({ ownedAccessories: owned }))).toBeNull();
    expect(planMomoWish(updated, input({ ownedAccessories: owned }))?.details.reward.key).toBe('t_neu');
  });

  it('wählt das Stück deterministisch aus Insel und Laufnummer', () => {
    const a = planMomoWish(catalog, input());
    expect(planMomoWish(catalog, input())).toEqual(a);
    const rewards = new Set(
      Array.from({ length: 12 }, (_, n) => planMomoWish(catalog, input({ last: { sequence: n + 1, date: '2026-01-01' } }))?.details.reward.key),
    );
    expect(rewards.size).toBeGreaterThan(1);
  });
});

describe('Anlassschlüssel', () => {
  it('baut und zerlegt `momowunsch:‹laufnummer›`', () => {
    expect(momoWishOccasionKey(3)).toBe('momowunsch:3');
    expect(momoWishSequenceOf('momowunsch:3')).toBe(3);
    expect(momoWishSequenceOf('momowunsch:0')).toBeNull();
    expect(momoWishSequenceOf('momowunsch:x')).toBeNull();
    expect(momoWishSequenceOf('tag:2026-10-28:1')).toBeNull();
  });
});

describe('Inseltag mit Momos Wunsch und Besuchern', () => {
  const day = {
    islandId: island,
    date: '2026-10-28',
    cappedToday: 0,
    visitorSlotsUsed: new Set<number>(),
    unlockedBlueprints: new Set(['t_weg', 't_bank', 't_laterne', 't_blumen', 't_busch', 't_baum']),
    openTemplates: new Set<string>(),
    promisedBlueprints: new Set<string>(),
    persons: [
      { personId: philipp, role: 'bauen' as const, builtBlueprints: new Set<string>(), ...fresh },
      { personId: anna, role: 'natur' as const, builtBlueprints: new Set<string>(), ...fresh },
    ],
  };
  const wishFacts = { last: null, acceptorPersonId: philipp, ownedAccessories: new Set<string>(), promisedAccessories: new Set<string>() };

  it('Momos Wunsch kommt vor den Besuchern; sie füllen den Deckel nur für die andere Person auf', () => {
    const planned = planIslandDay(catalog, { ...day, momoWish: wishFacts });
    expect(planned.momoWish).toMatchObject({ responsiblePersonId: philipp, occasionKey: 'momowunsch:1' });
    expect(planned.visitors.map((visitor) => visitor.responsiblePersonId)).toEqual([anna]);
  });

  it('ohne fälligen Wunsch bleibt es bei zwei Besuchern', () => {
    const planned = planIslandDay(catalog, { ...day, momoWish: { ...wishFacts, last: { sequence: 1, date: '2026-10-20' } } });
    expect(planned.momoWish).toBeNull();
    expect(planned.visitors).toHaveLength(2);
  });

  it('die zweite Person bekommt den zweiten Wunsch, auch wenn sie die Rollenwahl nur vorgeschlagen hat', () => {
    const planned = planIslandDay(catalog, { ...day, momoWish: { ...wishFacts, last: { sequence: 1, date: '2026-10-14' } } });
    expect(planned.momoWish).toMatchObject({ responsiblePersonId: anna, sequence: 2 });
    expect(planned.visitors.map((visitor) => visitor.responsiblePersonId)).toEqual([philipp]);
  });

  it('ohne Person, die die Rollenwahl angenommen hat, plant der Tag keinen Wunsch, nur Besucher', () => {
    const planned = planIslandDay(catalog, { ...day, momoWish: { ...wishFacts, acceptorPersonId: null } });
    expect(planned.momoWish).toBeNull();
    expect(planned.visitors).toHaveLength(2);
  });
});

describe('Ort eines Objekts', () => {
  const index = indexCatalog(catalog);
  it.each([
    [null, 'lager'],
    ['grundinsel:0:0', 'ecke'],
    ['grundinsel:99:99', null], // unbekanntes Feld
  ])('Feld %s → %s', (fieldKey, zone) => {
    expect(zoneOf(index, fieldKey)).toBe(zone);
  });
});

describe('Bedingung: ein Objekt neu in die eigene Ecke', () => {
  it.each<[ObjectZone, ObjectZone, boolean]>([
    ['neu', 'ecke', true], // gebaut
    ['lager', 'ecke', true], // aus dem Lager
    ['rollenbereich', 'ecke', true], // aus dem Rollenbereich umgestellt
    ['ecke', 'ecke', false], // Umstellen innerhalb der Ecke zählt nicht
    ['neu', 'rollenbereich', false],
    ['ecke', 'rollenbereich', false],
    ['ecke', 'lager', false],
    ['lager', 'rollenbereich', false],
  ])('%s → %s erfüllt: %s', (from, to, fulfills) => {
    expect(fulfillsMomoWish(from, to)).toBe(fulfills);
  });
});

describe('Belohnung beim Abholen', () => {
  const eventId = '5d6e7f80-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
  it.each([
    [[], 't_hut', ['t_hut']], // das versprochene Stück
    [['t_kette'], 't_hut', ['t_hut']],
    [['t_hut'], 't_hut', ['t_kette', 't_schleife']], // schon im Schrank: ein anderes freies
    [['t_hut', 't_kette'], 't_hut', ['t_schleife']],
  ])('Schrank %j, versprochen %s → eines aus %j', (owned, planned, candidates) => {
    expect(candidates).toContain(resolveMomoWishReward(catalog, { eventId, planned, ownedAccessories: new Set(owned) }));
  });

  it('nichts, wenn der Insel schon alle Stücke gehören', () => {
    expect(resolveMomoWishReward(catalog, { eventId, planned: 't_hut', ownedAccessories: new Set(accessories) })).toBeNull();
  });
});

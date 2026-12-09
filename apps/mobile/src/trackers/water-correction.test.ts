/** @jest-environment node */
import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { WaterAddedOutcome, WaterDeletedOutcome, WaterEntryUpsert, WaterUpdatedOutcome } from '@abnehm/contracts/trackers';

import { InvalidTrackerInputError, type Trackers } from '.';
import { berlin, createTrackerWorld, noon, philipp, type TrackerWorld } from './testing/tracker-world';

// Nachweis für #172: `updateWater` und `deleteWater` samt Undo und das Nachtragen an einem früheren Tag
// (Spezifikation 3, Abschnitte 4 und 5) gegen eine echte SQLite-Datei mit denselben Migrationen wie die
// App. Jeder Befehl ist genau eine lokale Transaktion aus Fachänderung, Outbox-Operation und
// `reevaluateDailyGoals` für den alten und den neuen Tag, wie die Korrekturen von Sport (#174) und
// Gewicht (#176).

const worlds: TrackerWorld[] = [];
afterEach(() => {
  for (const world of worlds.splice(0)) world.close();
});

async function world(at: Instant = noon) {
  const clock = createTestClock({ instant: at, timeZone: berlin });
  const created = await createTrackerWorld(clock);
  worlds.push(created);
  return { ...created, clock };
}

/** Bucht Wasser jetzt und liefert die ID; die Meldung des Buchens verfällt. */
function booked({ trackers, waters }: TrackerWorld, ml = 250, localDate?: LocalDate): EntityId {
  const before = new Set(waters().map((row) => row.id));
  trackers.expire(trackers.addWater(localDate === undefined ? { ml } : { ml, localDate }).undoToken);
  return EntityId.parse(waters().find((row) => !before.has(row.id))!.id);
}

/** 07:30 in Berlin am Mittwoch, 14.10.2026; die Testuhr steht auf 12:00. */
const morning = Instant.parse('2026-10-14T05:30:00.000Z');
/** 21:00 in Berlin am Dienstag, 13.10.2026. */
const yesterdayEvening = Instant.parse('2026-10-13T19:00:00.000Z');

const unknownId = EntityId.parse('7d1c2f8e-0b3a-4c5d-9e6f-1a2b3c4d5e6f');

describe('addWater an einem früheren Tag', () => {
  it('bucht zur Uhrzeit von jetzt an diesem Tag und meldet genau ihn', async () => {
    const created = await world();
    created.reports.length = 0;

    const outcome = created.trackers.addWater({ ml: 500, localDate: LocalDate.parse('2026-10-12') });

    // Die Meldung nennt den Tag, gemessen am Tag beim Buchen (#362).
    expect(WaterAddedOutcome.parse(outcome)).toEqual({
      messageKey: 'wasser.nachgetragen',
      values: { ml: 500, localDate: '2026-10-12', today: '2026-10-14' },
      undoToken: expect.any(String),
    });
    expect(created.waters()).toEqual([
      expect.objectContaining({ amountMl: 500, loggedAt: '2026-10-12T10:00:00.000Z', localDate: '2026-10-12', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120 }),
    ]);
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-12'], cause: 'eingabe' }]);
  });

  it('bucht am heutigen Tag jetzt und meldet ohne Tag', async () => {
    const created = await world();

    const outcome = created.trackers.addWater({ ml: 250, localDate: LocalDate.parse('2026-10-14') });

    expect(created.waters()).toEqual([expect.objectContaining({ loggedAt: noon, localDate: '2026-10-14' })]);
    expect(WaterAddedOutcome.parse(outcome)).toEqual({ messageKey: 'wasser.hinzugefuegt', values: { ml: 250 }, undoToken: expect.any(String) });
  });

  it('nimmt über den Sommerzeitwechsel die Ortszeit und den Offset des gebuchten Zeitpunkts', async () => {
    // Montag, 26.10.2026, 12:00 in Berlin (Winterzeit, UTC+1); am Samstag galt noch Sommerzeit.
    const created = await world(Instant.parse('2026-10-26T11:00:00.000Z'));

    created.trackers.addWater({ ml: 250, localDate: LocalDate.parse('2026-10-24') });

    expect(created.waters()).toEqual([expect.objectContaining({ loggedAt: '2026-10-24T10:00:00.000Z', localDate: '2026-10-24', utcOffsetMinutes: 120 })]);
  });

  it('lehnt einen Tag in der Zukunft ab, ohne etwas zu schreiben oder zu melden', async () => {
    const created = await world();
    created.reports.length = 0;

    expect(() => created.trackers.addWater({ ml: 250, localDate: LocalDate.parse('2026-10-15') })).toThrow(InvalidTrackerInputError);

    expect(created.waters()).toEqual([]);
    expect(created.operations()).toEqual([]);
    expect(created.reports).toEqual([]);
  });

  it('Rückgängig löscht den nachgetragenen Eintrag und meldet seinen Tag', async () => {
    const created = await world();
    const { undoToken } = created.trackers.addWater({ ml: 500, localDate: LocalDate.parse('2026-10-12') });
    created.reports.length = 0;

    expect(created.trackers.undo(undoToken)).toEqual({ type: 'undone' });

    expect(created.waters()).toEqual([expect.objectContaining({ deletedAt: expect.any(String) })]);
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-12'], cause: 'rueckgaengig' }]);
  });
});

describe('updateWater', () => {
  it('ändert Menge, Uhrzeit und Tag samt Outbox-Operation und meldet den alten und den neuen Tag', async () => {
    const created = await world();
    const id = booked(created);
    created.reports.length = 0;

    const outcome = created.trackers.updateWater(id, { ml: 500, loggedAt: yesterdayEvening });

    expect(WaterUpdatedOutcome.parse(outcome)).toEqual({ messageKey: 'wasser.geaendert', values: { ml: 500 }, undoToken: expect.any(String) });
    expect(created.waters()).toEqual([
      expect.objectContaining({ id, amountMl: 500, loggedAt: yesterdayEvening, localDate: '2026-10-13', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120, deletedAt: null }),
    ]);
    expect(created.operations().at(-1)).toEqual(
      expect.objectContaining({
        type: 'upsert_entity',
        entityType: 'water_entry',
        entityId: id,
        payload: WaterEntryUpsert.parse({
          amountMl: 500, origin: 'manuell', loggedAt: yesterdayEvening, localDate: '2026-10-13', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120,
        }),
      }),
    );
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-14', '2026-10-13'], cause: 'eingabe' }]);
  });

  it('meldet bei gleichem Tag genau diesen Tag', async () => {
    const created = await world();
    const id = booked(created);
    created.reports.length = 0;

    created.trackers.updateWater(id, { ml: 300, loggedAt: morning });

    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-14'], cause: 'eingabe' }]);
  });

  it('verschiebt über Mitternacht: 00:10 wird 23:50 des Vortags', async () => {
    // 00:10 am Mittwoch in Berlin.
    const created = await world(Instant.parse('2026-10-13T22:10:00.000Z'));
    const id = booked(created);
    created.clock.set(noon);
    created.reports.length = 0;

    created.trackers.updateWater(id, { ml: 250, loggedAt: Instant.parse('2026-10-13T21:50:00.000Z') });

    expect(created.waters()[0]).toMatchObject({ localDate: '2026-10-13', loggedAt: '2026-10-13T21:50:00.000Z' });
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-14', '2026-10-13'], cause: 'eingabe' }]);
  });

  it('verschiebt über den Sommerzeitwechsel; Zone und Offset bleiben die der Anlage', async () => {
    // Angelegt am Samstag, 24.10.2026, 20:00 in Berlin (Sommerzeit, UTC+2).
    const created = await world(Instant.parse('2026-10-24T18:00:00.000Z'));
    const id = booked(created);
    created.clock.set(Instant.parse('2026-10-26T11:00:00.000Z'));

    // 23:30 am Sonntag, 25.10., nach der Umstellung (Winterzeit, UTC+1).
    created.trackers.updateWater(id, { ml: 250, loggedAt: Instant.parse('2026-10-25T22:30:00.000Z') });
    expect(created.waters()[0]).toMatchObject({ localDate: '2026-10-25', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120 });

    // 00:30 am Sonntag, 25.10., noch vor der Umstellung.
    created.trackers.updateWater(id, { ml: 250, loggedAt: Instant.parse('2026-10-24T22:30:00.000Z') });
    expect(created.waters()[0]).toMatchObject({ localDate: '2026-10-25', utcOffsetMinutes: 120 });

    // 23:30 am Samstag, 24.10.
    created.trackers.updateWater(id, { ml: 250, loggedAt: Instant.parse('2026-10-24T21:30:00.000Z') });
    expect(created.waters()[0]).toMatchObject({ localDate: '2026-10-24', utcOffsetMinutes: 120 });
  });

  it('behält Zone und Offset der Anlage nach einer Reise; der Tag folgt dem Zeitpunkt in dieser Zone', async () => {
    const created = await world();
    const id = booked(created);
    created.clock.setTimeZone(TimeZone.parse('America/New_York'));

    // 00:30 in Berlin am Dienstag, in New York noch Montagabend.
    created.trackers.updateWater(id, { ml: 250, loggedAt: Instant.parse('2026-10-12T22:30:00.000Z') });

    expect(created.waters()[0]).toMatchObject({ localDate: '2026-10-13', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120 });
  });

  it.each([
    ['0 ml', { ml: 0, loggedAt: morning }],
    ['3001 ml', { ml: 3001, loggedAt: morning }],
    ['250,5 ml', { ml: 250.5, loggedAt: morning }],
    ['einen Zeitpunkt in der Zukunft', { ml: 250, loggedAt: Instant.parse('2026-10-14T10:00:01.000Z') }],
  ] satisfies [string, Parameters<Trackers['updateWater']>[1]][])('lehnt %s ab, ohne etwas zu schreiben oder zu melden', async (_, input) => {
    const created = await world();
    const id = booked(created);
    const before = { rows: created.waters(), operations: created.operations(), reports: created.reports.length };

    expect(() => created.trackers.updateWater(id, input)).toThrow(InvalidTrackerInputError);

    expect(created.waters()).toEqual(before.rows);
    expect(created.operations()).toEqual(before.operations);
    expect(created.reports).toHaveLength(before.reports);
  });

  it('nimmt die Grenzen 1 und 3000 ml an', async () => {
    const created = await world();
    const id = booked(created);

    created.trackers.updateWater(id, { ml: 1, loggedAt: morning });
    expect(created.waters()[0]).toMatchObject({ amountMl: 1 });
    created.trackers.updateWater(id, { ml: 3000, loggedAt: noon });
    expect(created.waters()[0]).toMatchObject({ amountMl: 3000 });
  });

  it('lehnt gelöschte und unbekannte Einträge ab', async () => {
    const created = await world();
    const deletedId = booked(created);
    created.trackers.expire(created.trackers.deleteWater(deletedId).undoToken);
    const before = created.waters();

    for (const id of [deletedId, unknownId]) expect(() => created.trackers.updateWater(id, { ml: 500, loggedAt: morning })).toThrow(InvalidTrackerInputError);
    expect(created.waters()).toEqual(before);
  });

  it('ist eine Transaktion: Scheitert die Auswertung, bleiben die alten Werte', async () => {
    const created = await world();
    const id = booked(created);
    const operations = created.operations();
    created.failReevaluation(true);

    expect(() => created.trackers.updateWater(id, { ml: 500, loggedAt: yesterdayEvening })).toThrow('Auswertung gescheitert');

    expect(created.waters()[0]).toMatchObject({ amountMl: 250, loggedAt: noon, localDate: '2026-10-14' });
    expect(created.operations()).toEqual(operations);
  });
});

describe('Undo von updateWater', () => {
  it('schreibt die vorherigen Werte zurück und meldet beide Tage erneut', async () => {
    const created = await world();
    const id = booked(created);
    const { undoToken } = created.trackers.updateWater(id, { ml: 500, loggedAt: yesterdayEvening });
    created.reports.length = 0;

    expect(created.trackers.undo(undoToken)).toEqual({ type: 'undone' });
    expect(created.trackers.undo(undoToken)).toEqual({ type: 'noop' });

    expect(created.waters()).toEqual([expect.objectContaining({ id, amountMl: 250, loggedAt: noon, localDate: '2026-10-14', deletedAt: null })]);
    expect(created.operations().at(-1)).toEqual(
      expect.objectContaining({ type: 'upsert_entity', entityId: id, payload: expect.objectContaining({ amountMl: 250, loggedAt: noon }) }),
    );
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-13', '2026-10-14'], cause: 'rueckgaengig' }]);
  });

  it('lässt einen inzwischen gelöschten Eintrag gelöscht', async () => {
    const created = await world();
    const id = booked(created);
    const { undoToken } = created.trackers.updateWater(id, { ml: 500, loggedAt: morning });
    created.trackers.expire(created.trackers.deleteWater(id).undoToken);

    created.trackers.undo(undoToken);

    expect(created.waters()).toEqual([expect.objectContaining({ id, amountMl: 500, deletedAt: expect.any(String) })]);
  });
});

describe('deleteWater', () => {
  it('löscht den Eintrag als Tombstone samt Outbox-Operation und meldet seinen Tag', async () => {
    const created = await world();
    const id = booked(created, 750, LocalDate.parse('2026-10-13'));
    created.reports.length = 0;
    created.clock.advanceBy(2_000);

    const outcome = created.trackers.deleteWater(id);

    expect(WaterDeletedOutcome.parse(outcome)).toEqual({ messageKey: 'wasser.geloescht', values: { ml: 750 }, undoToken: expect.any(String) });
    expect(created.waters()).toEqual([expect.objectContaining({ id, deletedAt: '2026-10-14T10:00:02.000Z' })]);
    expect(created.operations().at(-1)).toEqual(expect.objectContaining({ type: 'delete_entity', entityType: 'water_entry', entityId: id }));
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-13'], cause: 'eingabe' }]);
  });

  it('lehnt schon gelöschte und unbekannte Einträge ab', async () => {
    const created = await world();
    const deletedId = booked(created);
    created.trackers.expire(created.trackers.deleteWater(deletedId).undoToken);
    const before = created.waters();

    for (const id of [deletedId, unknownId]) expect(() => created.trackers.deleteWater(id)).toThrow(InvalidTrackerInputError);
    expect(created.waters()).toEqual(before);
  });
});

describe('Undo von deleteWater', () => {
  it('legt einen neuen Eintrag mit neuer ID und denselben fachlichen Werten an', async () => {
    const created = await world();
    const id = booked(created, 750, LocalDate.parse('2026-10-13'));
    const { undoToken } = created.trackers.deleteWater(id);
    // Nach einer Reise: Der neue Eintrag behält Tag, Zone und Offset des gelöschten.
    created.clock.setTimeZone(TimeZone.parse('America/New_York'));
    created.reports.length = 0;

    expect(created.trackers.undo(undoToken)).toEqual({ type: 'undone' });
    expect(created.trackers.undo(undoToken)).toEqual({ type: 'noop' });

    const restored = created.waters().find((row) => row.id !== id);
    expect(created.waters().find((row) => row.id === id)).toMatchObject({ deletedAt: expect.any(String) });
    expect(restored).toMatchObject({
      amountMl: 750,
      origin: 'manuell',
      loggedAt: '2026-10-13T10:00:00.000Z',
      localDate: '2026-10-13',
      timeZone: 'Europe/Berlin',
      utcOffsetMinutes: 120,
      deletedAt: null,
    });
    expect(created.operations().at(-1)).toEqual(
      expect.objectContaining({ type: 'upsert_entity', entityType: 'water_entry', entityId: restored!.id, knownServerVersion: null }),
    );
    expect(created.reports).toEqual([{ personId: philipp, localDates: ['2026-10-13'], cause: 'rueckgaengig' }]);
  });

  it('ist eine Transaktion: Scheitert die Auswertung, entsteht kein neuer Eintrag', async () => {
    const created = await world();
    const id = booked(created);
    const { undoToken } = created.trackers.deleteWater(id);
    created.failReevaluation(true);

    expect(() => created.trackers.undo(undoToken)).toThrow('Auswertung gescheitert');

    expect(created.waters()).toHaveLength(1);
  });
});

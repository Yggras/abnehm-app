/** @jest-environment node */

import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone, type BausteinKey, type Weekday } from '@abnehm/contracts/base';
import type { PlanReader } from '@abnehm/contracts/ports';

import { fakePlanReader, type FakeGoalVersion, type FakeWeeklyPlanVersion } from '../area-ports/testing/fakes';
import { berlin, createTrackerWorld, noon, philipp, type TrackerWorld } from './testing/tracker-world';
import type { WaterDay, WaterDayState } from './water-day';

// Nachweis für #172: das beobachtbare Lesemodell des Wasser-Detailbildschirms (Spezifikation 3, Abschnitte
// 3 und 5) über einer echten SQLite-Datei: gezählte ml eines lokalen Tags nach der Zählregel, Einträge des
// Tags, Wasserziel aus dem `PlanReader`-Fake aus #104 und der Tageswechsel höchstens bis heute. Heute ist
// Mittwoch, der 14.10.2026, 12:00 in Berlin.

const goal: FakeGoalVersion = {
  id: EntityId.parse('5a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c21'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-09-01'),
  calorieBudgetMilliKcal: 1_800_000,
  lowerBoundMilliKcal: 1_500_000,
  maintenanceReason: null,
  pace: 'entspannt',
  goalWeightG: 75_000,
  waterTargetMl: 1500,
  weeklySportTargetMinutes: 150,
};
/** Ab heute 2000 ml. */
const raised: FakeGoalVersion = { ...goal, id: EntityId.parse('5a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c22'), validFrom: LocalDate.parse('2026-10-14'), waterTargetMl: 2000 };
const weekdays: Weekday[] = ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag'];
const weeklyPlan: FakeWeeklyPlanVersion = {
  id: EntityId.parse('5a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c23'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-09-01'),
  days: Object.fromEntries(weekdays.map((weekday) => [weekday, ['wasserziel', 'sporteinheit'] as BausteinKey[]])) as FakeWeeklyPlanVersion['days'],
};

const worlds: TrackerWorld[] = [];
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  for (const world of worlds.splice(0)) world.close();
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

type Setup = Readonly<{ at?: Instant; planReader?: PlanReader; person?: boolean }>;

async function setup({ at = noon, planReader = fakePlanReader({ goals: [goal, raised], weeklyPlans: [weeklyPlan] }), person = true }: Setup = {}) {
  const clock: TestClock = createTestClock({ instant: at, timeZone: berlin });
  const world = await createTrackerWorld(clock, { person });
  worlds.push(world);
  const refreshes = new Set<() => void>();
  const refresh = (update: () => void) => {
    refreshes.add(update);
    return () => refreshes.delete(update);
  };
  /** Beobachtet einen Tag (`null`: heute) und liefert seine Zustände. */
  const watch = async (localDate: LocalDate | null = null) => {
    const states: WaterDayState[] = [];
    stops.push(world.trackers.waterDay(planReader, refresh, localDate).subscribe((state) => states.push(state)));
    await settled();
    const latest = (): WaterDay => {
      const state = states.at(-1);
      if (state?.type !== 'ready') throw new Error(`kein Tag: ${state?.type}`);
      return state.day;
    };
    return Object.assign(latest, { states });
  };
  /** Bucht Wasser jetzt und schiebt es auf `loggedAt`; liefert die ID. */
  const book = async (ml: number, loggedAt?: Instant) => {
    const before = new Set(world.waters().map((row) => row.id));
    world.trackers.expire(world.trackers.addWater({ ml }).undoToken);
    const id = EntityId.parse(world.waters().find((row) => !before.has(row.id))!.id);
    if (loggedAt !== undefined) world.trackers.expire(world.trackers.updateWater(id, { ml, loggedAt }).undoToken);
    await settled();
    return id;
  };
  const tick = async () => {
    for (const update of refreshes) update();
    await settled();
  };
  return { ...world, clock, watch, book, tick };
}

const day = (localDate: string) => LocalDate.parse(localDate);

it('zeigt heute ohne Einträge mit dem Wasserziel von heute', async () => {
  const { watch } = await setup();
  const today = await watch();

  expect(today()).toEqual({ localDate: '2026-10-14', today: '2026-10-14', isToday: true, countedMl: 0, targetMl: 2000, entries: [] });
});

it('zählt die nicht gelöschten Einträge des Tags und listet sie, den neuesten zuerst', async () => {
  const { watch, book, trackers } = await setup();
  const today = await watch();
  const first = await book(250, Instant.parse('2026-10-14T05:30:00.000Z'));
  const second = await book(500, Instant.parse('2026-10-14T08:00:00.000Z'));
  const gone = await book(750);
  trackers.expire(trackers.deleteWater(gone).undoToken);
  await book(1000, Instant.parse('2026-10-13T19:00:00.000Z'));
  await Promise.resolve();

  expect(today().countedMl).toBe(750);
  expect(today().entries).toEqual([
    { id: second, ml: 500, loggedAt: '2026-10-14T08:00:00.000Z', localDate: '2026-10-14', timeZone: 'Europe/Berlin' },
    { id: first, ml: 250, loggedAt: '2026-10-14T05:30:00.000Z', localDate: '2026-10-14', timeZone: 'Europe/Berlin' },
  ]);
});

it('zeigt einen früheren Tag mit dem Wasserziel, das an ihm galt, samt verschobener Einträge', async () => {
  const { watch, book } = await setup();
  const moved = await book(1000, Instant.parse('2026-10-13T19:00:00.000Z'));
  const yesterday = await watch(day('2026-10-13'));

  expect(yesterday()).toEqual({
    localDate: '2026-10-13',
    today: '2026-10-14',
    isToday: false,
    countedMl: 1000,
    targetMl: 1500,
    entries: [{ id: moved, ml: 1000, loggedAt: '2026-10-13T19:00:00.000Z', localDate: '2026-10-13', timeZone: 'Europe/Berlin' }],
  });
});

it('maßgeblich ist der gespeicherte lokale Tag, auch nach einer Reise', async () => {
  const { watch, book, clock } = await setup();
  // 00:30 in Berlin am Mittwoch, in New York noch Dienstagabend.
  await book(250, Instant.parse('2026-10-13T22:30:00.000Z'));
  clock.setTimeZone(TimeZone.parse('America/New_York'));
  // In New York ist es 06:00 am Mittwoch.
  const today = await watch();

  expect(today()).toMatchObject({ localDate: '2026-10-14', countedMl: 250 });
});

it('ein Tag nach heute zeigt heute', async () => {
  const { watch } = await setup();
  const later = await watch(day('2026-10-20'));

  expect(later()).toMatchObject({ localDate: '2026-10-14', isToday: true });
});

it('folgt ohne gewählten Tag dem Tageswechsel', async () => {
  const { watch, clock, tick } = await setup({ at: Instant.parse('2026-10-14T21:59:00.000Z') });
  const today = await watch();
  expect(today().localDate).toBe('2026-10-14');

  clock.advanceBy(120_000);
  await tick();

  expect(today()).toMatchObject({ localDate: '2026-10-15', today: '2026-10-15', isToday: true, countedMl: 0 });
});

it('ohne gültige Zielversion fehlt das Wasserziel', async () => {
  const { watch } = await setup({ planReader: fakePlanReader({ goals: [], weeklyPlans: [] }) });
  const today = await watch();

  expect(today()).toMatchObject({ targetMl: null, countedMl: 0 });
});

it('lädt ohne eigene Person und meldet einen scheiternden PlanReader als Fehler', async () => {
  const withoutPerson = await setup({ person: false });
  expect((await withoutPerson.watch()).states.at(-1)).toEqual({ type: 'loading' });

  const failing = await setup({ planReader: { effectivePlan: () => Promise.reject(new Error('kaputt')) } as unknown as PlanReader });
  expect((await failing.watch()).states.at(-1)).toEqual({ type: 'error' });
});

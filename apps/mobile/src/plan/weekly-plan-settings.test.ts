/** @jest-environment node */
import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import { Weekday, type BausteinKey } from '@abnehm/contracts/base';

import type { WeeklyPlanInput, WeeklyPlanSettingsState } from '.';
import { berlin, createPlanTodayWorld, draft, wednesdayNoon, type PlanTodayWorld } from './testing/today-world';

// Nachweis für #149: Lesemodell der Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitte 3, 4 und 10)
// am Plan-Modul über einer echten SQLite-Datei mit den Migrationen der App. Die Testuhr steht in Berlin am
// Mittwoch, 14.10.2026, 12:00; der Erstplan ist der Referenzfall mit Sport Di/Do/Sa, Wiegen montags und dem
// vorgeschlagenen Sportwochenziel von 150 Minuten.

let world: PlanTodayWorld;
let clock: TestClock;
let states: WeeklyPlanSettingsState[];
const refreshes = new Set<() => void>();

afterEach(() => world.close());

async function open({ person = true, plan = true }: { person?: boolean; plan?: boolean } = {}) {
  clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  world = await createPlanTodayWorld(clock, { person });
  if (plan) await world.saveInitialPlan();
  states = [];
  world.plan
    .weeklyPlanSettings((update) => {
      refreshes.add(update);
      return () => refreshes.delete(update);
    })
    .subscribe((state) => states.push(state));
}

function latest() {
  const state = states.at(-1);
  if (state?.type !== 'ready') throw new Error(`Lesemodell nicht bereit: ${state?.type}`);
  return state.settings;
}

const standard: WeeklyPlanInput = {
  montag: ['ernaehrung_erfasst', 'wasserziel', 'gewogen'],
  dienstag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'],
  mittwoch: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
  donnerstag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'],
  freitag: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
  samstag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'],
  sonntag: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
};

/** Der Standardplan mit Sporteinheit genau an den genannten Tagen, sonst Im Kalorienbudget. */
function withSportOn(days: readonly Weekday[]): WeeklyPlanInput {
  const third = (weekday: Weekday): BausteinKey => (days.includes(weekday) ? 'sporteinheit' : 'im_kalorienbudget');
  return Object.fromEntries(
    Weekday.options.map((weekday): [Weekday, WeeklyPlanInput[Weekday]] => [weekday, ['ernaehrung_erfasst', 'wasserziel', third(weekday)]]),
  ) as WeeklyPlanInput;
}

describe('Zustände', () => {
  test('ohne eigene Person lädt es, ohne Plan ist es leer', async () => {
    await open({ person: false, plan: false });
    expect(states.at(-1)).toEqual({ type: 'loading' });
    world.close();

    await open({ plan: false });
    expect(states.at(-1)).toEqual({ type: 'ohne_plan' });
  });

  test('mit Plan: der heute gültige Wochenplan, der Ausgangsentwurf ab morgen und keine bevorstehende Fassung', async () => {
    await open();

    expect(latest()).toMatchObject({ today: '2026-10-14', current: standard, draft: standard, upcoming: null, weeklySportTargetMinutes: 150 });
  });
});

describe('Live-Schwelle der Sporteinheit', () => {
  test.each([
    [0, null],
    [1, 150],
    [2, 75],
    [3, 50],
    [4, 38],
    [5, 30],
    [6, 25],
  ])('bei %i Sporttagen: %p Minuten (Sportwochenziel 150 ÷ Sporttage, aufgerundet)', async (count, minutes) => {
    await open();
    const sportDays = Weekday.options.slice(0, count);

    expect(latest().check(withSportOn(sportDays))).toEqual({ errors: [], sportDayCount: count, minimumSessionMinutes: minutes, valid: true });
  });

  test('rechnet mit dem Sportwochenziel, das ab morgen gilt', async () => {
    await open();
    world.plan.changeGoals({ ...draft, weeklySportTargetMinutes: 200 });

    expect(latest().weeklySportTargetMinutes).toBe(200);
    expect(latest().check(standard).minimumSessionMinutes).toBe(67);
  });

  test('ein Tag mit doppeltem Baustein ist ungültig und nennt den Wochentag', async () => {
    await open();

    expect(latest().check({ ...standard, freitag: ['gewogen', 'wasserziel', 'gewogen'] })).toEqual({
      errors: [{ weekday: 'freitag', error: 'bausteine_not_distinct' }],
      sportDayCount: 3,
      minimumSessionMinutes: 50,
      valid: false,
    });
  });
});

describe('Speichern ab morgen', () => {
  const twoWeighDays: WeeklyPlanInput = { ...standard, freitag: ['gewogen', 'wasserziel', 'ernaehrung_erfasst'] };

  test('nach „Wochenplan ändern“ zeigt es die Fassung „ab morgen“ mit den geänderten Wochentagen; heute gilt der bisherige Plan', async () => {
    await open();
    world.plan.changeWeeklyPlan(twoWeighDays);

    expect(latest()).toMatchObject({ current: standard, draft: twoWeighDays, upcoming: { validFrom: '2026-10-15', changedWeekdays: ['freitag'] } });
  });

  test('ein erneutes Ändern am selben Tag ersetzt die bevorstehende Fassung; zurück zum heutigen Plan gibt es keine mehr', async () => {
    await open();
    world.plan.changeWeeklyPlan(twoWeighDays);
    world.plan.changeWeeklyPlan({ ...twoWeighDays, sonntag: ['sporteinheit', 'gewogen', 'wasserziel'] });

    expect(latest().upcoming).toMatchObject({ changedWeekdays: ['freitag', 'sonntag'] });

    world.plan.changeWeeklyPlan(standard);
    expect(latest()).toMatchObject({ draft: standard, upcoming: null });
  });

  test('am Folgetag gilt die Änderung, ohne bevorstehende Fassung', async () => {
    await open();
    world.plan.changeWeeklyPlan(twoWeighDays);

    clock.advanceBy(24 * 60 * 60 * 1_000);
    for (const refresh of refreshes) refresh();

    expect(latest()).toMatchObject({ today: '2026-10-15', current: twoWeighDays, draft: twoWeighDays, upcoming: null });
  });
});

/** @jest-environment node */
import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import { Instant, LocalDate } from '@abnehm/contracts/base';
import { budgetSuggestionId, goalVersionId } from '@abnehm/contracts/plan';
import type { LatestWeight } from '@abnehm/contracts/ports';

import { fakeWeightTrendReader } from '../area-ports/testing/fakes';
import { dirtyDay, energyBooking, person } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { TodayState } from '../shell/today-registry';
import { pendingOperations } from '../sync/outbox';
import type { GoalDraft, GoalWeightReachedCheck } from '.';
import { writeBudgetSuggestion } from './budget-suggestion-repository';
import { readGoalVersionOn } from './plan-repository';
import { berlin, createPlanTodayWorld, draft, philipp, wednesday, wednesdayNoon } from './testing/today-world';

// Nachweis für #152: „Zielgewicht erreicht“ (Spezifikation 1, Abschnitt 8) am Plan-Modul. Plan-Modul und
// Persistenzdienst laufen echt über einer SQLite-Datei mit den Migrationen der App und der Testuhr; den
// Gewichtstrend liefert der Fixture-Adapter des `WeightTrendReader` aus #104.
//
// Philipp speichert den Erstplan am Mittwoch, 14.10.2026, mit dem Referenzfall der Recherche: 80 kg,
// Zielgewicht 76 kg, „entspannt“, also mit Defizit.

const goalWeightG = 76_000;
const thursday = LocalDate.parse('2026-10-15');
const thursdayNoon = Instant.parse('2026-10-15T10:00:00.000Z');

/**
 * Antwort von `WeightTrendReader.latest`: ein Trend erst ab drei Tagesgewichten. Ohne `trendG` gibt es
 * zwei Tagesgewichte und noch keinen Trend.
 */
function latest(trendG: number | null, lastDayWeightG = trendG ?? 75_000): LatestWeight {
  return {
    lastDayWeight: { localDate: wednesday, dayWeightG: lastDayWeightG },
    dayWeightCount: trendG === null ? 2 : 3,
    trend: trendG === null ? { type: 'noch_nicht_verfuegbar' } : { type: 'verfuegbar', trendG },
  };
}

const reader = (value: LatestWeight) => fakeWeightTrendReader({ latest: { [philipp]: value } });
const reached = reader(latest(goalWeightG));

/** Der Entwurf für „Ziele ändern“ aus dem Erstplan. */
const goals: GoalDraft = {
  calculationSex: draft.calculationSex,
  birthDate: draft.birthDate,
  heightCm: draft.heightCm,
  weightG: draft.weightG,
  activityLevel: draft.activityLevel,
  pregnantOrBreastfeeding: false,
  knownEatingDisorder: false,
  goalWeightG,
  pace: 'entspannt',
  manualBudgetKcal: null,
  waterTargetMl: draft.waterTargetMl,
  weeklySportTargetMinutes: draft.weeklySportTargetMinutes,
};

const goalReachedNotice = { type: 'goal_weight_reached', action: { actionId: 'plan.open_goal_reached', target: { type: 'plan.goal_reached' } } } as const;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function setup({ plan = {}, withPerson = true }: { plan?: Partial<GoalDraft>; withPerson?: boolean } = {}) {
  const clock: TestClock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  const world = await createPlanTodayWorld(clock, { person: withPerson });
  cleanups.push(() => world.close());
  if (withPerson) await world.saveInitialPlan(plan);
  const budget: TodayState<'nutrition.budget'>[] = [];
  cleanups.push(world.registry.subscribe('nutrition.budget', (state) => budget.push(state)));
  const operations = () => world.database.read((tx) => pendingOperations(tx, 200));
  return {
    ...world,
    clock,
    marking: () => world.database.read((tx) => sqliteOf(tx).select({ g: person.goalWeightReachedG, at: person.goalWeightReachedAt }).from(person).get()),
    operations,
    personUpserts: () => operations().filter((operation) => operation.type === 'upsert_entity' && operation.entityType === 'person'),
    notice() {
      world.refresh();
      const state = budget.at(-1);
      return state?.type === 'ready' ? state.data.notice : `kein ready: ${state?.type}`;
    },
    /** Stellt die Uhr auf Donnerstag, 15.10., 12:00. */
    nextDay() {
      clock.set(thursdayNoon);
      world.refresh();
    },
  };
}

const notYet = (reason: Extract<GoalWeightReachedCheck, { type: 'nicht_erreicht' }>['reason']): GoalWeightReachedCheck => ({ type: 'nicht_erreicht', reason });

describe('Zielgewicht erreicht: Erkennen', () => {
  it('erkennt unter drei Tagesgewichten nie, auch wenn das letzte Tagesgewicht unter dem Ziel liegt', async () => {
    const world = await setup();

    await expect(world.plan.checkGoalWeightReached(reader(latest(null, 74_000)))).resolves.toEqual(notYet('kein_trend'));

    expect(world.marking()).toEqual({ g: null, at: null });
    expect(world.notice()).toBeUndefined();
  });

  it.each([
    ['knapp über dem Ziel', 76_001, notYet('ueber_ziel')],
    ['genau auf dem Ziel', 76_000, { type: 'markiert', goalWeightG }],
    ['unter dem Ziel', 75_400, { type: 'markiert', goalWeightG }],
  ] as const)('Trend %s: %j', async (_case, trendG, expected) => {
    const world = await setup();
    await expect(world.plan.checkGoalWeightReached(reader(latest(trendG)))).resolves.toEqual(expected);
  });

  it('ein einzelnes niedriges Tagesgewicht genügt nicht, solange der Trend darüber liegt', async () => {
    const world = await setup();

    await expect(world.plan.checkGoalWeightReached(reader(latest(76_300, 75_000)))).resolves.toEqual(notYet('ueber_ziel'));

    expect(world.marking()).toEqual({ g: null, at: null });
  });

  it('erkennt nie im Haltemodus', async () => {
    const world = await setup({ plan: { pace: null } });
    expect(world.database.read((tx) => readGoalVersionOn(tx, philipp, wednesday))?.values.maintenanceReason).toBe('gewaehlt');

    await expect(world.plan.checkGoalWeightReached(reader(latest(70_000)))).resolves.toEqual(notYet('haltemodus'));

    expect(world.marking()).toEqual({ g: null, at: null });
  });

  it('tut ohne eigene Person nichts', async () => {
    const world = await setup({ withPerson: false });
    await expect(world.plan.checkGoalWeightReached(reached)).resolves.toEqual(notYet('ohne_person'));
  });
});

describe('Zielgewicht erreicht: Markierung', () => {
  it('setzt beim ersten Erkennen Zielgewicht und Zeitpunkt über den Person-Upsert', async () => {
    const world = await setup();
    const before = world.personUpserts().length;

    await world.plan.checkGoalWeightReached(reached);

    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });
    const upserts = world.personUpserts().slice(before);
    expect(upserts).toEqual([
      expect.objectContaining({ entityType: 'person', entityId: philipp, payload: expect.objectContaining({ goalWeightReachedG: goalWeightG, goalWeightReachedAt: wednesdayNoon }) }),
    ]);
  });

  it('markiert nur einmal: Eine weitere Prüfung lässt Zeitpunkt und Outbox unverändert', async () => {
    const world = await setup();
    await world.plan.checkGoalWeightReached(reached);
    const upserts = world.personUpserts().length;
    world.clock.set(Instant.parse('2026-10-14T15:00:00.000Z'));

    await expect(world.plan.checkGoalWeightReached(reader(latest(75_000)))).resolves.toEqual(notYet('bereits_markiert'));

    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });
    expect(world.personUpserts()).toHaveLength(upserts);
  });

  it('gleichzeitige Auslöser (App-Start und Gewichtsänderung) markieren genau einmal', async () => {
    const world = await setup();
    const before = world.personUpserts().length;

    const checks = await Promise.all([world.plan.checkGoalWeightReached(reached), world.plan.checkGoalWeightReached(reached)]);

    expect(checks.map((check) => check.type).sort()).toEqual(['markiert', 'nicht_erreicht']);
    expect(world.personUpserts()).toHaveLength(before + 1);
  });

  it('eine spätere Zielversion mit unverändertem Zielgewicht (Wasseränderung) löst keine zweite Feier aus', async () => {
    const world = await setup();
    await world.plan.checkGoalWeightReached(reached);
    expect(world.plan.changeGoals({ ...goals, waterTargetMl: 2_000 })).toMatchObject({ type: 'gespeichert', validFrom: thursday });
    const upserts = world.personUpserts().length;

    world.nextDay();
    await expect(world.plan.checkGoalWeightReached(reached)).resolves.toEqual(notYet('bereits_markiert'));

    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });
    expect(world.personUpserts()).toHaveLength(upserts);
    // Die Feier vom Mittwoch wartet weiter auf eine Wahl; eine Wasseränderung ist keine.
    expect(world.notice()).toEqual(goalReachedNotice);
  });

  it('bringt keine Energie, kein Insel-Ereignis, keinen Check-in und keine Benachrichtigung: nur den Person-Upsert', async () => {
    const world = await setup();
    const before = world.operations().length;
    const bookings = () => world.database.read((tx) => sqliteOf(tx).select().from(energyBooking).all());
    const bookingsBefore = bookings();
    const markers = () => world.database.read((tx) => sqliteOf(tx).select().from(dirtyDay).all());
    const markersBefore = markers();

    await world.plan.checkGoalWeightReached(reached);

    // Genau eine Operation: der Upsert der eigenen Person, keine Energiebuchung, kein Spielbefehl.
    expect(world.operations().slice(before).map((operation) => ('entityType' in operation ? operation.entityType : operation.type))).toEqual(['person']);
    expect(bookings()).toEqual(bookingsBefore);
    // Kein Tag geht an `onDaysChanged`: Daraus plant Spezifikation 5 Tages-Check-ins und `NotificationIntent`s.
    expect(markers()).toEqual(markersBefore);
  });
});

describe('Zielgewicht erreicht: Hinweis auf „Heute“', () => {
  it('trägt nach dem Markieren den Hinweis goal_weight_reached mit der Aktion zur Feier', async () => {
    const world = await setup();
    expect(world.notice()).toBeUndefined();

    await world.plan.checkGoalWeightReached(reached);

    expect(world.notice()).toEqual(goalReachedNotice);
  });

  it('geht einem offenen Budgetvorschlag vor', async () => {
    const world = await setup();
    world.database.transaction((tx) =>
      writeBudgetSuggestion(tx, budgetSuggestionId(philipp, LocalDate.parse('2026-10-13')), philipp, {
        periodFrom: LocalDate.parse('2026-09-23'),
        periodTo: LocalDate.parse('2026-10-13'),
        previousBudgetMilliKcal: 1_620_000,
        suggestedBudgetMilliKcal: 1_514_000,
        direction: 'senken',
        status: 'offen',
      }, wednesdayNoon),
    );
    expect(world.notice()).toMatchObject({ type: 'budget_suggestion' });

    await world.plan.checkGoalWeightReached(reached);

    expect(world.notice()).toEqual(goalReachedNotice);
  });

  it('zeigt die Feier im Lesemodell nur, solange sie auf eine Wahl wartet', async () => {
    const world = await setup();
    expect(world.plan.goalReached()).toEqual({ type: 'nicht_offen' });

    await world.plan.checkGoalWeightReached(reached);

    expect(world.plan.goalReached()).toEqual({ type: 'offen', goalWeightG });
  });

  it('übernimmt eine Markierung von einem anderen Gerät, wenn sie zum aktuellen Zielgewicht passt', async () => {
    const world = await setup();
    world.database.transaction((tx) =>
      sqliteOf(tx).update(person).set({ goalWeightReachedG: 75_000, goalWeightReachedAt: wednesdayNoon }).run(),
    );
    expect(world.notice()).toBeUndefined();

    world.database.transaction((tx) => sqliteOf(tx).update(person).set({ goalWeightReachedG: goalWeightG }).run());
    expect(world.notice()).toEqual(goalReachedNotice);
  });
});

describe('Zielgewicht erreicht: Wahl', () => {
  it('„Gewicht halten“ legt ab morgen eine Zielversion mit Haltemodus (gewaehlt) an; der Hinweis verschwindet', async () => {
    const world = await setup();
    await world.plan.checkGoalWeightReached(reached);
    const before = world.operations().length;

    expect(world.plan.holdWeight()).toEqual({ type: 'gespeichert', validFrom: thursday, goalVersionId: goalVersionId(philipp, thursday) });

    const tomorrow = world.database.read((tx) => readGoalVersionOn(tx, philipp, thursday))!.values;
    expect(tomorrow).toMatchObject({ validFrom: thursday, maintenanceReason: 'gewaehlt', pace: null, deficitMilliKcal: null, goalWeightG, waterTargetMl: 1_500 });
    expect(tomorrow.calorieBudgetMilliKcal).toBe(tomorrow.totalEnergyExpenditureMilliKcal);
    expect(world.operations().slice(before)).toEqual([expect.objectContaining({ type: 'createGoalVersion', payload: expect.objectContaining({ maintenanceReason: 'gewaehlt' }) })]);
    // Heute gilt noch die Fassung mit Defizit; die Wahl ist trotzdem getroffen.
    expect(world.notice()).toBeUndefined();
    expect(world.plan.goalReached()).toEqual({ type: 'nicht_offen' });
    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });

    expect(world.plan.holdWeight()).toEqual({ type: 'nicht_offen' });
    world.nextDay();
    await expect(world.plan.checkGoalWeightReached(reader(latest(70_000)))).resolves.toEqual(notYet('haltemodus'));
    expect(world.notice()).toBeUndefined();
  });

  it('„Gewicht halten“ ohne offene Feier legt nichts an', async () => {
    const world = await setup();
    const before = world.operations().length;

    expect(world.plan.holdWeight()).toEqual({ type: 'nicht_offen' });

    expect(world.operations()).toHaveLength(before);
  });

  it('„Neues Zielgewicht“: Mit einem anderen Zielgewicht ab morgen verschwindet der Hinweis; das neue Ziel wird wieder gefeiert', async () => {
    const world = await setup();
    await world.plan.checkGoalWeightReached(reached);

    expect(world.plan.changeGoals({ ...goals, goalWeightG: 74_000, pace: 'zuegiger' })).toMatchObject({ type: 'gespeichert', validFrom: thursday });

    expect(world.notice()).toBeUndefined();
    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });

    world.nextDay();
    await expect(world.plan.checkGoalWeightReached(reached)).resolves.toEqual(notYet('ueber_ziel'));
    await expect(world.plan.checkGoalWeightReached(reader(latest(74_000)))).resolves.toEqual({ type: 'markiert', goalWeightG: 74_000 });
    expect(world.marking()).toEqual({ g: 74_000, at: thursdayNoon });
    expect(world.notice()).toEqual(goalReachedNotice);
  });

  it('wer am selben Tag schon für morgen gewählt hat, bekommt keine Feier; die Markierung hält das Erreichen trotzdem fest', async () => {
    const world = await setup();
    world.plan.changeGoals({ ...goals, goalWeightG: 74_000 });

    await expect(world.plan.checkGoalWeightReached(reached)).resolves.toEqual({ type: 'markiert', goalWeightG });

    expect(world.marking()).toEqual({ g: goalWeightG, at: wednesdayNoon });
    expect(world.notice()).toBeUndefined();
    expect(world.plan.goalReached()).toEqual({ type: 'nicht_offen' });
  });

  it('eine Rückkehr zum gefeierten Zielgewicht nach einer Wahl bringt keine zweite Feier', async () => {
    const world = await setup();
    await world.plan.checkGoalWeightReached(reached);
    world.plan.changeGoals({ ...goals, goalWeightG: 74_000 });
    world.nextDay();

    world.plan.changeGoals({ ...goals, goalWeightG });
    world.clock.set(Instant.parse('2026-10-16T10:00:00.000Z'));

    await expect(world.plan.checkGoalWeightReached(reached)).resolves.toEqual(notYet('bereits_markiert'));
    expect(world.notice()).toBeUndefined();
  });
});

describe('Zielgewicht erreicht: Auslöser', () => {
  it('prüft nach einer über onDaysChanged gemeldeten Gewichtsänderung, wie der Composition Root es verdrahtet', async () => {
    let current = latest(76_400);
    const trendReader = { latest: async () => current };
    const clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
    // Wie in `session/device-session.ts`: Jede Zustellung von `onDaysChanged` stößt die Prüfung an.
    const world = await createPlanTodayWorld(clock, { daysChanged: [(plan) => async () => void (await plan.checkGoalWeightReached(trendReader))] });
    cleanups.push(() => world.close());
    await world.saveInitialPlan();
    await world.dispatcher.deliver();
    const marking = () => world.database.read((tx) => sqliteOf(tx).select({ g: person.goalWeightReachedG }).from(person).get());
    expect(marking()).toEqual({ g: null });

    // Ein neues Gewicht senkt den Trend aufs Ziel; der Bereich meldet den Tag an `reevaluateDailyGoals`.
    current = latest(goalWeightG);
    world.enter(wednesday, { weightEntryCount: 2 });
    await world.dispatcher.deliver();

    expect(marking()).toEqual({ g: goalWeightG });
  });
});

/** @jest-environment node */
import { createTestClock } from '@abnehm/clock/testing';
import { LocalDate } from '@abnehm/contracts/base';
import type { LatestWeight, WeightRecorder } from '@abnehm/contracts/ports';

import { fakeWeightTrendReader } from '../area-ports/testing/fakes';
import { sqliteOf } from '../local-db/sqlite';
import { goalVersion, outbox, person } from '../local-db/schema';
import type { GoalSettings, GoalSettingsState, RecalculationInput, RecalculationStart } from '.';
import { berlin, createPlanTodayWorld, philipp, wednesdayNoon, type PlanTodayWorld } from './testing/today-world';

// Nachweis für #148 am Modul-Interface: der Bereich „Körperdaten & Neuberechnung“ der Einstellungsseite
// „Ziele“ (Spezifikation 1, Abschnitt 10) mit dem echten Plan-Modul über einer SQLite-Datei mit den
// Migrationen der App und den Fixture-Adaptern aus #104 für `WeightTrendReader` und `WeightRecorder`.
// Die Testuhr steht in Berlin am Mittwoch, 14.10.2026, 12:00. Ausgangsfall ist der Referenzfall: Frau,
// 35 Jahre, 168 cm, 80 kg, wenig aktiv, entspannt, Zielgewicht 76 kg (Budget 1.620 kcal).

let world: PlanTodayWorld;

afterEach(() => world.close());

const tuesday = LocalDate.parse('2026-10-13');

/** Letztes Tagesgewicht am Dienstag; ab drei Tagesgewichten mit Trend. */
const weighed = (dayWeightG: number, trendG = dayWeightG): Record<string, LatestWeight> => ({
  [philipp]: { lastDayWeight: { localDate: tuesday, dayWeightG }, dayWeightCount: 3, trend: { type: 'verfuegbar', trendG } },
});

async function setup({
  latest = weighed(80_000),
  plan = {},
  weightRecorder,
}: {
  latest?: Record<string, LatestWeight>;
  plan?: Parameters<PlanTodayWorld['saveInitialPlan']>[0];
  weightRecorder?: (recorder: WeightRecorder) => WeightRecorder;
} = {}) {
  const clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  world = await createPlanTodayWorld(clock, { weightRecorder });
  await world.saveInitialPlan(plan);
  const states: GoalSettingsState[] = [];
  world.plan.goalSettings(fakeWeightTrendReader({ latest }), () => () => {}).subscribe((state) => states.push(state));
  const settled = async (): Promise<GoalSettings> => {
    await new Promise((resolve) => setImmediate(resolve));
    const last = states.at(-1);
    if (last?.type !== 'ready') throw new Error(`Einstellungen nicht bereit: ${last?.type}`);
    return last.settings;
  };
  const start = async (): Promise<RecalculationStart> => {
    const recalculation = (await settled()).recalculation;
    if (recalculation === null) throw new Error('Keine Neuberechnung möglich');
    return recalculation;
  };
  return { settled, start };
}

/** Die Ausgangswerte der Neuberechnung samt Änderung; ohne Gewicht im Verlauf 80 kg. */
const inputOf = (start: RecalculationStart, changes: Partial<RecalculationInput> = {}): RecalculationInput => ({
  ...start.body,
  weightG: start.body.weightG ?? 80_000,
  ...changes,
});

const goalVersions = () =>
  world.database.read((tx) => sqliteOf(tx).select().from(goalVersion).all()).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
const ownPerson = () => world.database.read((tx) => sqliteOf(tx).select().from(person).get()!);
const commands = (type: string) => world.database.read((tx) => sqliteOf(tx).select().from(outbox).all()).filter((operation) => operation.type === type);

describe('Ausgangslage', () => {
  it('Körperdaten der Fassung ab morgen, Geburtsdatum und Sicherheitsangaben der Person, Gewicht aus dem letzten Tagesgewicht', async () => {
    const { start } = await setup({ latest: weighed(78_040, 78_300) });

    expect(await start()).toMatchObject({
      body: {
        calculationSex: 'weiblich',
        birthDate: '1991-03-02',
        heightCm: 168,
        // Ein Tagesgewicht kann ein Mittelwert sein; die Eingabe rechnet in 0,1 kg.
        weightG: 78_000,
        activityLevel: 'wenig_aktiv',
        pregnantOrBreastfeeding: false,
        knownEatingDisorder: false,
      },
      lastWeighedOn: '2026-10-13',
      previous: { values: { calorieBudgetMilliKcal: 1_620_000, weightG: 80_000 } },
    });
  });

  it('ohne Gewicht im Verlauf fehlt das Gewicht', async () => {
    const { start } = await setup({ latest: {} });

    expect(await start()).toMatchObject({ body: { weightG: null }, lastWeighedOn: null });
  });

  it('ohne Plan gibt es keine Neuberechnung', async () => {
    const clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
    world = await createPlanTodayWorld(clock);
    const states: GoalSettingsState[] = [];
    world.plan.goalSettings(fakeWeightTrendReader(), () => () => {}).subscribe((state) => states.push(state));
    await new Promise((resolve) => setImmediate(resolve));

    expect(states.at(-1)).toMatchObject({ type: 'ready', settings: { recalculation: null } });
  });
});

describe('Vergleich', () => {
  it('rechnet mit dem letzten Tagesgewicht neu, ohne dass ein Gewichtseintrag nötig ist', async () => {
    const { start } = await setup({ latest: weighed(78_000) });
    const recalculation = await start();

    const comparison = recalculation.compare(inputOf(recalculation));

    // 10 × 78 + 6,25 × 168 − 5 × 35 − 161 = 1.494 kcal; × 1,4 = 2.091,6; − 500 = 1.591,6 → 1.590 kcal.
    expect(comparison).toMatchObject({
      recordsWeight: false,
      changed: true,
      draft: { weightG: 78_000, pace: 'entspannt', goalWeightG: 76_000 },
      check: {
        valid: true,
        result: { basalMetabolicRate: { kcal: 1_494 }, totalEnergyExpenditure: { kcal: 2_092 }, calorieBudget: { kcal: 1_590 }, lowerBound: { kcal: 1_494 } },
      },
    });
  });

  it('ohne Änderung und mit unverändertem Gewicht gibt es nichts zu übernehmen', async () => {
    const { start } = await setup();
    const recalculation = await start();

    expect(recalculation.compare(inputOf(recalculation))).toMatchObject({ recordsWeight: false, changed: false });
  });

  it('ein fehlendes oder geändertes Gewicht wird als Eintrag angelegt', async () => {
    const missing = await (await setup({ latest: {} })).start();
    expect(missing.compare(inputOf(missing, { weightG: 80_000 }))).toMatchObject({ recordsWeight: true, changed: true });
    world.close();

    const known = await (await setup()).start();
    expect(known.compare(inputOf(known, { weightG: 79_500 }))).toMatchObject({ recordsWeight: true, changed: true });
  });

  it('ein eigenes Budget außerhalb der neuen Grenzen weicht dem berechneten', async () => {
    // Eigenes Budget 2.100 kcal; mit „aktiv“ wäre es weiter erlaubt, mit 70 kg läge es über dem Gesamtumsatz.
    const { start } = await setup({ plan: { manualBudgetKcal: 2_100 } });
    const recalculation = await start();

    expect(recalculation.compare(inputOf(recalculation, { activityLevel: 'aktiv' }))).toMatchObject({
      ownBudgetDropped: false,
      draft: { manualBudgetKcal: 2_100 },
    });
    const lighter = recalculation.compare(inputOf(recalculation, { weightG: 70_000, goalWeightG: 66_500 }));
    expect(lighter).toMatchObject({ ownBudgetDropped: true, draft: { manualBudgetKcal: null }, check: { valid: true, result: { budgetSource: 'berechnet' } } });
  });

  it('ein Zielgewicht, das nach der Neuberechnung nicht mehr passt, fragt nach einem neuen', async () => {
    const { start } = await setup();
    const recalculation = await start();

    expect(recalculation.compare(inputOf(recalculation))).toMatchObject({ goalWeightAsked: false });
    // Unter dem Zielgewicht: Der Zielrechner setzt den Haltemodus (Spezifikation 1, Abschnitt 3), die Übernahme bleibt möglich.
    const lighter = recalculation.compare(inputOf(recalculation, { weightG: 75_000 }));
    expect(lighter).toMatchObject({
      goalWeightAsked: true,
      holdsAtGoalWeight: true,
      check: { goalWeightNotBelowCurrent: false, valid: true, result: { maintenanceReason: 'gewaehlt', pace: null } },
    });
    expect(recalculation.compare(inputOf(recalculation, { weightG: 75_000, goalWeightG: 72_000 }))).toMatchObject({
      holdsAtGoalWeight: false,
      check: { valid: true, result: { maintenanceReason: null, pace: 'entspannt' } },
    });
    // Größer: Die Grenze bei BMI 18,5 steigt über das Zielgewicht von 76 kg (18,5 × 2,1² ≈ 81,6 kg).
    const taller = recalculation.compare(inputOf(recalculation, { heightCm: 210, weightG: 100_000 }));
    expect(taller).toMatchObject({ goalWeightAsked: true, check: { goalWeightProblem: 'below_limit', valid: false } });
    expect(recalculation.compare(inputOf(recalculation, { heightCm: 210, weightG: 100_000, goalWeightG: 95_000 }))).toMatchObject({
      goalWeightAsked: true,
      check: { valid: true },
    });
  });
});

describe('Sicherheitsangaben und Haltemodus', () => {
  it('„ja“ erzwingt ab morgen den Haltemodus: Tempo und eigenes Budget entfallen', async () => {
    const { start } = await setup({ plan: { manualBudgetKcal: 1_700 } });
    const recalculation = await start();

    const comparison = recalculation.compare(inputOf(recalculation, { pregnantOrBreastfeeding: true }));

    expect(comparison).toMatchObject({
      paceOffered: false,
      ownBudgetDropped: false,
      draft: { pace: null, manualBudgetKcal: null, pregnantOrBreastfeeding: true },
      check: { forced: true, valid: true, result: { maintenanceReason: 'sicherheits_check', calorieBudget: { kcal: 2_120 }, safetyTriggers: ['schwanger_oder_stillend'] } },
    });
  });

  it('mit „nein“ endet der erzwungene Haltemodus nur mit einem ausdrücklich gewählten Tempo', async () => {
    const { start } = await setup({ plan: { pregnantOrBreastfeeding: true } });
    const recalculation = await start();
    expect(recalculation.previous.values.maintenanceReason).toBe('sicherheits_check');

    const withoutPace = recalculation.compare(inputOf(recalculation, { pregnantOrBreastfeeding: false }));
    expect(withoutPace).toMatchObject({
      paceOffered: true,
      goalWeightAsked: true,
      draft: { pace: null },
      check: { valid: true, result: { maintenanceReason: 'gewaehlt', calorieBudget: { kcal: 2_120 } } },
    });

    const withPace = recalculation.compare(inputOf(recalculation, { pregnantOrBreastfeeding: false, pace: 'entspannt' }));
    expect(withPace).toMatchObject({ draft: { pace: 'entspannt' }, check: { valid: true, result: { maintenanceReason: null, calorieBudget: { kcal: 1_620 } } } });
  });

  it('ein ausdrücklich gewähltes Tempo verlangt ein Zielgewicht unter dem Gewicht', async () => {
    const { start } = await setup({ plan: { pregnantOrBreastfeeding: true, goalWeightG: 80_000 } });
    const recalculation = await start();

    expect(recalculation.compare(inputOf(recalculation, { pregnantOrBreastfeeding: false }))).toMatchObject({
      holdsAtGoalWeight: true,
      check: { valid: true, result: { maintenanceReason: 'gewaehlt' } },
    });
    expect(recalculation.compare(inputOf(recalculation, { pregnantOrBreastfeeding: false, pace: 'entspannt' }))).toMatchObject({
      holdsAtGoalWeight: false,
      check: { goalWeightNotBelowCurrent: true, valid: false },
    });
  });

  it('ohne Ende des erzwungenen Haltemodus wirkt ein Tempo nicht', async () => {
    const { start } = await setup({ plan: { pace: null } });
    const recalculation = await start();

    expect(recalculation.compare(inputOf(recalculation, { pace: 'zuegiger' }))).toMatchObject({ paceOffered: false, draft: { pace: null } });
  });
});

describe('Ab morgen übernehmen', () => {
  it('legt die Zielversion ab morgen an und schreibt die geänderten Personenfelder; heute bleibt alles', async () => {
    const { start } = await setup({ latest: weighed(78_000) });
    const recalculation = await start();
    const { draft } = recalculation.compare(inputOf(recalculation, { activityLevel: 'maessig_aktiv', heightCm: 170 }));

    const result = await world.plan.recalculateGoals({ draft, weightEntryId: null });

    expect(result).toMatchObject({ type: 'gespeichert', validFrom: '2026-10-15' });
    expect(goalVersions()).toEqual([
      expect.objectContaining({ validFrom: '2026-10-14', weightG: 80_000, heightCm: 168, activityLevel: 'wenig_aktiv' }),
      expect.objectContaining({ validFrom: '2026-10-15', weightG: 78_000, heightCm: 170, activityLevel: 'maessig_aktiv', pace: 'entspannt', goalWeightG: 76_000 }),
    ]);
    expect(ownPerson()).toMatchObject({ heightCm: 170, activityLevel: 'maessig_aktiv' });
    expect(commands('createGoalVersion')).toHaveLength(2);
    expect(world.weightEntries()).toEqual([expect.objectContaining({ weightG: 80_000 })]);
  });

  it('ein fehlendes Gewicht entsteht als manueller Eintrag mit Messzeitpunkt „jetzt“; ein Wiederholen erzeugt keine Dublette', async () => {
    const { start } = await setup({ latest: {} });
    const recalculation = await start();
    const { draft, recordsWeight } = recalculation.compare(inputOf(recalculation, { weightG: 79_000 }));
    expect(recordsWeight).toBe(true);

    await world.plan.recalculateGoals({ draft, weightEntryId: recalculation.weightEntryId });
    await world.plan.recalculateGoals({ draft, weightEntryId: recalculation.weightEntryId });

    const recorded = world.weightEntries().filter((entry) => entry.entryId === recalculation.weightEntryId);
    expect(recorded).toEqual([{ entryId: recalculation.weightEntryId, personId: philipp, weightG: 79_000, measuredAt: wednesdayNoon }]);
    expect(goalVersions().at(-1)).toMatchObject({ validFrom: '2026-10-15', weightG: 79_000 });
  });

  it('jede Ablesung erzeugt eine neue `entryId`', async () => {
    const { start } = await setup();
    const first = await start();
    await world.plan.recalculateGoals({ draft: first.compare(inputOf(first, { heightCm: 170 })).draft, weightEntryId: null });

    expect((await start()).weightEntryId).not.toBe(first.weightEntryId);
  });

  it('„ja“ bei einer Sicherheitsangabe gilt ab morgen; heute bleibt das Defizit', async () => {
    const { start } = await setup();
    const recalculation = await start();
    const { draft } = recalculation.compare(inputOf(recalculation, { knownEatingDisorder: true }));

    await world.plan.recalculateGoals({ draft, weightEntryId: null });

    expect(goalVersions()).toEqual([
      expect.objectContaining({ validFrom: '2026-10-14', maintenanceReason: null, pace: 'entspannt' }),
      expect.objectContaining({ validFrom: '2026-10-15', maintenanceReason: 'sicherheits_check', pace: null, calorieBudgetMilliKcal: 2_120_000 }),
    ]);
    expect(ownPerson()).toMatchObject({ knownEatingDisorder: true });
  });

  it('ohne Änderung der Personenfelder entsteht kein Person-Upsert', async () => {
    const { start } = await setup({ latest: weighed(78_000) });
    const recalculation = await start();
    const upserts = commands('upsert_entity').length;
    expect(upserts).toBeGreaterThan(0);

    await world.plan.recalculateGoals({ draft: recalculation.compare(inputOf(recalculation)).draft, weightEntryId: null });

    expect(commands('upsert_entity')).toHaveLength(upserts);
    expect(goalVersions().at(-1)).toMatchObject({ validFrom: '2026-10-15', weightG: 78_000 });
  });

  it('ein ungültiger Entwurf schreibt nichts, auch kein Gewicht', async () => {
    const { start } = await setup({ latest: {} });
    const recalculation = await start();
    const { draft } = recalculation.compare(inputOf(recalculation, { birthDate: LocalDate.parse('2010-01-01') }));

    expect(await world.plan.recalculateGoals({ draft, weightEntryId: recalculation.weightEntryId })).toMatchObject({ type: 'ungueltig', errors: ['underage'] });
    expect(world.weightEntries()).toHaveLength(1);
    expect(goalVersions()).toHaveLength(1);
  });

  it('lehnt der `WeightRecorder` das Gewicht ab, entsteht keine Zielversion', async () => {
    const { start } = await setup({
      latest: {},
      weightRecorder: (recorder) => ({
        recordManualWeight: async (input) =>
          input.weightG === 79_000 ? { type: 'contract_error', error: { code: 'invalid_payload', retryable: false } } : recorder.recordManualWeight(input),
      }),
    });
    const recalculation = await start();
    const { draft } = recalculation.compare(inputOf(recalculation, { weightG: 79_000 }));

    expect(await world.plan.recalculateGoals({ draft, weightEntryId: recalculation.weightEntryId })).toMatchObject({ type: 'gewicht_abgelehnt' });
    expect(goalVersions()).toHaveLength(1);
  });
});

import { describe, expect, it } from 'vitest';

import { referenceGoalVersion as referenceGoal, standardWeekDays } from '../fixtures/plan.ts';
import { EntityId, Instant, LocalDate, TimeZone } from '../src/base.ts';
import { dailyGoalId, dailyGoalsKey, dailyGoalsOfKey } from '../src/daily-goals.ts';
import { calculateGoals, type GoalCalculation, type GoalCalculatorInput } from '../src/goal-calculator.ts';
import {
  AcceptBudgetSuggestion,
  acceptBudgetSuggestionKey,
  budgetSuggestionId,
  budgetSuggestionOfAcceptKey,
  CreateGoalVersion,
  CreateWeeklyPlanVersion,
  DailyGoalRecord,
  dailyGoalSnapshotsOf,
  effectivePlanOf,
  goalVersionId,
  goalVersionOf,
  MaterializeDailyGoals,
  planVersionKey,
  planVersionOfKey,
  weeklyPlanDaysOf,
  weeklyPlanVersionId,
  type WeeklyPlanDays,
} from '../src/plan.ts';

// Nachweis für #128: Ziel- und Wochenplanversion im Vertragsmodul (Spezifikation 1, Abschnitte 4 und
// 11). Eine Zielversion ist nur gültig, wenn ihre Berechnungswerte sich über den Zielrechner aus den
// mitgelieferten Eingaben ergeben; diese Prüfung teilen App und Server.

const day = (value: string) => LocalDate.parse(value);
const philipp = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const anna = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b02');
const change = EntityId.parse('4f6a8b0c-3d5e-4f7a-9b2c-4d6e8f0a2b01');

/** Referenzfall der Recherche: Frau, 35 Jahre, 168 cm, 80 kg, wenig aktiv, entspannt. */
const referenz: GoalCalculatorInput = {
  calculationDate: day('2026-10-14'),
  calculationSex: 'weiblich',
  ageYears: 35,
  heightCm: 168,
  weightG: 80_000,
  weightTrendG: null,
  activityLevel: 'wenig_aktiv',
  pregnantOrBreastfeeding: false,
  knownEatingDisorder: false,
  goalWeightG: 76_000,
  pace: 'entspannt',
  manualBudgetKcal: null,
  waterTargetMl: null,
  weeklySportTargetMinutes: null,
};

function berechnet(changes: Partial<GoalCalculatorInput> = {}): { input: GoalCalculatorInput; calculation: GoalCalculation } {
  const input = { ...referenz, ...changes };
  const calculation = calculateGoals(input);
  if (calculation.type !== 'berechnet') throw new Error(`Ungültig: ${calculation.errors.join(', ')}`);
  return { input, calculation };
}

function version(changes: Partial<GoalCalculatorInput> = {}) {
  const { input, calculation } = berechnet(changes);
  return goalVersionOf({ validFrom: day('2026-10-14'), input, calculation });
}

/** Fehlermeldungen der Prüfung; leer bei einer gültigen Zielversion. */
function issues(value: unknown): string[] {
  const parsed = CreateGoalVersion.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

describe('Zielversion aus einer Berechnung', () => {
  it('übernimmt alle Berechnungswerte vollständig, in ganzen kcal als milli_kcal', () => {
    expect(version()).toEqual({
      validFrom: '2026-10-14',
      calorieBudgetMilliKcal: 1_620_000,
      basalMetabolicRateMilliKcal: 1_514_000,
      totalEnergyExpenditureMilliKcal: 2_120_000,
      lowerBoundMilliKcal: 1_514_000,
      deficitMilliKcal: 500_000,
      budgetSource: 'berechnet',
      calculationSex: 'weiblich',
      ageYears: 35,
      heightCm: 168,
      weightG: 80_000,
      activityLevel: 'wenig_aktiv',
      maintenanceReason: null,
      pace: 'entspannt',
      goalWeightG: 76_000,
      waterTargetMl: 1_500,
      weeklySportTargetMinutes: 150,
    });
  });

  it.each([
    ['berechnet', {}],
    ['manuelles Budget an der Untergrenze', { manualBudgetKcal: 1_520 }],
    ['manuelles Budget am Gesamtumsatz', { manualBudgetKcal: 2_120 }],
    ['gewählter Haltemodus', { pace: null }],
    ['Zielgewicht nicht unter dem aktuellen Gewicht', { goalWeightG: 80_000 }],
    ['manuelles Budget im gewählten Haltemodus', { pace: null, manualBudgetKcal: 2_000 }],
    ['erzwungener Haltemodus: schwanger oder stillend', { pregnantOrBreastfeeding: true }],
    ['erzwungener Haltemodus: Essstörung', { knownEatingDisorder: true }],
    ['erzwungener Haltemodus: BMI unter 18,5', { weightG: 52_000, goalWeightG: 52_300 }],
    ['angehobenes Budget', { calculationSex: 'weiblich', heightCm: 150, weightG: 50_000, goalWeightG: 47_000, ageYears: 70, pace: 'zuegiger' }],
    ['zügiger, eigenes Wasser- und Sportziel', { pace: 'zuegiger', waterTargetMl: 2_250, weeklySportTargetMinutes: 200 }],
  ] satisfies [string, Partial<GoalCalculatorInput>][])('ist stimmig: %s', (_name, changes) => {
    expect(issues(version(changes))).toEqual([]);
  });

  it('setzt im erzwungenen Haltemodus weder Tempo noch Defizit', () => {
    expect(version({ knownEatingDisorder: true })).toMatchObject({
      maintenanceReason: 'sicherheits_check',
      pace: null,
      deficitMilliKcal: null,
      budgetSource: 'berechnet',
    });
  });
});

describe('Stimmigkeit der Zielversion', () => {
  const stimmig = version();

  it.each([
    ['Gesamtumsatz passt nicht zur Aktivitätsstufe', { totalEnergyExpenditureMilliKcal: 2_200_000 }],
    ['Grundumsatz passt nicht zu den Körperdaten', { basalMetabolicRateMilliKcal: 1_600_000 }],
    ['Untergrenze passt nicht zum Grundumsatz', { lowerBoundMilliKcal: 1_200_000 }],
    ['Defizit passt nicht zum Tempo', { deficitMilliKcal: 750_000 }],
    ['berechnetes Budget weicht ab', { calorieBudgetMilliKcal: 1_700_000 }],
    ['erzwungener Haltemodus mit dem Budget des Tempos', { maintenanceReason: 'sicherheits_check', pace: null, deficitMilliKcal: null }],
    ['Untergewicht ohne erzwungenen Haltemodus', { weightG: 52_000, goalWeightG: 52_300 }],
  ])('lehnt ab: %s', (_name, changes) => {
    expect(issues({ ...stimmig, ...changes })).not.toEqual([]);
  });

  it('lehnt ein Budget unter der Untergrenze ab, auch als manuelles Budget', () => {
    expect(issues({ ...stimmig, calorieBudgetMilliKcal: 1_400_000 })).not.toEqual([]);
    expect(issues({ ...stimmig, calorieBudgetMilliKcal: 1_400_000, budgetSource: 'manuell' })).toContain('manual_budget_out_of_range');
  });

  it('lehnt ein manuelles Budget über dem Gesamtumsatz und außerhalb des Rasters ab', () => {
    expect(issues({ ...stimmig, calorieBudgetMilliKcal: 2_130_000, budgetSource: 'manuell' })).toContain('manual_budget_out_of_range');
    expect(issues({ ...stimmig, calorieBudgetMilliKcal: 1_625_000, budgetSource: 'manuell' })).toContain('manual_budget_not_on_step');
  });

  it('lehnt ein manuelles Budget im erzwungenen Haltemodus ab', () => {
    const erzwungen = version({ knownEatingDisorder: true });
    expect(issues({ ...erzwungen, budgetSource: 'manuell' })).toContain('manual_budget_in_forced_maintenance');
  });

  it('nimmt ein Budget aus einem Budgetvorschlag zwischen Untergrenze und Gesamtumsatz an, auch außerhalb des Rasters', () => {
    expect(issues({ ...stimmig, budgetSource: 'budgetvorschlag', calorieBudgetMilliKcal: 1_514_000 })).toEqual([]);
    expect(issues({ ...stimmig, budgetSource: 'budgetvorschlag', calorieBudgetMilliKcal: 2_120_000 })).toEqual([]);
    expect(issues({ ...stimmig, budgetSource: 'budgetvorschlag', calorieBudgetMilliKcal: 2_121_000 })).not.toEqual([]);
    expect(issues({ ...stimmig, budgetSource: 'budgetvorschlag', calorieBudgetMilliKcal: 1_513_000 })).not.toEqual([]);
  });

  it.each([
    ['Größe außerhalb des Bereichs', { heightCm: 119 }, 'height_out_of_range'],
    ['Gewicht nicht im 100-g-Raster', { weightG: 80_050 }, 'weight_not_on_step'],
    ['Zielgewicht unter BMI 18,5', { goalWeightG: 52_100 }, 'goal_weight_below_lower_limit'],
    ['Wasserziel außerhalb des Rasters', { waterTargetMl: 1_600 }, 'water_target_not_on_step'],
    ['Sportwochenziel über der Grenze', { weeklySportTargetMinutes: 610 }, 'sport_target_out_of_range'],
  ])('prüft die Wertebereiche: %s', (_name, changes, error) => {
    expect(issues({ ...stimmig, ...changes })).toContain(error);
  });

  it('verlangt Alter ab 18 und ganze kcal', () => {
    expect(issues({ ...stimmig, ageYears: 17 })).not.toEqual([]);
    expect(issues({ ...stimmig, calorieBudgetMilliKcal: 1_620_500 })).not.toEqual([]);
  });

  it('kennt weder Person noch Serverfelder', () => {
    expect(issues({ ...stimmig, personId: philipp })).not.toEqual([]);
    expect(issues({ ...stimmig, serverVersion: '7' })).not.toEqual([]);
  });
});

describe('Wochenplanversion', () => {
  const days = standardWeekDays;

  it('hat sieben Wochentage mit je drei verschiedenen, geordneten Bausteinen', () => {
    expect(CreateWeeklyPlanVersion.safeParse({ validFrom: '2026-10-14', days }).success).toBe(true);
    expect(CreateWeeklyPlanVersion.safeParse({ validFrom: '2026-10-14', days: { ...days, montag: ['wasserziel', 'wasserziel', 'gewogen'] } }).success).toBe(false);
    const sechs = Object.fromEntries(Object.entries(days).filter(([weekday]) => weekday !== 'sonntag'));
    expect(CreateWeeklyPlanVersion.safeParse({ validFrom: '2026-10-14', days: sechs }).success).toBe(false);
    expect(CreateWeeklyPlanVersion.safeParse({ validFrom: '2026-10-14', days: { ...days, feiertag: days.montag } }).success).toBe(false);
  });
});

describe('IDs und fachliche Schlüssel', () => {
  it('leiten die ID aus Person und valid_from ab: zwei Geräte, dieselbe Fassung', () => {
    expect(goalVersionId(philipp, day('2026-10-14'))).toBe(goalVersionId(philipp, day('2026-10-14')));
    expect(goalVersionId(philipp, day('2026-10-14'))).not.toBe(goalVersionId(philipp, day('2026-10-15')));
    expect(goalVersionId(philipp, day('2026-10-14'))).not.toBe(goalVersionId(anna, day('2026-10-14')));
    expect(weeklyPlanVersionId(philipp, day('2026-10-14'))).not.toBe(goalVersionId(philipp, day('2026-10-14')));
  });

  it('leiten die ID des Budgetvorschlags aus Person und Zeitraumende ab: zwei Geräte, derselbe Vorschlag', () => {
    expect(budgetSuggestionId(philipp, day('2026-10-13'))).toBe(budgetSuggestionId(philipp, day('2026-10-13')));
    expect(budgetSuggestionId(philipp, day('2026-10-13'))).not.toBe(budgetSuggestionId(philipp, day('2026-10-14')));
    expect(budgetSuggestionId(philipp, day('2026-10-13'))).not.toBe(budgetSuggestionId(anna, day('2026-10-13')));
    expect(budgetSuggestionId(philipp, day('2026-10-13'))).not.toBe(goalVersionId(philipp, day('2026-10-13')));
  });

  it('tragen je Änderung einen eigenen Schlüssel, aus dem Person und valid_from hervorgehen', () => {
    const key = planVersionKey('zielversion', philipp, day('2026-10-14'), change);
    expect(planVersionOfKey('zielversion', key)).toEqual({ id: goalVersionId(philipp, day('2026-10-14')), personId: philipp, validFrom: '2026-10-14' });
    expect(planVersionOfKey('wochenplan', key)).toBeNull();
    expect(planVersionOfKey('wochenplan', planVersionKey('wochenplan', anna, day('2026-10-15'), change))).toEqual({
      id: weeklyPlanVersionId(anna, day('2026-10-15')),
      personId: anna,
      validFrom: '2026-10-15',
    });
    expect(planVersionOfKey('zielversion', 'zielversion:kein-uuid:2026-10-14:x')).toBeNull();
    expect(planVersionOfKey('zielversion', `zielversion:${philipp}:2026-13-40:${change}`)).toBeNull();
  });

  it('tragen beim Annehmen eines Budgetvorschlags genau einen Schlüssel je Vorschlag: eine Wiederholung trifft dieselbe Annahme (#151)', () => {
    const suggestion = budgetSuggestionId(philipp, day('2026-10-13'));
    const key = acceptBudgetSuggestionKey(suggestion);
    expect(key).toBe(acceptBudgetSuggestionKey(suggestion));
    expect(key).not.toBe(acceptBudgetSuggestionKey(budgetSuggestionId(anna, day('2026-10-13'))));
    expect(budgetSuggestionOfAcceptKey(key)).toBe(suggestion);
    expect(budgetSuggestionOfAcceptKey(planVersionKey('zielversion', philipp, day('2026-10-14'), change))).toBeNull();
    expect(budgetSuggestionOfAcceptKey('budgetvorschlag:kein-uuid')).toBeNull();
  });
});

describe('Annehmen eines Budgetvorschlags (#151)', () => {
  const suggestionId = budgetSuggestionId(philipp, day('2026-10-13'));
  const accepted = { ...referenceGoal, validFrom: day('2026-10-15'), calorieBudgetMilliKcal: 1_770_000, budgetSource: 'budgetvorschlag' } as const;

  it('trägt den Vorschlag und eine vollständige, stimmige Zielversion mit der Herkunft Budgetvorschlag', () => {
    expect(AcceptBudgetSuggestion.parse({ suggestionId, goalVersion: accepted })).toEqual({ suggestionId, goalVersion: accepted });
  });

  it('lehnt eine andere Herkunft, eine unstimmige Zielversion und ein Budget außerhalb von Untergrenze und Gesamtumsatz ab', () => {
    for (const goalVersion of [
      { ...accepted, budgetSource: 'manuell' },
      { ...accepted, budgetSource: 'berechnet', calorieBudgetMilliKcal: referenceGoal.calorieBudgetMilliKcal },
      { ...accepted, basalMetabolicRateMilliKcal: 1_600_000 },
      { ...accepted, calorieBudgetMilliKcal: 1_400_000 },
      { ...accepted, calorieBudgetMilliKcal: 2_200_000 },
    ]) {
      expect(AcceptBudgetSuggestion.safeParse({ suggestionId, goalVersion }).success, JSON.stringify(goalVersion)).toBe(false);
    }
    expect(AcceptBudgetSuggestion.safeParse({ suggestionId, goalVersion: accepted, extra: true }).success).toBe(false);
  });
});

describe('Abbildung gelesener Zeilen (PlanReader in SQLite und Postgres)', () => {
  const goal = { ...version(), id: goalVersionId(philipp, day('2026-10-14')) };
  const weeklyPlan = { id: weeklyPlanVersionId(philipp, day('2026-10-14')), validFrom: '2026-10-14' };
  const row = (weekday: string, third: string) => ({ weekday, baustein1: 'ernaehrung_erfasst', baustein2: 'wasserziel', baustein3: third });

  it('ist leer, solange Zielversion oder Wochenplanversion fehlt', () => {
    expect(effectivePlanOf(day('2026-10-14'), { goal: undefined, weeklyPlan, day: undefined })).toEqual({ success: true, data: { type: 'leer', localDate: '2026-10-14' } });
    expect(effectivePlanOf(day('2026-10-14'), { goal, weeklyPlan: undefined, day: undefined })).toEqual({ success: true, data: { type: 'leer', localDate: '2026-10-14' } });
  });

  it('liefert die Felder des Vertrags und die Bausteine des Wochentags', () => {
    expect(effectivePlanOf(day('2026-10-14'), { goal, weeklyPlan, day: row('mittwoch', 'im_kalorienbudget') }).data).toEqual({
      type: 'gueltig',
      localDate: '2026-10-14',
      goal: {
        id: goal.id, validFrom: '2026-10-14', calorieBudgetMilliKcal: 1_620_000, lowerBoundMilliKcal: 1_514_000, maintenanceReason: null,
        pace: 'entspannt', goalWeightG: 76_000, waterTargetMl: 1_500, weeklySportTargetMinutes: 150,
      },
      weeklyPlanDay: { weeklyPlanVersionId: weeklyPlan.id, validFrom: '2026-10-14', bausteine: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'] },
    });
  });

  it('meldet einen vertragswidrigen Stand als gescheiterte Prüfung statt ihn weiterzugeben', () => {
    expect(effectivePlanOf(day('2026-10-14'), { goal, weeklyPlan, day: undefined }).success).toBe(false);
    expect(effectivePlanOf(day('2026-10-13'), { goal, weeklyPlan, day: row('dienstag', 'sporteinheit') }).success).toBe(false);
  });

  it('prüft die Tageszeilen einer Wochenplanversion', () => {
    const weekdays = ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag'];
    expect(weeklyPlanDaysOf(weekdays.map((weekday) => row(weekday, 'gewogen')))).toMatchObject({ sonntag: ['ernaehrung_erfasst', 'wasserziel', 'gewogen'] });
    expect(() => weeklyPlanDaysOf(weekdays.slice(0, 6).map((weekday) => row(weekday, 'gewogen')))).toThrow();
    expect(() => weeklyPlanDaysOf(weekdays.map((weekday) => row(weekday, 'wasserziel')))).toThrow();
  });
});

// Nachweis für #131: Snapshots, IDs und Nutzlast der Tagesziele (Spezifikation 1, Abschnitt 5). App und
// Server bilden die Snapshots mit derselben Funktion.
describe('Snapshots der Tagesziele', () => {
  const berlin = TimeZone.parse('Europe/Berlin');
  const endsAt = Instant.parse('2026-10-14T22:00:00.000Z');
  const standard = standardWeekDays as WeeklyPlanDays;
  const targets = { calorieBudgetMilliKcal: 1_620_000, lowerBoundMilliKcal: 1_514_000, waterTargetMl: 1_750, weeklySportTargetMinutes: 150 };
  const snapshots = (localDate: string, days: WeeklyPlanDays = standard, goal = targets) =>
    dailyGoalSnapshotsOf({ personId: philipp, localDate: day(localDate), timeZone: berlin, dayEndsAt: endsAt, goal, days });

  it('folgen dem Wochentag und schreiben die Schwelle jedes Bausteins fest', () => {
    // Mittwoch: Ernährung erfasst, Wasserziel, Im Kalorienbudget.
    expect(snapshots('2026-10-14')).toEqual([
      { type: 'ernaehrung_erfasst', personId: philipp, localDate: '2026-10-14', slot: 1, timeZone: berlin, dayEndsAt: endsAt, minimumMealCategories: 2 },
      { type: 'wasserziel', personId: philipp, localDate: '2026-10-14', slot: 2, timeZone: berlin, dayEndsAt: endsAt, targetMl: 1_750 },
      { type: 'im_kalorienbudget', personId: philipp, localDate: '2026-10-14', slot: 3, timeZone: berlin, dayEndsAt: endsAt, budgetKcal: 1_620, lowerBoundKcal: 1_514 },
    ]);
    // Montag ist Wiegetag: Gewogen ohne Schwelle.
    expect(snapshots('2026-10-12')[2]).toEqual({ type: 'gewogen', personId: philipp, localDate: '2026-10-12', slot: 3, timeZone: berlin, dayEndsAt: endsAt });
  });

  it('teilen das Sportwochenziel auf die Sporttage der Wochenplanversion auf und runden auf', () => {
    // Drei Sporttage: 150 ÷ 3 = 50 Minuten.
    expect(snapshots('2026-10-13')[2]).toMatchObject({ type: 'sporteinheit', minimumSingleSessionMinutes: 50 });
    // Vier Sporttage: 150 ÷ 4 = 37,5, aufgerundet 38 Minuten.
    const fourSportDays: WeeklyPlanDays = { ...standard, mittwoch: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'] };
    expect(snapshots('2026-10-13', fourSportDays)[2]).toMatchObject({ minimumSingleSessionMinutes: 38 });
  });

  it('schneiden einen Rest unter einer kcal bei Budget und Untergrenze gleich ab', () => {
    const fractional = { ...targets, calorieBudgetMilliKcal: 2_417_875, lowerBoundMilliKcal: 1_882_500 };
    expect(snapshots('2026-10-14', standard, fractional)[2]).toMatchObject({ budgetKcal: 2_417, lowerBoundKcal: 1_882 });
    const equal = { ...targets, calorieBudgetMilliKcal: 1_882_500, lowerBoundMilliKcal: 1_882_500 };
    expect(snapshots('2026-10-14', standard, equal)[2]).toMatchObject({ budgetKcal: 1_882, lowerBoundKcal: 1_882 });
  });

  it('tragen IDs aus Person, Tag und Platz, die die Nutzlast von materializeDailyGoals verlangt', () => {
    const goals = snapshots('2026-10-14').map((snapshot) => ({ id: dailyGoalId(philipp, day('2026-10-14'), snapshot.slot), snapshot }));
    expect(MaterializeDailyGoals.safeParse({ localDate: '2026-10-14', goals }).success).toBe(true);
    expect(dailyGoalId(philipp, day('2026-10-14'), 1)).toBe(dailyGoalId(philipp, day('2026-10-14'), 1));
    const ids = [
      dailyGoalId(philipp, day('2026-10-14'), 1),
      dailyGoalId(philipp, day('2026-10-14'), 2),
      dailyGoalId(philipp, day('2026-10-15'), 1),
      dailyGoalId(anna, day('2026-10-14'), 1),
    ];
    expect(new Set(ids).size).toBe(4);
    expect(dailyGoalsKey(philipp, day('2026-10-14'))).toBe(`tagesziele:${philipp}:2026-10-14`);
  });

  it('lesen Person und Tag aus dem Schlüssel von materializeDailyGoals; ein anderer Schlüssel nennt keine', () => {
    expect(dailyGoalsOfKey(dailyGoalsKey(philipp, day('2026-10-14')))).toEqual({ personId: philipp, localDate: '2026-10-14' });
    for (const key of [`tagesziele:${philipp}`, `tagesziele:${philipp}:2026-10-14:1`, `tagesziel:${philipp}:2026-10-14`, 'tagesziele:keine-id:2026-10-14',
      `tagesziele:${philipp}:2026-13-01`]) {
      expect(dailyGoalsOfKey(key), key).toBeNull();
    }
  });

  it('reisen als kanonischer Datensatz mit ihrem Snapshot; ID, Person und Snapshot passen zusammen', () => {
    const [first] = snapshots('2026-10-14');
    const record = { id: dailyGoalId(philipp, day('2026-10-14'), 1), personId: philipp, utcOffsetMinutes: 120, snapshot: first,
      createdAt: '2026-10-14T10:00:00.000Z' };
    expect(DailyGoalRecord.parse(record)).toEqual(record);
    expect(DailyGoalRecord.safeParse({ ...record, id: dailyGoalId(philipp, day('2026-10-14'), 2) }).success).toBe(false);
    expect(DailyGoalRecord.safeParse({ ...record, personId: anna }).success).toBe(false);
  });
});

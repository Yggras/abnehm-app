import { EntityId, LocalDate } from '../src/base.ts';
import { PersonUpsert } from '../src/person.ts';
import { weeklyPlanVersionId } from '../src/plan.ts';
import { currentSyncSchemaVersion, OutboxOperation } from '../src/sync.ts';
import { buildSeedState, type SeedPart } from './build.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedManifest, type SeedRow, type SeedState } from './manifest.ts';
import { seedWeeklyPlan } from './rows.ts';
import { soloFundament, soloTrackerOf, soloWeeklyPlan, type SeedWeighing } from './solo.ts';
import { calculatedGoalVersion } from './ziele-einstellungen.ts';

// Szenario „Zielgewicht erreicht“ aus Spezifikation 1, Abschnitt 12 (#152). Philipp ist allein, hat das
// Onboarding am Mittwoch, 01.04.2026, mit 92 kg abgeschlossen und seitdem dieselbe Zielversion: dieselben
// Eingaben wie in `solo` (männlich, 182 cm, mäßig aktiv, entspannt, Zielgewicht 84 kg), aber aus dem
// Zielrechner, also mit Defizit. Seit dem 02.10. hat er sechsmal gewogen; der Gewichtstrend liegt nach dem
// letzten Tagesgewicht von gestern bei 83,934 kg, also unter dem Zielgewicht, markiert ist es noch nicht.
// Der Schritt `zielgewicht_pruefen` ist die App-Öffnung: Der Sollzustand nennt die Markierung an der Person
// (Zielgewicht und Zeitpunkt der Prüfung) samt Person-Upsert in der Outbox. Sonst ändert sich nichts: keine
// Energie, kein Insel-Ereignis, keine Benachrichtigung. Den Server erreicht die Markierung erst mit dem
// nächsten Sync. Gewichte sind erfunden; den Trend rechnen die Tracker-Regeln (Spezifikation 3, Abschnitt 3).

const philipp = seedIds.person.philipp;
const iphone = seedInstallations.philippIphone.key;
const now = seedClock.instant;
/** Onboarding und Startgewicht: Mittwoch, 01.04.2026, 09:00 in Berlin (Sommerzeit, UTC+2). */
const onboarding = { day: '2026-04-01', disclaimerAt: '2026-04-01T07:00:00.000Z', completedAt: '2026-04-01T07:05:00.000Z' } as const;

/** Das Zielgewicht der Zielversion, ausgeschrieben, damit der Sollzustand nicht aus derselben Rechnung entsteht. */
export const zielgewichtErreichtGoalWeightG = 84_000;

/** Die Person aus `solo`, aber seit dem 01.04. im Onboarding fertig. */
const fundament: SeedPart = {
  area: 'fundament',
  entities: soloFundament.entities.map((entity) => ({
    ...entity,
    row: {
      ...entity.row,
      disclaimer_accepted_at: onboarding.disclaimerAt,
      onboarding_completed_at: onboarding.completedAt,
      created_at: onboarding.disclaimerAt,
      updated_at: onboarding.completedAt,
    },
  })),
};

/** Zielversion und Wochenplanversion aus dem Onboarding am 01.04.; Tagesziele legt die App-Öffnung an. */
const ziele: SeedPart = {
  area: 'ziele',
  entities: [
    calculatedGoalVersion(LocalDate.parse(onboarding.day), onboarding.completedAt, { goalWeightG: zielgewichtErreichtGoalWeightG }),
    seedWeeklyPlan({
      id: weeklyPlanVersionId(EntityId.parse(philipp), LocalDate.parse(onboarding.day)),
      personId: philipp,
      validFrom: onboarding.day,
      createdAt: onboarding.completedAt,
      plan: soloWeeklyPlan,
    }),
  ],
};

/**
 * Wiegetage und Gewichte in g; das erste ist das Startgewicht aus dem Onboarding. Trend nach den Tracker-Regeln:
 * 92,000 → 84,300 → 84,219 → 84,139 → 84,094 → 83,960 → 83,934 kg.
 */
const weights = [
  ['2026-04-01', 92_000],
  ['2026-10-02', 84_300],
  ['2026-10-05', 84_000],
  ['2026-10-07', 83_800],
  ['2026-10-09', 83_900],
  [seedDays.vorgestern, 83_600],
  [seedDays.gestern, 83_700],
] as const;

const weighings: SeedWeighing[] = weights.map(([localDate, weight], index) => ({
  id: seedIds.weightEntry.philippZielgewicht[index]!,
  weight,
  // 07:30 in Berlin (Sommerzeit, UTC+2); das Startgewicht beim Onboarding.
  at: index === 0 ? onboarding.completedAt : `${localDate}T05:30:00.000Z`,
  localDate,
}));

/**
 * Eingaben des Fixture-Adapters aus #104 für den Nachweis des Sollzustands: die Tagesgewichte, aus denen der
 * `WeightTrendReader` nach den Tracker-Regeln den Trend rechnet. Mit dem echten Reader prüft die Seed-Welt
 * des Backends denselben Stand.
 */
export function zielgewichtErreichtReadings() {
  return { dayWeights: weights.map(([localDate, weightG]) => ({ localDate, weightG })) };
}

function target(initial: SeedState): SeedState {
  const device = initial.devices[iphone]!;
  const own = device.rows.person!.find((row) => row.id === philipp)!;
  const marked: SeedRow = { ...own, goal_weight_reached_g: zielgewichtErreichtGoalWeightG, goal_weight_reached_at: now, updated_at: now };
  const payload = PersonUpsert.parse({
    id: philipp,
    displayName: marked.display_name,
    calculationSex: marked.calculation_sex,
    birthDate: marked.birth_date,
    heightCm: marked.height_cm,
    activityLevel: marked.activity_level,
    pregnantOrBreastfeeding: marked.pregnant_or_breastfeeding,
    knownEatingDisorder: marked.known_eating_disorder,
    disclaimerAcceptedAt: marked.disclaimer_accepted_at,
    onboardingStatus: marked.onboarding_status,
    onboardingCompletedAt: marked.onboarding_completed_at,
    goalWeightReachedG: zielgewichtErreichtGoalWeightG,
    goalWeightReachedAt: now,
  });
  const upsert = OutboxOperation.parse({
    type: 'upsert_entity',
    operationId: seedIds.operation.zielgewichtErreicht,
    entityType: 'person',
    entityId: philipp,
    knownServerVersion: own.server_version,
    schemaVersion: currentSyncSchemaVersion,
    createdAt: now,
    payload,
  });
  return {
    server: initial.server,
    devices: {
      [iphone]: {
        ...device,
        rows: { ...device.rows, person: device.rows.person!.map((row) => (row.id === philipp ? marked : row)) },
        outbox: [...device.outbox, upsert],
      },
    },
  };
}

function manifest(): SeedManifest {
  const initial = buildSeedState({
    parts: [fundament, ziele, soloTrackerOf([], [], weighings)],
    createdAt: now,
    devices: { [iphone]: { personId: philipp, cursor: 'latest' } },
  });
  return SeedManifest.parse({
    formatVersion: 1,
    scenario: 'zielgewicht-erreicht',
    revision: 1,
    clock: seedClock,
    localDates: seedDays,
    catalogVersion: null,
    accounts: [seedAccounts.philipp],
    installations: [seedInstallations.philippIphone],
    initial,
    steps: [{ type: 'zielgewicht_pruefen', installation: iphone, operationIds: [EntityId.parse(seedIds.operation.zielgewichtErreicht)] }],
    target: target(initial),
  });
}

/** „Zielgewicht erreicht“ (Spezifikation 1, Abschnitt 12; #152). */
export const zielgewichtErreichtManifests = { 'zielgewicht-erreicht': manifest() } as const;

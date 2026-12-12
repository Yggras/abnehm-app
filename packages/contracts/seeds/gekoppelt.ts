import { AreaKey, EntityId, LocalDate, type BausteinKey } from '../src/base.ts';
import type { PartnerSharingLevel } from '../src/coupling.ts';
import type { DailyGoalSlot } from '../src/daily-goals.ts';
import { defaultNotificationSetting, notificationIntentId, notificationSettingId } from '../src/notifications.ts';
import { partnerSummaryBounds, partnerSummaryPeriod, type PartnerDailyGoalStage } from '../src/partner.ts';
import { buildSeedState, type SeedEntity, type SeedPart } from './build.ts';
import { completionsOf, runningChallengePart, type SeedChallenge } from './challenge-rows.ts';
import { seedAccounts, seedClock, seedDayEnds, seedDays, seedIds, seedImageKeys, seedInstallations, seedUtcOffsetMinutes } from './ids.ts';
import { SeedExtensions, SeedManifest, type SeedRow, type SeedState } from './manifest.ts';
import {
  seedCompletion,
  seedCreated as created,
  seedDailyGoals,
  seedDay as day,
  seedGoalVersion,
  seedImportedSportEntry,
  seedSportEntry,
  seedWaterEntry,
  seedWeeklyPlan,
  seedWeightEntry,
  type SeedWeeklyPlan,
} from './rows.ts';
import { gekoppeltBesuche, type SeedVisit } from './ereignisse.ts';
import { geschluepftePart } from './geschluepft.ts';
import {
  philippThresholds,
  soloErnaehrung,
  soloErnaehrungVortag,
  soloFundament,
  soloTrackerOf,
  soloWaterToday,
  soloWeeklyPlan,
  soloZieleOf,
  weighingsSolo,
  type SeedWeighing,
} from './solo.ts';
import { energieverlaufPart, gekoppeltBauten, type SeedBuild, type VerlaufPerson } from './spielverlauf.ts';

// Szenario `gekoppelt` (Spezifikation 0, Abschnitt 12; #117): Philipp (iPhone, Rolle Bauen) und Anna
// (Android, Rolle Natur) haben das Onboarding abgeschlossen und sind gekoppelt, die Insel ist
// geschlüpft. Beide haben Ziele, Wochenplan, drei Tagesziele von heute und teilweise erfüllte Tracker:
// Philipp hat ein Tagesziel erfüllt, Anna zwei, jeweils mit `+1`-Gutschrift. Philipp teilt alle vier
// Bereiche, Anna hält Ernährung privat und teilt die übrigen drei. Beide teilen ihre Mahlzeitenfotos;
// jede Person hat heute ein geteiltes Foto zum Mittagessen. Philipp hat dazu ein zweites, einzeln vom Teilen
// ausgenommenes Foto und als Randzustand ein verwaistes Foto von gestern (#164). Der Server hat die Zusammenfassungen und den
// groben Tageszielstand für den jeweiligen Partner zur festen Uhr berechnet; beide Geräte sind auf dem
// Stand des Servers. Philipps eigene Daten sind die aus `solo`, nur seine Tracker-Daten sind die der
// Partner-Szenarien (Spezifikation 3, Abschnitt 9; #181): Philipp (Apple Health) hat eine Sportwoche mit
// Import, Ersetzung und Ausblendung und ein Gewicht über 30 Tage; Anna (Health Connect) liegt beim Wasser
// über dem Ziel, hat ihre Sportwoche erreicht und einen sinkenden Trend. Philipps Wasser bleibt das aus
// `solo`: 1250 von 2500 ml statt der „750 von 1500 ml“ der Spezifikation, also dieselben 50 %
// (Nutzerentscheidung in #181).
// Alle Werte sind erfunden; die Zielwerte sind plausibel, aber nicht mit dem Zielrechner berechnet.
//
// Zwei Inhalte reserviert das Manifest als versionierte Erweiterungspunkte (`extensions`): die
// Bilddaten der Fotos (Spezifikation 2, seit #162 Fassung 2) und das offene Deko-Geschenk von Anna an Philipp als
// antwortbedürftigen Vorgang (Spezifikation 4, seit #198 Fassung 2). Weitere Bereiche ergänzen ihren Beitrag hier, seit #211
// etwa die aktive Challenge „Gut getrunken“ (`gekoppeltChallenge`). Die Insel steht auf Level 3 mit 23 Energie für Philipp statt
// auf Level 6 aus dem Design-System: Level 6 passt nicht in die Zeitleiste seit dem Zielstart
// (Nutzerentscheidung in #191, `spielverlauf.ts`).

const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const couplingId = seedIds.coupling.philippAnna;
const heute = LocalDate.parse(seedDays.heute);
/** Zeitpunkt, zu dem der Server die Projektionen berechnet hat; so sind sie zur festen Uhr frisch. */
const projectedAt = seedClock.instant;

type Partner = 'philipp' | 'anna';
const partnerOf = (owner: Partner): Partner => (owner === 'philipp' ? 'anna' : 'philipp');

/** Fundament: Anna, fertig mit dem Onboarding am Abend des Zielstarts. */
const annaPerson: SeedPart = {
  area: 'fundament',
  entities: [
    {
      table: 'person',
      entityType: 'person',
      ownerPersonId: anna,
      row: {
        id: anna,
        account_id: seedIds.account.anna,
        display_name: 'Anna',
        calculation_sex: 'weiblich',
        birth_date: '1992-03-08',
        height_cm: 168,
        activity_level: 'aktiv',
        pregnant_or_breastfeeding: false,
        known_eating_disorder: false,
        disclaimer_accepted_at: '2026-10-01T18:00:00.000Z',
        onboarding_status: 'abgeschlossen',
        onboarding_completed_at: '2026-10-01T18:10:00.000Z',
        goal_weight_reached_g: null,
        goal_weight_reached_at: null,
        time_zone: seedClock.timeZone,
        created_at: '2026-10-01T18:00:00.000Z',
        updated_at: '2026-10-01T18:10:00.000Z',
        deleted_at: null,
      },
    },
  ],
};

/** Annas Wochenplan; heute (Mittwoch) Wasserziel, Sporteinheit und Kalorienbudget. */
const annaWeeklyPlan = {
  montag: ['wasserziel', 'sporteinheit', 'gewogen'],
  dienstag: ['wasserziel', 'im_kalorienbudget', 'ernaehrung_erfasst'],
  mittwoch: ['wasserziel', 'sporteinheit', 'im_kalorienbudget'],
  donnerstag: ['wasserziel', 'im_kalorienbudget', 'gewogen'],
  freitag: ['wasserziel', 'sporteinheit', 'ernaehrung_erfasst'],
  samstag: ['wasserziel', 'sporteinheit', 'im_kalorienbudget'],
  sonntag: ['wasserziel', 'ernaehrung_erfasst', 'gewogen'],
} as const satisfies SeedWeeklyPlan;

/**
 * Schwellen der Tagesziele aus Annas Zielversion, das Kalorienbudget in ganzen kcal. Drei
 * Mahlzeitenkategorien für „Ernährung erfasst“ wie bei Philipp, erst für den Energieverlauf (#191) nötig
 * (Designwert, nicht belegt).
 */
const annaThresholds = {
  ernaehrung_erfasst: { minimumMealCategories: 3 },
  wasserziel: { targetMl: 2_000 },
  sporteinheit: { minimumSingleSessionMinutes: 20 },
  im_kalorienbudget: { budgetKcal: 1_930, lowerBoundKcal: 1_459 },
} as const;

/** Ziele (Spezifikation 1): Annas Zielversion, Wochenplan und ihre drei Tagesziele von heute. */
const annaZiele: SeedPart = {
  area: 'ziele',
  entities: [
    seedGoalVersion({
      id: seedIds.goalVersion.anna,
      personId: anna,
      createdAt: '2026-10-01T18:10:00.000Z',
      values: {
        validFrom: seedDays.zielstart,
        calorieBudgetMilliKcal: 1_930_000,
        basalMetabolicRateMilliKcal: 1_459_000,
        totalEnergyExpenditureMilliKcal: 2_330_000,
        lowerBoundMilliKcal: 1_459_000,
        deficitMilliKcal: 400_000,
        budgetSource: 'berechnet',
        calculationSex: 'weiblich',
        ageYears: 34,
        heightCm: 168,
        weightG: 74_000,
        activityLevel: 'aktiv',
        maintenanceReason: null,
        pace: 'entspannt',
        goalWeightG: 68_000,
        waterTargetMl: 2_000,
        weeklySportTargetMinutes: 120,
      },
    }),
    seedWeeklyPlan({ id: seedIds.weeklyPlanVersion.anna, personId: anna, validFrom: seedDays.zielstart, createdAt: '2026-10-01T18:10:00.000Z', plan: annaWeeklyPlan }),
    ...seedDailyGoals({
      personId: anna,
      ids: seedIds.dailyGoal.annaHeute,
      localDate: seedDays.heute,
      dayEndsAt: seedDayEnds.heute,
      createdAt: '2026-10-14T05:00:00.000Z',
      bausteine: annaWeeklyPlan.mittwoch,
      thresholds: annaThresholds,
    }),
  ],
};

/**
 * Philipps manuelle Messungen der letzten 30 Tage, mit Lücken und zwei Messungen am 24.09.; die späte zählt
 * nicht als Tagesgewicht. Die letzten beiden sind die aus `solo`, heute (Wiegetag) wiegt er noch nicht.
 */
const philippWeighings: readonly SeedWeighing[] = [
  ...(
    [
      [93_400, '2026-09-15T05:30:00.000Z', '2026-09-15'],
      [93_200, '2026-09-17T05:30:00.000Z', '2026-09-17'],
      [93_500, '2026-09-18T05:30:00.000Z', '2026-09-18'],
      [93_000, '2026-09-22T05:30:00.000Z', '2026-09-22'],
      [92_800, '2026-09-24T05:30:00.000Z', '2026-09-24'],
      [93_400, '2026-09-24T18:00:00.000Z', '2026-09-24'],
      [92_600, '2026-09-29T05:30:00.000Z', '2026-09-29'],
      // Beim Onboarding gewogen, wie in Philipps Zielversion.
      [92_000, '2026-10-01T07:03:00.000Z', seedDays.zielstart],
      [92_100, '2026-10-08T05:30:00.000Z', '2026-10-08'],
    ] as const
  ).map(([weight, at, localDate], index) => ({ id: seedIds.weightEntry.philippMonat[index]!, weight, at, localDate })),
  ...weighingsSolo,
];

/**
 * Philipps Daten: die aus `solo`, nur mit seinen Messungen der letzten 30 Tage und ohne die Sportwoche von `solo`.
 * Seine Ernährung am Vortag gehört dazu (Spezifikation 2, Abschnitt 13; #167): Die Zusammenfassung `ernaehrung`
 * zählt nur heute.
 */
const philippParts: readonly SeedPart[] = [
  soloFundament,
  soloZieleOf(soloWeeklyPlan),
  soloTrackerOf(soloWaterToday, [], philippWeighings),
  soloErnaehrung,
  soloErnaehrungVortag,
];

const philippSport = seedIds.sportEntry.philippPartner;
const [annaMontag, annaDienstag] = seedIds.sportEntry.annaWoche as [string, string];
const [anna01, anna04, anna07, anna10] = seedIds.weightEntry.annaVerlauf as [string, string, string, string];

/** Philipps manuelle Radtour (16:00–16:35 UTC) liegt ganz im Import (15:55–16:40 UTC); der Import um 17:00 hat sie ersetzt. */
const replacedRide = seedSportEntry({
  id: philippSport.dienstagErsetzt, personId: philipp, activity: 'radfahren', startedAt: '2026-10-13T16:00:00.000Z', minutes: 35,
  createdAt: '2026-10-13T16:40:00.000Z', localDate: seedDays.gestern,
});

/**
 * Tracker (Spezifikation 3, Abschnitt 9; #181):
 * - Philipp: Montag ein Lauf (30 min). Dienstag hat Fitbit eine Radtour (45 min) importiert, die seine
 *   manuelle Radtour (35 min) ersetzt. Heute hat er Krafttraining eingetragen und einen erkannten Spaziergang
 *   ausgeblendet. Es zählen 30 + 45 + 30 = 105 von 150 Minuten. Am 05.10. hat seine Waage einen Wert importiert.
 * - Anna: heute gelaufen (manuell) und 2250 von 2000 ml getrunken; Montag und Dienstag hat Fitbit je ein
 *   Training importiert, zusammen 45 + 50 + 30 = 125 von 120 Minuten. Ihr Gewicht sinkt seit dem Zielstart.
 */
const tracker: SeedPart = {
  area: 'tracker',
  entities: [
    ...[
      { id: seedIds.sportEntry.philippHeute, person: philipp, activity: 'krafttraining', at: '2026-10-14T05:00:00.000Z', minutes: 30 },
      { id: seedIds.sportEntry.annaHeute, person: anna, activity: 'laufen', at: '2026-10-14T05:30:00.000Z', minutes: 45 },
    ].map(({ id, person, activity, at, minutes }) =>
      seedSportEntry({ id, personId: person, activity, startedAt: at, minutes, createdAt: at, localDate: seedDays.heute })),
    seedSportEntry({
      id: philippSport.montag, personId: philipp, activity: 'laufen', startedAt: '2026-10-12T16:00:00.000Z', minutes: 30,
      createdAt: '2026-10-12T16:35:00.000Z', localDate: seedDays.vorgestern,
    }),
    seedImportedSportEntry({
      id: philippSport.dienstagImport, person: philipp, activity: 'radfahren', startedAt: '2026-10-13T15:55:00.000Z', minutes: 45, milliKcal: 380_000,
      localDate: seedDays.gestern, at: '2026-10-13T17:00:00.000Z', from: { origin: 'apple_health', externalKey: 'SEED-HK-WORKOUT-PHILIPP-1' },
    }),
    { ...replacedRide, row: { ...replacedRide.row, replaced_by_entry_id: philippSport.dienstagImport, updated_at: '2026-10-13T17:00:00.000Z' } },
    seedImportedSportEntry({
      id: philippSport.heuteAusgeblendet, person: philipp, activity: 'gehen', startedAt: '2026-10-14T06:10:00.000Z', minutes: 18, milliKcal: 70_000,
      localDate: seedDays.heute, at: '2026-10-14T06:40:00.000Z', updatedAt: '2026-10-14T07:15:00.000Z',
      from: { origin: 'apple_health', externalKey: 'SEED-HK-WORKOUT-PHILIPP-2', hiddenAt: '2026-10-14T07:15:00.000Z' },
    }),
    seedWeightEntry({
      id: seedIds.weightEntry.philippWaage, person: philipp, weightG: 92_315, at: '2026-10-05T05:20:00.000Z', localDate: '2026-10-05',
      from: { origin: 'apple_health', externalKey: 'SEED-HK-WEIGHT-PHILIPP-1' },
    }),
    seedImportedSportEntry({
      id: annaMontag, person: anna, activity: 'laufen', startedAt: '2026-10-12T05:00:00.000Z', minutes: 50, milliKcal: 420_000,
      localDate: seedDays.vorgestern, at: '2026-10-12T06:10:00.000Z', from: { origin: 'health_connect', externalKey: 'seed-hc-exercise-anna-1' },
    }),
    seedImportedSportEntry({
      id: annaDienstag, person: anna, activity: 'yoga_dehnen', startedAt: '2026-10-13T17:00:00.000Z', minutes: 30, milliKcal: 90_000,
      localDate: seedDays.gestern, at: '2026-10-13T17:45:00.000Z', from: { origin: 'health_connect', externalKey: 'seed-hc-exercise-anna-2' },
    }),
    ...[
      { id: seedIds.waterEntry.annaHeute[0], amount: 1_200, at: '2026-10-14T07:00:00.000Z' },
      { id: seedIds.waterEntry.annaHeute[1], amount: 800, at: '2026-10-14T11:30:00.000Z' },
      { id: seedIds.waterEntry.annaHeute[2], amount: 250, at: '2026-10-14T11:45:00.000Z' },
    ].map(({ id, amount, at }) => seedWaterEntry({ id: id!, personId: anna, amountMl: amount, loggedAt: at, localDate: seedDays.heute })),
    // Beim Onboarding gewogen, wie in Annas Zielversion; dazwischen zwei Waagenwerte aus Health Connect.
    seedWeightEntry({ id: anna01, person: anna, weightG: 74_000, at: '2026-10-01T18:05:00.000Z', localDate: seedDays.zielstart }),
    seedWeightEntry({
      id: anna04, person: anna, weightG: 73_850, at: '2026-10-04T05:10:00.000Z', localDate: '2026-10-04',
      from: { origin: 'health_connect', externalKey: 'seed-hc-weight-anna-1' },
    }),
    seedWeightEntry({ id: anna07, person: anna, weightG: 73_900, at: '2026-10-07T05:30:00.000Z', localDate: '2026-10-07' }),
    seedWeightEntry({
      id: anna10, person: anna, weightG: 73_640, at: '2026-10-10T05:10:00.000Z', localDate: '2026-10-10',
      from: { origin: 'health_connect', externalKey: 'seed-hc-weight-anna-2' },
    }),
    seedWeightEntry({ id: seedIds.weightEntry.annaGestern, person: anna, weightG: 73_600, at: '2026-10-13T05:15:00.000Z', localDate: seedDays.gestern }),
  ],
};

/**
 * Ein Mittagessen aus einem KI-Foto: Menge und Werte je 100 g in den Einheiten aus Abschnitt 8. Ohne
 * `localDate` von heute; mit `deletedAt` ist der Eintrag seitdem gelöscht.
 */
function photoLunch(options: {
  id: string;
  person: string;
  photoId: string;
  at: string;
  name: string;
  grams: number;
  per100g: Readonly<{ milliKcal: number; proteinMg: number; carbsMg: number; fatMg: number }>;
  localDate?: string;
  deletedAt?: string;
}): SeedRow {
  const factor = options.grams / 100;
  return {
    id: options.id,
    person_id: options.person,
    consumed_at: options.at,
    ...day(options.localDate ?? seedDays.heute),
    meal: 'mittagessen',
    capture_method: 'foto',
    food_ref_type: null,
    food_ref_key: null,
    base_amount: options.grams * 1_000,
    display_unit: 'g',
    display_amount_milli: options.grams * 1_000,
    snapshot_name: options.name,
    snapshot_base_unit: 'g',
    snapshot_reference_amount: 100_000,
    snapshot_milli_kcal: options.per100g.milliKcal,
    snapshot_protein_mg: options.per100g.proteinMg,
    snapshot_carbs_mg: options.per100g.carbsMg,
    snapshot_fat_mg: options.per100g.fatMg,
    snapshot_portions: [],
    snapshot_source: 'ki',
    snapshot_attribution: null,
    total_milli_kcal: options.per100g.milliKcal * factor,
    total_protein_mg: options.per100g.proteinMg * factor,
    total_carbs_mg: options.per100g.carbsMg * factor,
    total_fat_mg: options.per100g.fatMg * factor,
    meal_photo_id: options.photoId,
    ...created(options.at),
    ...(options.deletedAt !== undefined && { updated_at: options.deletedAt, deleted_at: options.deletedAt }),
  };
}

/** Philipps Obstsalat von heute: ein zweites Foto zum Mittagessen, einzeln vom Teilen ausgenommen (#164). */
const privateLunchAt = '2026-10-14T10:50:00.000Z';
/**
 * Philipps verwaistes Foto (#164): gestern zum Mittagessen aufgenommen, sein einziger Eintrag gestern gelöscht.
 * Seit mehr als 24 Stunden mit keinem nicht gelöschten Eintrag verknüpft, setzt der Aufräumjob es beim nächsten
 * Lauf auf Tombstone und löscht seine Dateien.
 */
const orphan = { at: '2026-10-13T10:30:00.000Z', deletedAt: '2026-10-13T10:45:00.000Z' } as const;

/** Ein abgelaufener Fotoentwurf von Philipp: gestern analysiert, seit heute 08:54 UTC nicht mehr bestätigbar. */
const expiredDraft = {
  id: seedIds.photoDraft.philippAbgelaufen,
  createdAt: '2026-10-13T09:00:00.000Z',
  expiresAt: '2026-10-14T08:54:00.000Z',
  /** Ein Bestandteil in Vertragseinheiten (`PhotoDraftComponent`), wie die Analyse ihn lieferte. */
  components: [{ name: 'Nudelsalat', baseUnit: 'g', baseAmount: 250_000, milliKcal: 450_000, proteinMg: 11_000, carbsMg: 55_000, fatMg: 20_000 }] as SeedRow[],
};

/**
 * Ernährung (Spezifikation 2): je Person ein geteiltes Mahlzeitenfoto von heute samt Eintrag, seit #162
 * mit festem Bildschlüssel und im Änderungsprotokoll; die synthetischen Bilder beschreibt der
 * Erweiterungspunkt `mealPhotos` (Fassung 2). Dazu Philipps abgelaufener Fotoentwurf (nur Server) und seit
 * #164 Philipps einzeln vom Teilen ausgenommener Obstsalat von heute sowie sein verwaistes Foto: Dessen
 * einziger Eintrag ist seit gestern gelöscht, steht also nur als Löschmarkierung im Änderungsprotokoll.
 */
const ernaehrung: SeedPart = {
  area: 'ernaehrung',
  entities: [
    ...[
      { id: seedIds.mealPhoto.philippHeute, imageKey: seedImageKeys.mealPhoto.philippHeute, person: philipp, at: '2026-10-14T10:30:00.000Z', shared: true },
      { id: seedIds.mealPhoto.annaHeute, imageKey: seedImageKeys.mealPhoto.annaHeute, person: anna, at: '2026-10-14T10:45:00.000Z', shared: true },
      { id: seedIds.mealPhoto.philippNichtGeteilt, imageKey: seedImageKeys.mealPhoto.philippNichtGeteilt, person: philipp, at: privateLunchAt, shared: false },
      { id: seedIds.mealPhoto.philippVerwaist, imageKey: seedImageKeys.mealPhoto.philippVerwaist, person: philipp, at: orphan.at, shared: true },
    ].map(({ id, imageKey, person, at, shared }) => ({
      table: 'meal_photo',
      entityType: 'meal_photo',
      ownerPersonId: person,
      row: { id, person_id: person, image_key: imageKey, captured_at: at, shared_with_partner: shared, ...created(at) },
    })),
    {
      table: 'photo_draft',
      serverOnly: true,
      row: {
        id: expiredDraft.id,
        person_id: philipp,
        image_key: seedImageKeys.photoDraft.philippAbgelaufen,
        analysis_state: 'analysiert',
        components: expiredDraft.components,
        error_code: null,
        created_at: expiredDraft.createdAt,
        expires_at: expiredDraft.expiresAt,
      },
    },
    {
      table: 'nutrition_entry',
      // Seit #155 beim Sync angemeldet: Die Einträge stehen im Änderungsprotokoll.
      entityType: 'nutrition_entry',
      ownerPersonId: philipp,
      row: photoLunch({
        id: seedIds.nutritionEntry.philippMittag,
        person: philipp,
        photoId: seedIds.mealPhoto.philippHeute,
        at: '2026-10-14T10:30:00.000Z',
        name: 'Linsensuppe',
        grams: 300,
        per100g: { milliKcal: 90_000, proteinMg: 6_000, carbsMg: 12_000, fatMg: 2_000 },
      }),
    },
    {
      table: 'nutrition_entry',
      entityType: 'nutrition_entry',
      ownerPersonId: anna,
      row: photoLunch({
        id: seedIds.nutritionEntry.annaMittag,
        person: anna,
        photoId: seedIds.mealPhoto.annaHeute,
        at: '2026-10-14T10:45:00.000Z',
        name: 'Gemüsecurry mit Reis',
        grams: 350,
        per100g: { milliKcal: 120_000, proteinMg: 4_000, carbsMg: 18_000, fatMg: 3_500 },
      }),
    },
    {
      table: 'nutrition_entry',
      entityType: 'nutrition_entry',
      ownerPersonId: philipp,
      row: photoLunch({
        id: seedIds.nutritionEntry.philippNichtGeteilt,
        person: philipp,
        photoId: seedIds.mealPhoto.philippNichtGeteilt,
        at: privateLunchAt,
        name: 'Obstsalat',
        grams: 150,
        per100g: { milliKcal: 60_000, proteinMg: 700, carbsMg: 13_000, fatMg: 300 },
      }),
    },
    {
      table: 'nutrition_entry',
      entityType: 'nutrition_entry',
      ownerPersonId: philipp,
      row: photoLunch({
        id: seedIds.nutritionEntry.philippVerwaist,
        person: philipp,
        photoId: seedIds.mealPhoto.philippVerwaist,
        at: orphan.at,
        localDate: seedDays.gestern,
        deletedAt: orphan.deletedAt,
        name: 'Nudelauflauf',
        grams: 350,
        per100g: { milliKcal: 150_000, proteinMg: 6_000, carbsMg: 18_000, fatMg: 6_000 },
      }),
    },
  ],
};

/** Tageszielerfüllung von heute samt `+1`-Gutschrift (#105). */
const completion = (person: string, dailyGoalId: string, slot: DailyGoalSlot, baustein: BausteinKey, at: string): SeedEntity[] =>
  seedCompletion({ personId: person, dailyGoalId, localDate: heute, slot, baustein, at });

/** Fundament (#105): Philipps Sporteinheit (Platz 3), Annas Sporteinheit (Platz 2) und Wasserziel (Platz 1). */
const energie: SeedPart = {
  area: 'fundament',
  entities: [
    ...completion(philipp, seedIds.dailyGoal.philippHeute[2], 3, 'sporteinheit', '2026-10-14T05:31:00.000Z'),
    ...completion(anna, seedIds.dailyGoal.annaHeute[1], 2, 'sporteinheit', '2026-10-14T06:16:00.000Z'),
    ...completion(anna, seedIds.dailyGoal.annaHeute[0], 1, 'wasserziel', '2026-10-14T11:30:00.000Z'),
  ],
};

const coupledAt = '2026-10-01T18:30:00.000Z';
const hatchedAt = '2026-10-01T18:40:00.000Z';
/** Anna hat Ernährung kurz nach der Kopplung auf `privat` gestellt. */
const annaPrivateAt = '2026-10-01T18:45:00.000Z';

const sharingLevels: Readonly<Record<Partner, Readonly<Record<AreaKey, PartnerSharingLevel>>>> = {
  philipp: { ernaehrung: 'zusammengefasst', wasser: 'zusammengefasst', sport: 'zusammengefasst', gewicht: 'zusammengefasst' },
  anna: { ernaehrung: 'privat', wasser: 'zusammengefasst', sport: 'zusammengefasst', gewicht: 'zusammengefasst' },
};

/**
 * Fundament (#103, #106): Kopplung samt Mitgliedern und geschlüpfter Insel, Partnerfreigaben und
 * Fotofreigaben. Die Annahme setzte alle Bereiche auf `zusammengefasst` und die Fotos auf `geteilt`.
 * Vor dem Schlüpfen (`hatched: false`, #180) haben die Mitglieder keine Rolle, und die Insel wartet.
 */
const kopplungPart = ({ hatched }: Readonly<{ hatched: boolean }>): SeedPart => {
  // Was sich mit dem Schlüpfen ändert, an einer Stelle.
  const islandState = hatched
    ? { state: 'aktiv', hatched_at: hatchedAt, time_zone: seedClock.timeZone, updated_at: hatchedAt }
    : { state: 'wartet_auf_rollen', hatched_at: null, time_zone: null, updated_at: coupledAt };
  return {
    area: 'fundament',
    entities: [
      {
        table: 'coupling',
        entityType: 'coupling',
        couplingId,
        row: {
          id: couplingId,
          person_low_id: philipp < anna ? philipp : anna,
          person_high_id: philipp < anna ? anna : philipp,
          status: 'aktiv',
          started_at: coupledAt,
          ended_at: null,
          reactivated_at: null,
          ...created(coupledAt),
        },
      },
      ...[
        { id: seedIds.couplingMember.philipp, person: philipp, role: 'bauen', name: 'Philipp' },
        { id: seedIds.couplingMember.anna, person: anna, role: 'natur', name: 'Anna' },
      ].map(({ id, person, role, name }) => ({
        table: 'coupling_member',
        entityType: 'coupling_member',
        couplingId,
        row: {
          id,
          coupling_id: couplingId,
          coupling_status: 'aktiv',
          person_id: person,
          role: hatched ? role : null,
          display_name: name,
          created_at: coupledAt,
          updated_at: islandState.updated_at,
          deleted_at: null,
        },
      })),
      {
        table: 'island',
        entityType: 'island',
        couplingId,
        row: {
          id: seedIds.island.philippAnna,
          coupling_id: couplingId,
          ...islandState,
          created_at: coupledAt,
          deleted_at: null,
        },
      },
      ...(['philipp', 'anna'] as const).flatMap((owner) =>
        AreaKey.options.map((area) => {
          const level = sharingLevels[owner][area];
          const changedAt = level === 'privat' ? annaPrivateAt : coupledAt;
          return {
            table: 'partner_sharing',
            entityType: 'partner_sharing',
            ownerPersonId: seedIds.person[owner],
            row: {
              id: seedIds.partnerSharing[owner][area],
              owner_person_id: seedIds.person[owner],
              coupling_id: couplingId,
              area,
              level,
              created_at: coupledAt,
              updated_at: changedAt,
              deleted_at: null,
            },
          };
        }),
      ),
      ...(['philipp', 'anna'] as const).map((owner) => ({
        table: 'photo_sharing',
        entityType: 'photo_sharing',
        ownerPersonId: seedIds.person[owner],
        row: { id: seedIds.photoSharing[owner], owner_person_id: seedIds.person[owner], coupling_id: couplingId, level: 'geteilt', ...created(coupledAt) },
      })),
    ],
  };
};

/** Zusammenfassung eines Bereichs für den Partner, im Zeitraum von heute (#106), berechnet zu `dataAsOf`. */
function summary(owner: Partner, area: AreaKey, id: string, content: Readonly<Record<string, number | string | null>>, dataAsOf: string = projectedAt): SeedEntity {
  const recipient = seedIds.person[partnerOf(owner)];
  const { from, to } = partnerSummaryBounds(partnerSummaryPeriod(area, heute));
  return {
    table: 'partner_summary',
    entityType: 'partner_summary',
    recipientPersonId: recipient,
    row: {
      id,
      coupling_id: couplingId,
      owner_person_id: seedIds.person[owner],
      recipient_person_id: recipient,
      area,
      period_from: from,
      period_to: to,
      generation: 1,
      content,
      data_as_of: dataAsOf,
      // Wie im Partnercache des Geräts: angelegt und geändert zum Datenstand.
      ...created(dataAsOf),
    },
  };
}

/** Grober Tageszielstand von heute für den Partner, aus den Tageszielerfüllungen des Eigentümers zu `dataAsOf`. */
export function partnerDailyGoalStatusEntity(owner: Partner, stage: PartnerDailyGoalStage, dataAsOf: string = projectedAt): SeedEntity {
  const recipient = seedIds.person[partnerOf(owner)];
  return {
    table: 'partner_daily_goal_status',
    entityType: 'partner_daily_goal_status',
    recipientPersonId: recipient,
    row: {
      id: seedIds.partnerDailyGoalStatus[owner],
      coupling_id: couplingId,
      owner_person_id: seedIds.person[owner],
      recipient_person_id: recipient,
      local_date: heute,
      generation: 1,
      stage,
      data_as_of: dataAsOf,
      ...created(dataAsOf),
    },
  };
}

/** Was Philipp von Anna sieht: Datenstand, Wasserfortschritt und grober Tageszielstand zu diesem Stand. */
export type AnnasProjections = Readonly<{ dataAsOf: string; waterPercent: number; stage: PartnerDailyGoalStage }>;

/** Annas Projektionen zur festen Uhr: 2250 von 2000 ml, also gedeckelt 100 %, zwei erfüllte Tagesziele. */
export const annasProjectionsNow: AnnasProjections = { dataAsOf: projectedAt, waterPercent: 100, stage: 'fast_geschafft' };

/**
 * Annas Zusammenfassungen für Philipp zum Stand `annas`, in der Reihenfolge, in der der Vor-Pull-Schritt
 * sie rechnet (Ernährung ist privat): Wasser nach `annas`, 125 von 120 Minuten, Trend −0,2 kg in 14 Tagen.
 * Sport und Gewicht standen schon um 06:30 UTC so, alle Einträge dazu sind älter.
 */
export const annasSummaries = (annas: AnnasProjections): readonly SeedEntity[] => [
  summary('anna', 'wasser', seedIds.partnerSummary.anna.wasser, { progressPercent: annas.waterPercent }, annas.dataAsOf),
  summary('anna', 'sport', seedIds.partnerSummary.anna.sport, { countedMinutes: 125, weeklyTargetMinutes: 120 }, annas.dataAsOf),
  summary('anna', 'gewicht', seedIds.partnerSummary.anna.gewicht, { changeKg: -0.2, direction: 'sinkend' }, annas.dataAsOf),
];

/**
 * Fundament (#106): Projektionen, wie sie der Vor-Pull-Schritt mit den Projectors aus #181 berechnet hat,
 * Philipps zur festen Uhr. Philipp: zwei Mahlzeitentypen (Frühstück aus `solo`, Mittagessen aus dem Foto),
 * 1250 von 2500 ml, 105 von 150 Sportminuten der Woche, Trend −0,6 kg in 14 Tagen, ein erfülltes
 * Tagesziel. Anna: `annasSummaries` und der Tageszielstand nach `annas`. Annas Tageszielstand ist die letzte
 * Entität, damit ein späterer Vor-Pull-Schritt ihn als nächste Serverversion schreiben kann
 * (`veralteter_partnerstand`, #113).
 */
const projektionenOf = (annas: AnnasProjections): SeedPart => ({
  area: 'fundament',
  entities: [
    summary('philipp', 'ernaehrung', seedIds.partnerSummary.philipp.ernaehrung, { recordedMealCategories: 2 }),
    summary('philipp', 'wasser', seedIds.partnerSummary.philipp.wasser, { progressPercent: 50 }),
    summary('philipp', 'sport', seedIds.partnerSummary.philipp.sport, { countedMinutes: 105, weeklyTargetMinutes: 150 }),
    summary('philipp', 'gewicht', seedIds.partnerSummary.philipp.gewicht, { changeKg: -0.6, direction: 'sinkend' }),
    ...annasSummaries(annas),
    partnerDailyGoalStatusEntity('philipp', 'unterwegs'),
    partnerDailyGoalStatusEntity('anna', annas.stage, annas.dataAsOf),
  ],
});

/** Wer im Energieverlauf Tagesziele erfüllt, mit Wochenplan und Schwellen; auch für den langen Verlauf (#205). */
export const verlaufPersonen: readonly VerlaufPerson[] = [
  { personId: philipp, plan: soloWeeklyPlan, thresholds: philippThresholds, goalsFrom: '2026-10-01T07:05:00.000Z' },
  { personId: anna, plan: annaWeeklyPlan, thresholds: annaThresholds, goalsFrom: '2026-10-01T18:10:00.000Z' },
];

/** Energieverlauf beider seit dem Zielstart (#191): je Tag drei erfüllte Tagesziele samt Bonus. */
const energieverlauf = energieverlaufPart(verlaufPersonen);

/**
 * Beiträge beider Partner in Reihenfolge; Philipps Daten sind die aus `solo`. Vor dem Schlüpfen
 * (`hatched: false`, #180) wartet die Insel auf die Rollen, und kein Mitglied hat eine. Geschlüpft kommen
 * zuletzt der Energieverlauf seit dem Zielstart und die Inhalte der Insel samt Bauten (#184, #191), damit
 * die Positionen davor gleich bleiben. `annas` legt den Stand von Annas Projektionen fest (#113), `builds`
 * die Bauten auf der Insel, `visits` die Besucher mit Wunsch (#202).
 */
const partnerParts = ({
  hatched,
  annas,
  builds = gekoppeltBauten,
  visits = gekoppeltBesuche,
}: Readonly<{ hatched: boolean; annas: AnnasProjections; builds?: readonly SeedBuild[]; visits?: readonly SeedVisit[] }>): readonly SeedPart[] => [
  ...philippParts, annaPerson, annaZiele, tracker, ernaehrung, energie, kopplungPart({ hatched }), projektionenOf(annas),
  ...(hatched ? [energieverlauf, geschluepftePart(hatchedAt, builds, visits)] : []),
];

/** Beiträge des Szenarios, Annas Projektionen zu einem früheren Stand (#113). */
export const gekoppeltPartsWith = (annas: AnnasProjections): readonly SeedPart[] => partnerParts({ hatched: true, annas });

/** Beiträge von `gekoppelt` mit anderen Bauten auf der Insel, etwa `haelfte-voll` (#191). */
export const gekoppeltPartsBuilt = (builds: readonly SeedBuild[]): readonly SeedPart[] => partnerParts({ hatched: true, annas: annasProjectionsNow, builds });

/** Beiträge von `gekoppelt` mit anderen Besuchern auf der Insel, etwa `ereignisse-voll` (#202). */
export const gekoppeltPartsVisited = (visits: readonly SeedVisit[]): readonly SeedPart[] => partnerParts({ hatched: true, annas: annasProjectionsNow, visits });

/** Philipp hat die Benachrichtigungseinstellung nach der Kopplung gespeichert. */
const notificationSettingSavedAt = '2026-10-01T18:50:00.000Z';

/**
 * Partner & Benachrichtigungen (#132): Philipps Benachrichtigungseinstellung ohne Gewicht in den
 * Check-ins, sonst der Standard. Heute ist sein Wiegetag; der Check-in-Planer erinnert ihn trotzdem
 * nicht daran. Anna hat nichts gespeichert, für sie gilt der Standard.
 */
const benachrichtigungen: SeedPart = {
  area: 'partner',
  entities: [
    {
      table: 'notification_setting',
      entityType: 'notification_setting',
      ownerPersonId: philipp,
      row: {
        id: notificationSettingId(EntityId.parse(philipp)),
        person_id: philipp,
        midday_enabled: defaultNotificationSetting.middayEnabled,
        midday_time: defaultNotificationSetting.middayTime,
        evening_enabled: defaultNotificationSetting.eveningEnabled,
        evening_time: defaultNotificationSetting.eveningTime,
        tracker_ernaehrung: true,
        tracker_wasser: true,
        tracker_sport: true,
        tracker_gewicht: false,
        partner_push_enabled: defaultNotificationSetting.partnerPushEnabled,
        ...created(notificationSettingSavedAt),
      },
    },
  ],
};

/**
 * Partner & Benachrichtigungen (#123): Philipp hat Anna heute schon dreimal angefeuert, jede mit Push. Im
 * Sheet steht deshalb „Weitere Anfeuerungen sieht Anna in der App, ohne Push.“ Die Pushes sind zugestellt;
 * Intents und Zustellversuche sind reine Servertechnik und gehören nicht in den Seed.
 */
const anfeuerungen: SeedPart = {
  area: 'partner',
  entities: (
    [
      ['du_schaffst_das', '2026-10-14T06:15:00.000Z'],
      ['ich_denk_an_dich', '2026-10-14T08:40:00.000Z'],
      ['stark_heute', '2026-10-14T11:05:00.000Z'],
    ] as const
  ).map(([messageKey, at], index) => ({
    table: 'encouragement',
    entityType: 'encouragement',
    couplingId,
    row: {
      id: seedIds.encouragement.philippHeute[index]!,
      coupling_id: couplingId,
      sender_person_id: philipp,
      recipient_person_id: anna,
      message_key: messageKey,
      sent_at: at,
      local_date: seedDays.heute,
      time_zone: seedClock.timeZone,
      utc_offset_minutes: seedUtcOffsetMinutes,
      push_status: 'zugestellt',
      thanked_at: null,
      ...created(at),
    },
  })),
};

/**
 * Beiträge von `gekoppelt` ohne die aktive Challenge; Benachrichtigungseinstellung und Anfeuerungen zuletzt,
 * damit die Positionen davor gleich bleiben. Auf ihnen bauen die Szenarien auf, in denen keine Challenge läuft,
 * etwa ein offener Vorschlag (#210).
 */
export const gekoppeltOhneChallengeParts: readonly SeedPart[] = [...gekoppeltPartsWith(annasProjectionsNow), benachrichtigungen, anfeuerungen];

/**
 * Die aktive Challenge „Gut getrunken“ (Spezifikation 4, Abschnitt 13; #211), wie im Design-System, Annahme 2:
 * Philipp hat sie am Freitagabend vorgeschlagen, Anna am Samstag um 10:00 Uhr angenommen. Beide planen jeden Tag
 * das Wasserziel, der Anteil ist je 6. Seitdem zählen Philipps Wasserziele von Samstag bis Dienstag (4 von 6) und
 * Annas von Samstag bis heute (5 von 6): gemeinsam „gut unterwegs“, Ende am Samstag um 10:00 Uhr.
 */
export const gekoppeltChallenge: SeedChallenge = {
  id: seedIds.challenge.gutGetrunken,
  templateKey: 'gut_getrunken',
  proposedAt: '2026-10-09T18:00:00.000Z',
  startedAt: '2026-10-10T08:00:00.000Z',
  required: { philipp: 6, anna: 6 },
};

/**
 * Partner & Benachrichtigungen (#126): Anna hat Philipp heute um 11:30 Uhr angefeuert, noch unbedankt. Auf Philipps
 * „Heute“ steht deshalb „Anna feuert dich an“, in „Wir“ die Anfeuerung mit „Danke ❤️“.
 */
const annasAnfeuerung: SeedPart = {
  area: 'partner',
  entities: [
    {
      table: 'encouragement',
      entityType: 'encouragement',
      couplingId,
      row: {
        id: seedIds.encouragement.annaHeute,
        coupling_id: couplingId,
        sender_person_id: anna,
        recipient_person_id: philipp,
        message_key: 'gemeinsam_fuer_momo',
        sent_at: '2026-10-14T09:30:00.000Z',
        local_date: seedDays.heute,
        time_zone: seedClock.timeZone,
        utc_offset_minutes: seedUtcOffsetMinutes,
        push_status: 'zugestellt',
        thanked_at: null,
        ...created('2026-10-14T09:30:00.000Z'),
      },
    },
  ],
};

/**
 * Der antwortbedürftige Vorgang (Spezifikation 0, Abschnitt 12; Spezifikation 4, Abschnitt 13; #198): Anna hat Philipp
 * heute um 10:20 Uhr ihren Seestern aus einem früheren Besucherwunsch geschenkt. Bis Philipp entscheidet, liegt er
 * vorgemerkt in Annas Lager; Philipp sieht die Karte auf „Wir“ und das Geschenk oben in seinem Lager. Den Push an
 * Philipp legt `gekoppeltState` auf den Server, wie der Antrag ihn anlegt (`decoGiftIntent`).
 */
export const decoGift = {
  actionId: seedIds.sharedAction.dekoGeschenk,
  islandObjectId: seedIds.decoObject.annasSeestern,
  decoKey: 'seestern',
  requestedAt: '2026-10-14T08:20:00.000Z',
} as const;

const dekoGeschenk: SeedPart = {
  area: 'spiel',
  entities: [
    {
      table: 'island_object',
      entityType: 'island_object',
      couplingId,
      row: {
        id: decoGift.islandObjectId,
        island_id: seedIds.island.philippAnna,
        coupling_id: couplingId,
        owner_person_id: anna,
        catalog_key: decoGift.decoKey,
        origin: 'besucher',
        level: 1,
        field_id: null,
        ...created('2026-10-12T17:45:00.000Z'),
      },
    },
    {
      table: 'shared_action',
      entityType: 'shared_action',
      couplingId,
      row: {
        id: decoGift.actionId,
        coupling_id: couplingId,
        kind: 'deko_schenken',
        requester_person_id: anna,
        payload: { islandObjectId: decoGift.islandObjectId, decoKey: decoGift.decoKey },
        status: 'offen',
        decided_at: null,
        ...created(decoGift.requestedAt),
      },
    },
  ],
};

/** Der Intent `deko_geschenk` an Philipp, wie der Antrag des Geschenks ihn anlegt (nur Server). */
export const decoGiftIntent: SeedRow = {
  intent_id: notificationIntentId({ sourceEventId: EntityId.parse(decoGift.actionId), recipientPersonId: EntityId.parse(philipp), type: 'deko_geschenk' }),
  source_event_id: decoGift.actionId,
  recipient_person_id: philipp,
  type: 'deko_geschenk',
  message_key: 'deko_geschenk',
  payload: { actionId: decoGift.actionId, decoKey: decoGift.decoKey, senderDisplayName: 'Anna' },
  status: 'offen',
  created_at: decoGift.requestedAt,
  status_changed_at: decoGift.requestedAt,
};

/**
 * Beiträge des Szenarios `gekoppelt`; die aktive Challenge, Annas Anfeuerung und ihr Deko-Geschenk zuletzt, damit die
 * Positionen davor gleich bleiben.
 */
export const gekoppeltParts: readonly SeedPart[] = [
  ...gekoppeltOhneChallengeParts,
  runningChallengePart(gekoppeltChallenge, completionsOf(gekoppeltOhneChallengeParts), seedClock.instant),
  annasAnfeuerung,
  dekoGeschenk,
];

/** Dieselben Beiträge vor dem Schlüpfen; Spezifikation 4 ergänzt darauf die offene Rollenwahl (`rollenwahl-offen`). */
export const vorDemSchluepfenParts = partnerParts({ hatched: false, annas: annasProjectionsNow });

/** Erweiterungspunkte beider Partner-Szenarien; die Fotos gelten im Ausgangszustand. */
export const gekoppeltExtensions = SeedExtensions.parse({
  // Fassung 2 (#162): Bilddaten als synthetische Farbflächen, dazu der abgelaufene Fotoentwurf.
  mealPhotos: {
    version: 2,
    photos: [
      {
        id: seedIds.mealPhoto.philippHeute, account: 'philipp', nutritionEntryId: seedIds.nutritionEntry.philippMittag, visibleTo: ['anna'],
        imageKey: seedImageKeys.mealPhoto.philippHeute, image: { width: 1_280, height: 960, rgb: [196, 120, 52] },
      },
      {
        id: seedIds.mealPhoto.annaHeute, account: 'anna', nutritionEntryId: seedIds.nutritionEntry.annaMittag, visibleTo: ['philipp'],
        imageKey: seedImageKeys.mealPhoto.annaHeute, image: { width: 960, height: 1_280, rgb: [214, 168, 40] },
      },
      // Seit #164: Philipps einzeln vom Teilen ausgenommenes Foto und sein verwaistes Foto sieht nur er. Kleiner als
      // die übrigen, damit jedes Seeden schnell bleibt; die Vorschau hat ohnehin nur 400 px.
      {
        id: seedIds.mealPhoto.philippNichtGeteilt, account: 'philipp', nutritionEntryId: seedIds.nutritionEntry.philippNichtGeteilt, visibleTo: [],
        imageKey: seedImageKeys.mealPhoto.philippNichtGeteilt, image: { width: 640, height: 640, rgb: [220, 90, 110] },
      },
      {
        id: seedIds.mealPhoto.philippVerwaist, account: 'philipp', nutritionEntryId: seedIds.nutritionEntry.philippVerwaist, visibleTo: [],
        imageKey: seedImageKeys.mealPhoto.philippVerwaist, image: { width: 640, height: 480, rgb: [150, 110, 60] },
      },
    ],
    expiredDrafts: [
      { id: expiredDraft.id, account: 'philipp', imageKey: seedImageKeys.photoDraft.philippAbgelaufen, image: { width: 1_280, height: 960, rgb: [232, 200, 150] } },
    ],
  },
  // Fassung 2 (#198): Annas offenes Geschenk ihres Seesterns an Philipp.
  decoGift: { version: 2, state: 'offen', actionId: decoGift.actionId, from: 'anna', to: 'philipp', islandObjectId: decoGift.islandObjectId, decoKey: decoGift.decoKey },
});

/** Hängt den Intent des Deko-Geschenks an die Intents auf dem Server an (#198). */
export const withDecoGiftIntent = (state: SeedState): SeedState => ({
  ...state,
  server: { ...state.server, notification_intent: [...(state.server.notification_intent ?? []), decoGiftIntent] },
});

/**
 * Erweiterungspunkte der Szenarien, die auf `gekoppelt` ohne Annas Deko-Geschenk aufbauen, etwa mit anderen Bauten
 * oder ohne aktive Challenge: Für sie bleibt das Geschenk reserviert (Fassung 1), seine ID also frei.
 */
export const gekoppeltExtensionsOhneGeschenk = SeedExtensions.parse({
  mealPhotos: gekoppeltExtensions.mealPhotos,
  decoGift: { version: 1, state: 'reserviert', actionId: decoGift.actionId, from: 'anna', to: 'philipp' },
});

/** Ausgangszustand von `gekoppelt` und `nach_entkopplung`: beide Geräte auf dem Stand des Servers. */
export const gekoppeltState = withDecoGiftIntent(
  buildSeedState({
    parts: gekoppeltParts,
    createdAt: seedClock.instant,
    devices: {
      [seedInstallations.philippIphone.key]: { personId: philipp, cursor: 'latest' },
      [seedInstallations.annaAndroid.key]: { personId: anna, cursor: 'latest' },
    },
  }),
);

export const gekoppeltManifest = SeedManifest.parse({
  formatVersion: 1,
  scenario: 'gekoppelt',
  // Revision 19: Annas offenes Deko-Geschenk an Philipp mit Intent, Erweiterungspunkt `decoGift` in Fassung 2 (#198).
  // Revision 18: Annas unbedankte Anfeuerung an Philipp von heute (#126).
  // Revision 17: Level-Freischaltungen der Rolle Natur für Level 2 und 3 (Tulpenbeet, Buchskugel; #217).
  // Revision 16: aktive Challenge „Gut getrunken“, gemeinsam „gut unterwegs“ (#211).
  // Revision 15: Level-Freischaltungen der erreichten Level 2 und 3 (Gartenzaun, Kistenstapel; #214).
  // Revision 14: Philipps Ernährung am Vortag aus `solo`; Zusammenfassung `ernaehrung` aus dem Projector (#167).
  // Revision 13: Philipps einzeln vom Teilen ausgenommenes Foto von heute und sein verwaistes Foto (#164).
  // Revision 12: Tracker-Daten der Partner-Szenarien mit Importen, Ersetzung und Ausblendung; Zusammenfassungen der Projectors (#181).
  // Revision 11: je ein Besucher mit Wunsch von heute für Philipp und Anna (#202).
  // Revision 10: Philipps drei Anfeuerungen an Anna von heute (#123).
  // Revision 9: Philipps Benachrichtigungseinstellung ohne Gewicht (#132).
  // Revision 8: Energieverlauf seit dem Zielstart und Bauten (#191): Level 3, Philipp mit 23 Energie.
  // Revision 7: Inhalte der geschlüpften Insel seit #184 (Felder, Start-Baupläne, Projekt 1, Ereignis, Fortschritt).
  // Revision 6: Mahlzeitenfotos seit #162 im Änderungsprotokoll, mit Bilddaten und abgelaufenem Fotoentwurf.
  // Revision 5: Sporteinträge seit #173 im Änderungsprotokoll, dazu Philipps Sportwoche aus `solo`.
  // Revision 4: Gewichtseinträge seit #175 im Änderungsprotokoll, heute ist Philipps Wiegetag.
  // Revision 3: Ernährungseinträge seit #155 im Änderungsprotokoll, dazu Philipps Frühstück aus `solo`;
  // Revision 2: Wassereinträge seit #171.
  revision: 19,
  clock: seedClock,
  localDates: seedDays,
  catalogVersion: null,
  accounts: [seedAccounts.philipp, seedAccounts.anna],
  installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
  initial: gekoppeltState,
  // Ein Sync ändert nichts: Beide Geräte sind auf dem Stand, und die Projektionen sind zur festen Uhr frisch.
  steps: [
    { type: 'sync', installation: seedInstallations.philippIphone.key },
    { type: 'sync', installation: seedInstallations.annaAndroid.key },
  ],
  target: gekoppeltState,
  extensions: gekoppeltExtensions,
});

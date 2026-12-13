import type { Clock } from '@abnehm/clock';
import { EntityId, Instant, LocalDate, localDateAfter, type Weekday } from '@abnehm/contracts/base';
import { planChangeDays } from '@abnehm/contracts/daily-goals';
import type { ContractError } from '@abnehm/contracts/errors';
import { calculateGoals, type GoalCalculatorResult, type GoalInputError } from '@abnehm/contracts/goal-calculator';
import {
  AcceptBudgetSuggestion,
  CreateGoalVersion,
  CreateWeeklyPlanVersion,
  goalVersionId,
  goalVersionOf,
  planVersionKey,
  weeklyPlanVersionId,
  type WeeklyPlanDays,
} from '@abnehm/contracts/plan';
import type { WeightRecorder, WeightTrendReader } from '@abnehm/contracts/ports';

import type { DailyGoalPersistence, MissingDaysHook } from '../daily-goals';
import type { LocalDatabase, ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson, requireOwnPerson } from '../local-db/person-header';
import type { Refresh, Source } from '../shell/followed-source';
import { updateOwnPerson, type SyncWriter } from '../sync';
import { createBudgetSuggestions, type BudgetSuggestionCheck, type BudgetSuggestionReaders, type BudgetSuggestionView } from './budget-suggestion';
import { createDailyGoalMaterialization } from './daily-goals';
import { calculatorInput, goalDraftOf, keptSuggestedBudget, personFieldsOf, previewGoals, sameFields, type GoalDraft } from './goal-draft';
import type { GoalRecalculation } from './goal-recalculation';
import { createGoalWeightReached, type GoalReachedView, type GoalWeightReachedCheck } from './goal-weight-reached';
import { goalSettingsSource, readGoalVersionsAround, upcomingGoalOf, type GoalSettingsState, type GoalVersionField } from './goal-settings';
import { goalVersionEntity, weeklyPlanVersionEntity } from './plan-entities';
import { hasGoalVersion, readGoalVersionOn, readWeeklyPlanOn, writeGoalVersion, writeWeeklyPlan, type GoalVersionValues, type StoredGoalVersion } from './plan-repository';
import { createPlanToday, type DailyGoalEvaluator, type PlanToday } from './today-contributions';
import { freeWeeklyPlan, standardWeeklyPlan, type WeekChoice, type WeekChoiceError, type WeeklyPlanDayError, type WeeklyPlanInput } from './weekly-plan';
import { readWeeklyPlansAround, weeklyPlanSettingsSource, type WeeklyPlanSettingsState } from './weekly-plan-settings';

export type PlanDependencies = Readonly<{
  /** Die geöffnete Kontodatenbank; jeder Befehl schreibt in genau einer Transaktion darin. */
  database: LocalDatabase;
  /** Zeitpunkt und lokaler Tag des Speicherns in der Zone des Geräts. */
  clock: Clock;
  /** Schreibt Person-Upsert und Fachbefehle in der Transaktion des Befehls. */
  writer: SyncWriter;
  /** Persistenzdienst der Tagesziele; neue Fassungen melden ihre Tage in derselben Transaktion. */
  persistence: Pick<DailyGoalPersistence, 'reevaluateDailyGoals'>;
  /** Port aus Spezifikation 3: legt das Startgewicht in seiner eigenen Transaktion an. */
  weightRecorder: WeightRecorder;
  newId: () => EntityId;
}>;

/** Der lokale Onboarding-Entwurf bei „Plan speichern“ in Schritt 8. */
export type InitialPlanDraft = GoalDraft &
  WeekChoice &
  Readonly<{
    /** In Schritt 3 einmal erzeugt; jedes erneute Speichern trifft dasselbe Startgewicht. */
    startWeightEntryId: EntityId;
  }>;

export type InitialPlanResult =
  | Readonly<{ type: 'gespeichert'; validFrom: LocalDate; goalVersionId: EntityId; weeklyPlanVersionId: EntityId }>
  /** Der Entwurf verletzt eine Eingabegrenze oder die Wahl der Wochentage; geschrieben wurde nichts. */
  | Readonly<{ type: 'ungueltig'; errors: (GoalInputError | WeekChoiceError)[] }>
  /** Der `WeightRecorder` hat das Startgewicht abgelehnt; geschrieben wurde nichts weiter. */
  | Readonly<{ type: 'startgewicht_abgelehnt'; error: ContractError }>;

export type GoalChangeResult =
  | Readonly<{ type: 'gespeichert'; validFrom: LocalDate; goalVersionId: EntityId }>
  /** Diese Werte gelten ab morgen ohnehin; es entstand keine Fassung. */
  | Readonly<{ type: 'unveraendert'; validFrom: LocalDate }>
  /** Der Entwurf verletzt eine Eingabegrenze; geschrieben wurde nichts. */
  | Readonly<{ type: 'ungueltig'; errors: GoalInputError[] }>;

export type GoalRecalculationResult =
  | GoalChangeResult
  /** Der `WeightRecorder` hat das Gewicht abgelehnt; geschrieben wurde nichts weiter. */
  | Readonly<{ type: 'gewicht_abgelehnt'; error: ContractError }>;

export type BudgetSuggestionDecision =
  | Readonly<{ type: 'angenommen'; validFrom: LocalDate; goalVersionId: EntityId }>
  | Readonly<{ type: 'abgelehnt' }>
  /** Der Vorschlag ist schon entschieden, überholt oder unbekannt; es gibt nichts mehr zu entscheiden. */
  | Readonly<{ type: 'nicht_offen' }>;

export type HoldWeightResult =
  | Extract<GoalChangeResult, { type: 'gespeichert' | 'unveraendert' }>
  /** Es gibt keine offene Feier, etwa weil die Person schon gewählt hat; es entstand keine Fassung. */
  | Readonly<{ type: 'nicht_offen' }>;

export type WeeklyPlanChangeResult =
  | Readonly<{ type: 'gespeichert'; validFrom: LocalDate; weeklyPlanVersionId: EntityId }>
  | Readonly<{ type: 'unveraendert'; validFrom: LocalDate }>
  | Readonly<{ type: 'ungueltig'; errors: WeeklyPlanDayError[] }>;

/**
 * Einstellungsansicht (Spezifikation 1, Abschnitt 10): je Art die heute gültige Fassung und eine
 * bevorstehende „ab morgen“ samt den Werten, die sich ändern. Ändert sie nichts, gibt es keine.
 */
export type PlanSettings = Readonly<{
  today: LocalDate;
  goal: Readonly<{
    current: GoalVersionValues | null;
    upcoming: Readonly<{ version: GoalVersionValues; changed: readonly GoalVersionField[] }> | null;
  }>;
  weeklyPlan: Readonly<{
    current: Readonly<{ validFrom: LocalDate; days: WeeklyPlanDays }> | null;
    upcoming: Readonly<{ validFrom: LocalDate; days: WeeklyPlanDays; changedWeekdays: readonly Weekday[] }> | null;
  }>;
}>;

export type Plan = Readonly<{
  /** Reine Vorschau über den Zielrechner mit dem Alter am heutigen Tag; schreibt nichts. */
  preview(draft: GoalDraft): GoalCalculatorResult;
  /**
   * Erstplan speichern (Onboarding-Schritt 8): erst das Startgewicht über den `WeightRecorder`, dann in
   * einer lokalen Transaktion samt Outbox die Personenfelder, die Zielversion und die Wochenplanversion ab
   * heute sowie die Meldung der Tage bis heute + 13 mit `planaenderung`. Der Onboarding-Stand bleibt
   * `begonnen`. Gilt heute schon ein Plan, etwa nach „Zurück“, legt erneutes Speichern wie jede spätere
   * Änderung nur geänderte Fassungen ab morgen an; die heutigen Tagesziele behalten die Werte des ersten
   * Speicherns ([Entscheidung in #134](https://github.com/Yggras/abnehm-app/issues/134#issuecomment-6976513509)).
   */
  saveInitialPlan(draft: InitialPlanDraft): Promise<InitialPlanResult>;
  /**
   * Ob heute schon Zielversion und Wochenplanversion der eigenen Person gelten. Dann legt „Erstplan
   * speichern“ nur geänderte Fassungen ab morgen an; Onboarding-Schritt 8 sagt das vorher (#144).
   */
  hasPlanToday(): boolean;
  /**
   * Ob die eigene Person schon eine Zielversion hat, gleich ab welchem Tag, etwa von einem anderen Gerät per
   * Pull. Dann setzt das Onboarding bei Schritt 9 fort (Spezifikation 1, Abschnitt 9). Ohne Person `false`.
   */
  hasGoalVersion(): boolean;
  /**
   * Ziele ändern (Spezifikation 1, Abschnitte 4 und 10): eine vollständige Zielversion ab morgen mit
   * denselben Prüfungen wie beim Erstplan, in einer lokalen Transaktion samt `createGoalVersion` und der
   * Meldung der Tage von morgen bis heute + 13 mit `planaenderung`. Eine weitere Änderung am selben Tag
   * ersetzt die noch nicht wirksame Fassung. Gleichen die Werte der ab morgen ohnehin gültigen Fassung,
   * entsteht nichts. Nennt der Entwurf als manuelles Budget genau das Budget einer Fassung aus einem
   * angenommenen Budgetvorschlag, bleibt es samt Herkunft erhalten. Personenfelder schreibt der Befehl nicht.
   */
  changeGoals(draft: GoalDraft): GoalChangeResult;
  /**
   * Neuberechnung übernehmen (Spezifikation 1, Abschnitt 10; #148), mit einem Entwurf aus
   * `GoalSettings.recalculation`. Nennt sie einen Gewichtseintrag, legt der `WeightRecorder` ihn zuerst
   * in eigener Transaktion an, mit Messzeitpunkt „jetzt“; dieselbe `entryId` trifft beim Wiederholen
   * denselben Eintrag. Danach schreibt eine lokale Transaktion die geänderten Personenfelder
   * (Berechnungsgeschlecht, Geburtsdatum, Größe, Aktivitätsstufe, Sicherheitsangaben) als Person-Upsert und
   * legt die Zielversion ab morgen an wie „Ziele ändern“. Ein ungültiger Entwurf schreibt nichts, auch kein Gewicht.
   */
  recalculateGoals(recalculation: GoalRecalculation): Promise<GoalRecalculationResult>;
  /**
   * Wochenplan ändern (Spezifikation 1, Abschnitte 4 und 10): jeder Wochentag frei mit drei verschiedenen
   * Bausteinen, mehrere oder keine Wiegetage. Gültig ab morgen, sonst wie „Ziele ändern“.
   */
  changeWeeklyPlan(days: WeeklyPlanInput): WeeklyPlanChangeResult;
  /** Einstellungsansicht der eigenen Person für die Seiten „Ziele“ und „Wochenplan“. */
  settings(): PlanSettings;
  /**
   * Lesemodell der Einstellungsseite „Ziele“ (Spezifikation 1, Abschnitt 10; #147): heute gültige Fassung
   * mit Herleitung, Prognose und Grund des Haltemodus, eine bevorstehende „ab morgen“, der Ausgangsentwurf
   * für `changeGoals` und dessen Vorschau. Das Basisgewicht der Prognose liest es über den
   * `WeightTrendReader` aus Spezifikation 3; neu gelesen wird bei jedem Commit und auf Anstoß von `refresh`.
   */
  goalSettings(weightTrendReader: Pick<WeightTrendReader, 'latest'>, refresh: Refresh): Source<GoalSettingsState>;
  /**
   * Lesemodell der Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitt 10; #149): heute gültiger
   * Wochenplan, eine bevorstehende Fassung „ab morgen“, der Ausgangsentwurf für `changeWeeklyPlan` und die
   * Live-Prüfung samt Schwelle der Sporteinheit. Neu gelesen wird bei jedem Commit und auf Anstoß von `refresh`.
   */
  weeklyPlanSettings(refresh: Refresh): Source<WeeklyPlanSettingsState>;
  /**
   * Tagesziele sicherstellen (Spezifikation 1, Abschnitt 5), bei jedem Auslöser: App-Start, Rückkehr in
   * den Vordergrund und lokaler Tageswechsel bei geöffneter App. In einer lokalen Transaktion legt es
   * heute und die fehlenden Tage der letzten 7 lokalen Tage an, nie vor dem ersten `valid_from`, und
   * meldet jeden materialisierten Tag des Fensters mit abgelaufenem `dayEndsAt` mit `tagesabschluss` an
   * `reevaluateDailyGoals`. Ohne eigene Person tut es nichts.
   */
  ensureDailyGoals(): void;
  /**
   * Materialisierung für den Haken fehlender Tage am Persistenzdienst; der Composition Root meldet sie
   * mit `registerMissingDaysHook` an. Ein Eintrag für einen fehlenden Tag im Nachholfenster legt den Tag
   * dann in derselben Transaktion an, bevor der Dienst ihn auswertet.
   */
  materializeMissingDays: MissingDaysHook;
  /**
   * Budgetvorschlag prüfen (Spezifikation 1, Abschnitt 7), beim App-Start und bei jeder Rückkehr in den
   * Vordergrund, höchstens einmal je lokalem Tag. Nach drei Wochen mit genügend Gewichtsdaten legt es einen
   * offenen Vorschlag an, das Budget um 150 kcal zu senken oder anzuheben, wenn der Gewichtstrend der letzten
   * 21 Tage bis gestern deutlich vom gewählten Tempo abweicht. Gewichtstrend
   * und Tagesaufnahme liest es nur über die Ports aus den Spezifikationen 2 und 3. Der Vorschlag entsteht
   * samt Upsert in einer lokalen Transaktion; ohne eigene Person tut es nichts.
   */
  checkBudgetSuggestion(readers: BudgetSuggestionReaders): Promise<BudgetSuggestionCheck>;
  /** Lesemodell des Sheets `plan.budget_suggestion` (Spezifikation 1, Abschnitt 7; #151). */
  budgetSuggestion(suggestionId: EntityId): BudgetSuggestionView;
  /**
   * Budgetvorschlag entscheiden (Spezifikation 1, Abschnitt 7; #151), nur für einen offenen Vorschlag.
   * „Annehmen“ legt in einer lokalen Transaktion eine Zielversion ab morgen an: die ab morgen ohnehin
   * gültige Fassung mit dem vorgeschlagenen Budget und der Herkunft `budgetvorschlag`. Den Vorschlag setzt
   * es auf `angenommen`, sendet beides als Fachbefehl `acceptBudgetSuggestion` und meldet die Tage von
   * morgen bis heute + 13 mit `planaenderung`. Passt der Vorschlag nicht zu dieser Fassung, etwa weil ab
   * morgen der Haltemodus gilt, ist er überholt. „Ablehnen“ setzt `abgelehnt` als Upsert.
   */
  decideBudgetSuggestion(suggestionId: EntityId, decision: 'annehmen' | 'ablehnen'): BudgetSuggestionDecision;
  /**
   * Zielgewicht erreicht prüfen (Spezifikation 1, Abschnitt 8; #152), beim App-Start, im Vordergrund und nach
   * jeder gemeldeten Gewichtsänderung. Gilt heute eine Zielversion mit Defizit und liegt der Trend aus
   * `WeightTrendReader.latest` (ab drei Tagesgewichten) auf oder unter ihrem Zielgewicht, markiert es dieses
   * beim ersten Erkennen an der Person (`goal_weight_reached_g`, `goal_weight_reached_at`) samt Person-Upsert
   * in einer lokalen Transaktion. Weitere Folgen hat das nicht. Wiederholen ist folgenlos; ohne eigene
   * Person tut es nichts.
   */
  checkGoalWeightReached(weightTrendReader: Pick<WeightTrendReader, 'latest'>): Promise<GoalWeightReachedCheck>;
  /**
   * Lesemodell der Feier `plan.goal_reached` (#152): offen, solange die Markierung dem heutigen Zielgewicht
   * entspricht und keine spätere Zielversion den Haltemodus oder ein anderes Zielgewicht gewählt hat.
   */
  goalReached(): GoalReachedView;
  /**
   * „Gewicht halten“ aus der offenen Feier (#152): eine Zielversion ab morgen mit Haltemodus (Grund
   * `gewaehlt`), sonst die Werte der ab morgen ohnehin gültigen Fassung, wie „Ziele ändern“ samt
   * `createGoalVersion` und der Meldung der Tage mit `planaenderung`. Ohne offene Feier entsteht nichts.
   */
  holdWeight(): HoldWeightResult;
  /**
   * „Heute“-Beiträge `momo.daily_goals` und `nutrition.budget` (Spezifikation 1, Abschnitt 6). Sie werten
   * mit derselben Registry aus wie der Persistenzdienst der Tagesziele.
   */
  today(dailyGoals: DailyGoalEvaluator): PlanToday;
}>;

/**
 * Befehle und Abfragen des Plan-Moduls (Spezifikation 1, Abschnitt 1) über der Datenbank eines Kontos;
 * die Abfrage des gültigen Plans ist `planReaderOf`. Uhr, Zeitzone, lokale Transaktion und Outbox kommen
 * über die Ports des Fundaments; Tabellen anderer Bereiche liest und schreibt es nicht.
 */
export function createPlan(dependencies: PlanDependencies): Plan {
  const { database, clock, writer, persistence, weightRecorder, newId } = dependencies;
  const dailyGoals = createDailyGoalMaterialization({ clock, writer, persistence });
  const budgetSuggestions = createBudgetSuggestions({ database, clock, writer });
  const goalWeight = createGoalWeightReached({ database, clock, writer });

  return {
    preview: (draft) => previewGoals(draft, readClock().today),

    async saveInitialPlan(draft) {
      // Eine Ablesung für Messzeitpunkt, Tag und Zeitstempel, damit alles zum selben Moment gehört.
      const { today, tomorrow, at } = readClock();
      const { personId, validFrom, inForce } = database.read((tx) => {
        const own = EntityId.parse(requireOwnPerson(tx).id);
        const from = hasPlanOn(tx, own, today) ? tomorrow : today;
        return { personId: own, validFrom: from, inForce: readGoalVersionOn(tx, own, from) };
      });
      const goal = goalVersionFor(draft, validFrom, inForce);
      const week = standardWeeklyPlan(draft);
      const errors = [...(goal.type === 'ungueltig' ? goal.errors : []), ...(week.type === 'ungueltig' ? week.errors : [])];
      if (goal.type === 'ungueltig' || week.type === 'ungueltig') return { type: 'ungueltig', errors };
      const weeklyPlan = CreateWeeklyPlanVersion.parse({ validFrom, days: week.days });

      const recorded = await weightRecorder.recordManualWeight({ entryId: draft.startWeightEntryId, personId, weightG: draft.weightG, measuredAt: at });
      if (recorded.type === 'contract_error') return { type: 'startgewicht_abgelehnt', error: recorded.error };

      database.transaction((tx) => {
        updateOwnPerson(tx, writer, personFieldsOf(draft), at);
        const goalSaved = saveGoalVersion(tx, personId, goal.version, at);
        const weeklyPlanSaved = saveWeeklyPlan(tx, personId, weeklyPlan, at);
        // „Erstplan speichern“ ist ein Auslöser: Die heutigen Tagesziele entstehen mit den Fassungen und
        // werden sofort ausgewertet, sodass ein Startgewicht am Wiegetag „Gewogen“ erfüllt. Wie jeder
        // Auslöser holt er fehlende Tage nach und meldet abgelaufene mit `tagesabschluss` (#131). Die
        // Tage ab `validFrom` meldet die Planänderung.
        dailyGoals.ensure(tx, personId, { reportCreatedOpenDays: false });
        if (goalSaved || weeklyPlanSaved) persistence.reevaluateDailyGoals(tx, personId, planChangeDays(validFrom, today), 'planaenderung');
      });
      return {
        type: 'gespeichert',
        validFrom,
        goalVersionId: goalVersionId(personId, validFrom),
        weeklyPlanVersionId: weeklyPlanVersionId(personId, validFrom),
      };
    },

    hasPlanToday() {
      const { today } = readClock();
      return database.read((tx) => {
        const own = readOwnPerson(tx);
        return own !== undefined && hasPlanOn(tx, EntityId.parse(own.id), today);
      });
    },

    hasGoalVersion() {
      return database.read((tx) => {
        const own = readOwnPerson(tx);
        return own !== undefined && hasGoalVersion(tx, EntityId.parse(own.id));
      });
    },

    changeGoals(draft) {
      const clockReading = readClock();
      return database.transaction((tx) => changeGoalsIn(tx, EntityId.parse(requireOwnPerson(tx).id), draft, clockReading));
    },

    async recalculateGoals({ draft, weightEntryId }) {
      const clockReading = readClock();
      const { tomorrow, at } = clockReading;
      const { personId, inForce } = database.read((tx) => {
        const own = EntityId.parse(requireOwnPerson(tx).id);
        return { personId: own, inForce: readGoalVersionOn(tx, own, tomorrow) };
      });
      const goal = goalVersionFor(draft, tomorrow, inForce);
      if (goal.type === 'ungueltig') return goal;
      if (weightEntryId !== null) {
        const recorded = await weightRecorder.recordManualWeight({ entryId: weightEntryId, personId, weightG: draft.weightG, measuredAt: at });
        if (recorded.type === 'contract_error') return { type: 'gewicht_abgelehnt', error: recorded.error };
      }
      return database.transaction((tx) => {
        const person = requireOwnPerson(tx);
        const fields = personFieldsOf(draft);
        if (!sameFields(fields, person)) updateOwnPerson(tx, writer, fields, at);
        return changeGoalsIn(tx, EntityId.parse(person.id), draft, clockReading);
      });
    },

    changeWeeklyPlan(days) {
      const { today, tomorrow, at } = readClock();
      const week = freeWeeklyPlan(days);
      if (week.type === 'ungueltig') return week;
      const weeklyPlan = CreateWeeklyPlanVersion.parse({ validFrom: tomorrow, days: week.days });
      return database.transaction((tx): WeeklyPlanChangeResult => {
        const personId = EntityId.parse(requireOwnPerson(tx).id);
        if (!saveWeeklyPlan(tx, personId, weeklyPlan, at)) return { type: 'unveraendert', validFrom: tomorrow };
        persistence.reevaluateDailyGoals(tx, personId, planChangeDays(tomorrow, today), 'planaenderung');
        return { type: 'gespeichert', validFrom: tomorrow, weeklyPlanVersionId: weeklyPlanVersionId(personId, tomorrow) };
      });
    },

    settings() {
      const { today } = readClock();
      return database.read((tx) => {
        const personId = EntityId.parse(requireOwnPerson(tx).id);
        const goals = readGoalVersionsAround(tx, personId, today);
        const { current, upcoming } = readWeeklyPlansAround(tx, personId, today);
        return { today, goal: { current: goals.current, upcoming: upcomingGoalOf(goals, today) }, weeklyPlan: { current, upcoming } };
      });
    },

    goalSettings: (weightTrendReader, refresh) => goalSettingsSource({ database, clock, newId }, weightTrendReader, refresh),

    weeklyPlanSettings: (refresh) => weeklyPlanSettingsSource({ database, clock }, refresh),

    ensureDailyGoals() {
      database.transaction((tx) => {
        const own = readOwnPerson(tx);
        if (own !== undefined) dailyGoals.ensure(tx, EntityId.parse(own.id));
      });
    },

    materializeMissingDays: dailyGoals.missingDaysHook,

    checkBudgetSuggestion: (readers) => budgetSuggestions.check(readers),

    budgetSuggestion(suggestionId) {
      const { today } = readClock();
      return database.read((tx) => budgetSuggestions.view(tx, EntityId.parse(requireOwnPerson(tx).id), suggestionId, today));
    },

    decideBudgetSuggestion(suggestionId, decision) {
      const { today, tomorrow, at } = readClock();
      return database.transaction((tx): BudgetSuggestionDecision => {
        const personId = EntityId.parse(requireOwnPerson(tx).id);
        const open = budgetSuggestions.open(tx, personId, suggestionId);
        if (open === undefined) return { type: 'nicht_offen' };
        if (decision === 'ablehnen') {
          budgetSuggestions.settle(tx, open, 'abgelehnt', at);
          return { type: 'abgelehnt' };
        }
        const goal = acceptedGoalVersion(readGoalVersionOn(tx, personId, tomorrow), open.record.suggestedBudgetMilliKcal, tomorrow);
        if (goal === null) {
          budgetSuggestions.settle(tx, open, 'ueberholt', at);
          return { type: 'nicht_offen' };
        }
        budgetSuggestions.accept(tx, open, goal, at);
        persistence.reevaluateDailyGoals(tx, personId, planChangeDays(tomorrow, today), 'planaenderung');
        return { type: 'angenommen', validFrom: tomorrow, goalVersionId: goalVersionId(personId, tomorrow) };
      });
    },

    checkGoalWeightReached: (weightTrendReader) => goalWeight.check(weightTrendReader),

    goalReached() {
      const { today } = readClock();
      return database.read((tx) => goalWeight.view(tx, EntityId.parse(requireOwnPerson(tx).id), today));
    },

    holdWeight() {
      const clockReading = readClock();
      const { today, tomorrow } = clockReading;
      return database.transaction((tx): HoldWeightResult => {
        const own = requireOwnPerson(tx);
        const personId = EntityId.parse(own.id);
        if (goalWeight.view(tx, personId, today).type !== 'offen') return { type: 'nicht_offen' };
        // Eine offene Feier setzt eine heute gültige Fassung voraus, also gilt auch morgen eine; Zielversionen
        // entstehen erst nach den Körperdaten des Onboardings, also gibt es ein Geburtsdatum. Beides sind
        // Invarianten, keine Wahl, die nicht mehr möglich ist.
        const next = readGoalVersionOn(tx, personId, tomorrow);
        const draft = next === undefined ? null : goalDraftOf(next.values, own);
        if (draft === null) throw new Error('Haltemodus nicht angelegt: ohne Fassung ab morgen oder ohne Geburtsdatum');
        const held = changeGoalsIn(tx, personId, { ...draft, pace: null, manualBudgetKcal: null }, clockReading);
        // Der Entwurf stammt aus einer gespeicherten Fassung und hält die Eingabegrenzen ein.
        if (held.type === 'ungueltig') throw new Error(`Haltemodus nicht angelegt: ${held.errors.join(', ')}`);
        return held;
      });
    },

    today: (evaluator) => createPlanToday({ database, clock, dailyGoals: evaluator }, { goalWeightReached: goalWeight.notice, budgetSuggestion: budgetSuggestions.notice }),
  };

  /**
   * Zielversion ab morgen zu einem Entwurf in der Transaktion des Befehls, samt Meldung der Tage von morgen
   * bis heute + 13 mit `planaenderung`; gemeinsam für „Ziele ändern“ und die Neuberechnung.
   */
  function changeGoalsIn(tx: TransactionContext, personId: EntityId, draft: GoalDraft, { today, tomorrow, at }: ReturnType<typeof readClock>): GoalChangeResult {
    const goal = goalVersionFor(draft, tomorrow, readGoalVersionOn(tx, personId, tomorrow));
    if (goal.type === 'ungueltig') return goal;
    if (!saveGoalVersion(tx, personId, goal.version, at)) return { type: 'unveraendert', validFrom: tomorrow };
    persistence.reevaluateDailyGoals(tx, personId, planChangeDays(tomorrow, today), 'planaenderung');
    return { type: 'gespeichert', validFrom: tomorrow, goalVersionId: goalVersionId(personId, tomorrow) };
  }

  /** Heute, morgen und der Zeitpunkt aus einer Ablesung der Uhr. */
  function readClock() {
    const reading = clock.read();
    const today = LocalDate.parse(reading.localDate);
    return { today, tomorrow: localDateAfter(today, 1), at: Instant.parse(reading.instant) };
  }

  /**
   * Die vollständige Zielversion ab `validFrom` zu einem Entwurf. `inForce` ist die an diesem Tag ohne die
   * Änderung gültige Fassung: Trägt sie ein Budget aus einem angenommenen Budgetvorschlag und nennt der
   * Entwurf genau dieses als manuelles Budget, bleibt es samt Herkunft erhalten, auch außerhalb des
   * 10-kcal-Rasters. Der Server bindet die Herkunft ebenso an die vorige Fassung.
   */
  function goalVersionFor(
    draft: GoalDraft,
    validFrom: LocalDate,
    inForce: StoredGoalVersion | undefined,
  ): { type: 'gueltig'; version: CreateGoalVersion } | { type: 'ungueltig'; errors: GoalInputError[] } {
    const suggestedBudget = keptSuggestedBudget(draft, inForce?.values);
    const input = calculatorInput({ ...draft, manualBudgetKcal: suggestedBudget === null ? draft.manualBudgetKcal : null }, validFrom);
    const calculation = calculateGoals(input);
    if (calculation.type === 'ungueltig') return calculation;
    const version = goalVersionOf({ validFrom, input, calculation });
    if (suggestedBudget === null) return { type: 'gueltig', version: CreateGoalVersion.parse(version) };
    if (calculation.manualBudgetRange === null) return { type: 'ungueltig', errors: ['manual_budget_in_forced_maintenance'] };
    const kept = CreateGoalVersion.safeParse({ ...version, calorieBudgetMilliKcal: suggestedBudget, budgetSource: 'budgetvorschlag' });
    return kept.success ? { type: 'gueltig', version: kept.data } : { type: 'ungueltig', errors: ['manual_budget_out_of_range'] };
  }

  /**
   * Legt die Zielversion an oder ersetzt die desselben Tags. Gleicht sie der an ihrem `validFrom` ohnehin
   * gültigen Fassung, entsteht nichts, und das Ergebnis ist `false`. Eine neue Fassung setzt einen offenen
   * Budgetvorschlag in derselben Transaktion auf `ueberholt` (Spezifikation 1, Abschnitt 7).
   */
  function saveGoalVersion(tx: TransactionContext, personId: EntityId, goal: CreateGoalVersion, at: Instant): boolean {
    const inForce = readGoalVersionOn(tx, personId, goal.validFrom);
    if (inForce !== undefined && sameValues({ ...inForce.values, validFrom: goal.validFrom }, goal)) return false;
    const id = goalVersionId(personId, goal.validFrom);
    writeGoalVersion(tx, id, personId, goal, at);
    budgetSuggestions.supersede(tx, personId, at);
    writer.command(tx, {
      type: 'createGoalVersion',
      businessKey: planVersionKey('zielversion', personId, goal.validFrom, newId()),
      payload: goal,
      knownServerVersion: inForce?.values.validFrom === goal.validFrom ? inForce.serverVersion : null,
      affectedRefs: [{ entityType: goalVersionEntity.entityType, entityId: id }],
      referencePaths: [],
    });
    return true;
  }

  /** Wie `saveGoalVersion` für die Wochenplanversion samt ihrer sieben Tage. */
  function saveWeeklyPlan(tx: TransactionContext, personId: EntityId, weeklyPlan: CreateWeeklyPlanVersion, at: Instant): boolean {
    const inForce = readWeeklyPlanOn(tx, personId, weeklyPlan.validFrom);
    if (inForce !== undefined && sameValues(inForce.days, weeklyPlan.days)) return false;
    const id = weeklyPlanVersionId(personId, weeklyPlan.validFrom);
    writeWeeklyPlan(tx, id, personId, weeklyPlan, at);
    writer.command(tx, {
      type: 'createWeeklyPlanVersion',
      businessKey: planVersionKey('wochenplan', personId, weeklyPlan.validFrom, newId()),
      payload: weeklyPlan,
      knownServerVersion: inForce?.validFrom === weeklyPlan.validFrom ? inForce.serverVersion : null,
      affectedRefs: [{ entityType: weeklyPlanVersionEntity.entityType, entityId: id }],
      referencePaths: [],
    });
    return true;
  }
}

/**
 * Die Zielversion aus einem angenommenen Vorschlag: die ab `validFrom` ohnehin gültige Fassung mit dem
 * vorgeschlagenen Budget und der Herkunft `budgetvorschlag`, alle übrigen Werte übernommen (Spezifikation 1,
 * Abschnitt 7). `null`, wenn der Vorschlag nicht mehr dazu passt: im Haltemodus, für den es keinen Vorschlag
 * gibt, oder mit einem Budget außerhalb von Untergrenze und Gesamtumsatz dieser Fassung.
 */
function acceptedGoalVersion(inForce: StoredGoalVersion | undefined, suggestedBudgetMilliKcal: number, validFrom: LocalDate): CreateGoalVersion | null {
  if (inForce === undefined || inForce.values.maintenanceReason !== null) return null;
  const goal = AcceptBudgetSuggestion.shape.goalVersion.safeParse({
    ...inForce.values,
    validFrom,
    calorieBudgetMilliKcal: suggestedBudgetMilliKcal,
    budgetSource: 'budgetvorschlag',
  });
  return goal.success ? goal.data : null;
}

/** Ob an diesem Tag schon Zielversion und Wochenplanversion der Person gelten. */
function hasPlanOn(tx: ReadContext, personId: EntityId, localDate: LocalDate): boolean {
  return readGoalVersionOn(tx, personId, localDate) !== undefined && readWeeklyPlanOn(tx, personId, localDate) !== undefined;
}

/** Gleiche fachliche Werte, unabhängig von der Reihenfolge der Felder. */
function sameValues(stored: object, next: object): boolean {
  const canonical = (value: object) => JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  return canonical(stored) === canonical(next);
}

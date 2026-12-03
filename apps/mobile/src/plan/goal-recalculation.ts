import { bodyInputLimits } from '@abnehm/contracts/goal-calculator';
import type { EntityId, LocalDate } from '@abnehm/contracts/base';
import type { ActivityLevel, CalculationSex } from '@abnehm/contracts/person';
import type { LatestWeight, Pace } from '@abnehm/contracts/ports';

import type { GoalDraft } from './goal-draft';
import type { GoalChangeCheck, GoalChangeIntent, GoalVersionView } from './goal-settings';

// Bereich „Körperdaten & Neuberechnung“ der Einstellungsseite „Ziele“ (Spezifikation 1, Abschnitt 10;
// #148): Die Person aktualisiert Körperdaten, Aktivitätsstufe und Sicherheitsangaben, sieht die neu
// berechneten Werte neben den bisherigen und übernimmt sie bewusst ab morgen. Das aktuelle Gewicht ist das
// letzte Tagesgewicht aus `WeightTrendReader.latest`; fehlt es oder ändert die Person es, legt „Ab morgen
// übernehmen“ einen manuellen Gewichtseintrag an (`Plan.recalculateGoals`). Zielgewicht, Tempo, Wasser-
// und Sportziel bleiben, wie sie ab morgen gelten. Ausnahmen:
// - Ein eigenes Budget oder eines aus einem Budgetvorschlag bleibt nur, solange es zwischen der neuen
//   Untergrenze und dem neuen Gesamtumsatz liegt; sonst gilt das berechnete.
// - Erzwingt der Sicherheits-Check den Haltemodus, entfallen Tempo und eigenes Budget.
// - Endet der erzwungene Haltemodus, hält die Person ihr Gewicht weiter (Grund `gewaehlt`), bis sie
//   ausdrücklich ein Tempo wählt.

/** Was der Bereich bearbeitet: Körperdaten samt aktuellem Gewicht, Aktivitätsstufe und Sicherheitsangaben. */
export type RecalculationBody = Readonly<{
  calculationSex: CalculationSex;
  birthDate: LocalDate;
  heightCm: number;
  weightG: number;
  activityLevel: ActivityLevel;
  pregnantOrBreastfeeding: boolean;
  knownEatingDisorder: boolean;
}>;

export type RecalculationInput = RecalculationBody &
  Readonly<{
    /**
     * Das ausdrücklich gewählte Tempo, wenn der erzwungene Haltemodus endet (`paceOffered`); sonst ohne
     * Wirkung, es gilt das bisherige Tempo.
     */
    pace?: Pace;
    /** Ein geändertes Zielgewicht; ohne Angabe das bisherige. */
    goalWeightG?: number;
  }>;

/** Vergleich einer Eingabe mit den bisherigen Werten; schreibt nichts. */
export type RecalculationComparison = Readonly<{
  /** Was „Ab morgen übernehmen“ als Zielversion anlegt. */
  draft: GoalDraft;
  /** Prüfung des Entwurfs wie bei „Ziele ändern“; `check.result` sind die neu berechneten Werte. */
  check: GoalChangeCheck;
  /** Der erzwungene Haltemodus der bisherigen Fassung endet; erst ein gewähltes Tempo beendet den Haltemodus. */
  paceOffered: boolean;
  /** Das Zielgewicht braucht eine Eingabe: beim Ende des erzwungenen Haltemodus oder wenn es nicht mehr passt. */
  goalWeightAsked: boolean;
  /** Ein eigenes Budget oder eines aus einem Budgetvorschlag liegt außerhalb der neuen Grenzen; es gilt das berechnete. */
  ownBudgetDropped: boolean;
  /** Das Gewicht fehlt im Gewichtsverlauf oder weicht vom letzten Tagesgewicht ab: Übernehmen legt einen Eintrag an. */
  recordsWeight: boolean;
  /** Die Eingabe ändert etwas gegenüber der Fassung ab morgen oder legt ein Gewicht an. */
  changed: boolean;
}>;

/** Ausgangslage einer Neuberechnung, aus der Fassung ab morgen und dem letzten Tagesgewicht. */
export type RecalculationStart = Readonly<{
  /**
   * Ausgangswerte der Eingabe: Körperdaten und Aktivitätsstufe der Fassung ab morgen, Geburtsdatum und
   * Sicherheitsangaben der Person. Das Gewicht ist das letzte Tagesgewicht, auf 0,1 kg gerundet; `null`,
   * wenn die Person noch nie gewogen hat.
   */
  body: Omit<RecalculationBody, 'weightG'> & Readonly<{ weightG: number | null }>;
  /** Tag des letzten Tagesgewichts; `null` ohne. */
  lastWeighedOn: LocalDate | null;
  /** „Bisher“: die Fassung, die ab morgen ohne die Neuberechnung gilt. */
  previous: GoalVersionView;
  /**
   * ID des Gewichtseintrags, einmal je Ablesung erzeugt. Die Seite behält die ID ihrer ersten Ablesung für
   * die ganze Neuberechnung; ein Wiederholen trifft so denselben Eintrag und erzeugt keine Dublette.
   */
  weightEntryId: EntityId;
  compare(input: RecalculationInput): RecalculationComparison;
}>;

/** Befehl „Ab morgen übernehmen“ der Neuberechnung (`Plan.recalculateGoals`). */
export type GoalRecalculation = Readonly<{
  draft: GoalDraft;
  /** Gewichtseintrag, der vor der Zielversion entsteht; `null`, wenn das letzte Tagesgewicht unverändert gilt. */
  weightEntryId: EntityId | null;
}>;

export function recalculationStartOf({
  base,
  previous,
  latest,
  weightEntryId,
  check,
}: Readonly<{
  /** Ausgangsentwurf aus der Fassung ab morgen (`goalDraftOf`). */
  base: GoalDraft;
  previous: GoalVersionView;
  latest: LatestWeight | null;
  weightEntryId: EntityId;
  check: (draft: GoalDraft, intent: GoalChangeIntent) => GoalChangeCheck;
}>): RecalculationStart {
  const lastDayWeight = latest?.lastDayWeight ?? null;
  const lastDayWeightG = lastDayWeight === null ? null : onWeightStep(lastDayWeight.dayWeightG);
  const { goalWeightG: _goal, pace: _pace, manualBudgetKcal: _budget, waterTargetMl: _water, weeklySportTargetMinutes: _sport, ...body } = base;
  const forcedBefore = previous.values.maintenanceReason === 'sicherheits_check';
  /** Ohne Tempo hält die Person ihr Gewicht; das verlangt keine weitere Wahl. */
  const checkOf = (draft: GoalDraft) => check(draft, { holding: draft.pace === null });

  return {
    body: { ...body, weightG: lastDayWeightG },
    lastWeighedOn: lastDayWeight?.localDate ?? null,
    previous,
    weightEntryId,
    compare({ pace: chosenPace, goalWeightG, ...input }) {
      const first: GoalDraft = { ...base, ...input, goalWeightG: goalWeightG ?? base.goalWeightG };
      const forced = checkOf(first).forced;
      const paceOffered = forcedBefore && !forced;
      const paced: GoalDraft = { ...first, pace: forced ? null : paceOffered ? (chosenPace ?? null) : base.pace };
      const budgetCheck = checkOf(paced);
      const budgetFits = !forced && !budgetCheck.manualBudgetInvalid;
      const draft: GoalDraft = budgetFits ? paced : { ...paced, manualBudgetKcal: null };
      const result = draft === paced ? budgetCheck : checkOf(draft);
      const recordsWeight = lastDayWeightG === null || input.weightG !== lastDayWeightG;
      return {
        draft,
        check: result,
        paceOffered,
        goalWeightAsked: paceOffered || goalWeightG !== undefined || result.goalWeightProblem !== null || result.goalWeightNotBelowCurrent,
        ownBudgetDropped: base.manualBudgetKcal !== null && !forced && !budgetFits,
        recordsWeight,
        changed: recordsWeight || !sameDraft(draft, base),
      };
    },
  };
}

/** Auf das Raster der Gewichtseingabe (0,1 kg) gerundet; ein Tagesgewicht kann ein Mittelwert sein. */
function onWeightStep(weightG: number): number {
  const { step } = bodyInputLimits.weightG;
  return Math.round(weightG / step) * step;
}

function sameDraft(a: GoalDraft, b: GoalDraft): boolean {
  return (Object.keys(a) as (keyof GoalDraft)[]).every((key) => a[key] === b[key]);
}

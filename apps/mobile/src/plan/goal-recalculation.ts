import { bodyInputLimits } from '@abnehm/contracts/goal-calculator';
import type { EntityId, LocalDate } from '@abnehm/contracts/base';
import type { LatestWeight, Pace } from '@abnehm/contracts/ports';

import { personFieldsOf, sameFields, type GoalDraft, type PersonBodyFields } from './goal-draft';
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
// - Liegt das Zielgewicht nicht unter dem neuen Gewicht, setzt der Zielrechner den Haltemodus mit Grund
//   `gewaehlt` (Spezifikation 1, Abschnitt 3); das sperrt die Übernahme nicht. Nur ein ausdrücklich
//   gewähltes Tempo verlangt ein Zielgewicht darunter.

/** Was der Bereich bearbeitet: die Personenfelder des Entwurfs und das aktuelle Gewicht. */
export type RecalculationBody = PersonBodyFields & Pick<GoalDraft, 'weightG'>;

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
  /** Das Zielgewicht liegt nicht unter dem neuen Gewicht; ab morgen gilt deshalb der Haltemodus (Grund `gewaehlt`). */
  holdsAtGoalWeight: boolean;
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
  const forcedBefore = previous.values.maintenanceReason === 'sicherheits_check';
  /**
   * Nur ein ausdrücklich gewähltes Tempo beendet einen Haltemodus und verlangt dann ein Zielgewicht unter dem
   * Gewicht; sonst gilt die Regel des Zielrechners.
   */
  const checkDraft = (draft: GoalDraft, paceChosen: boolean) => check(draft, { holding: draft.pace === null || !paceChosen });

  return {
    body: { ...personFieldsOf(base), weightG: lastDayWeightG },
    lastWeighedOn: lastDayWeight?.localDate ?? null,
    previous,
    weightEntryId,
    compare({ pace: chosenPace, goalWeightG, ...input }) {
      // Erst die neuen Angaben, dann das Tempo (es hängt am erzwungenen Haltemodus), zuletzt das Budget.
      const withBody: GoalDraft = { ...base, ...input, goalWeightG: goalWeightG ?? base.goalWeightG };
      const forced = checkDraft(withBody, false).forced;
      const paceOffered = forcedBefore && !forced;
      const paceChosen = paceOffered && chosenPace !== undefined;
      const withPace: GoalDraft = { ...withBody, pace: forced ? null : paceOffered ? (chosenPace ?? null) : base.pace };
      const budgetCheck = checkDraft(withPace, paceChosen);
      const budgetFits = !forced && !budgetCheck.manualBudgetInvalid;
      const draft: GoalDraft = budgetFits ? withPace : { ...withPace, manualBudgetKcal: null };
      const result = draft === withPace ? budgetCheck : checkDraft(draft, paceChosen);
      const holdsAtGoalWeight =
        !forced && !paceChosen && result.result.type === 'berechnet' && result.result.hints.includes('goal_weight_not_below_current');
      const recordsWeight = lastDayWeightG === null || input.weightG !== lastDayWeightG;
      return {
        draft,
        check: result,
        paceOffered,
        goalWeightAsked: paceOffered || holdsAtGoalWeight || goalWeightG !== undefined || result.goalWeightProblem !== null || result.goalWeightNotBelowCurrent,
        holdsAtGoalWeight,
        ownBudgetDropped: base.manualBudgetKcal !== null && !forced && !budgetFits,
        recordsWeight,
        changed: recordsWeight || !sameFields(draft, base),
      };
    },
  };
}

/** Auf das Raster der Gewichtseingabe (0,1 kg) gerundet; ein Tagesgewicht kann ein Mittelwert sein. */
function onWeightStep(weightG: number): number {
  const { step } = bodyInputLimits.weightG;
  return Math.round(weightG / step) * step;
}

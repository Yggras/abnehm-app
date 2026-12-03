import { LocalDate } from '@abnehm/contracts/base';
import { ageOn, calculateGoals, type GoalCalculatorInput, type GoalCalculatorResult } from '@abnehm/contracts/goal-calculator';
import type { ActivityLevel, CalculationSex } from '@abnehm/contracts/person';
import type { Pace } from '@abnehm/contracts/ports';

import type { GoalVersionValues } from './plan-repository';

/**
 * Eingaben des Zielrechners: im Onboarding aus den Schritten 3–7, in den Einstellungen die bisherigen
 * Werte samt Änderung. `null` übernimmt jeweils den Vorschlag des Zielrechners.
 */
export type GoalDraft = Readonly<{
  calculationSex: CalculationSex;
  birthDate: LocalDate;
  heightCm: number;
  /** Aktuelles Gewicht; im Onboarding aus Schritt 3 und zugleich das Startgewicht. */
  weightG: number;
  activityLevel: ActivityLevel;
  pregnantOrBreastfeeding: boolean;
  knownEatingDisorder: boolean;
  goalWeightG: number | null;
  /** `null` wählt den Haltemodus. */
  pace: Pace | null;
  manualBudgetKcal: number | null;
  waterTargetMl: number | null;
  weeklySportTargetMinutes: number | null;
}>;

/** Die Felder des Entwurfs, die als Personenfelder synchronisiert werden (Spezifikation 1, Abschnitt 2). */
export type PersonBodyFields = Pick<
  GoalDraft,
  'calculationSex' | 'birthDate' | 'heightCm' | 'activityLevel' | 'pregnantOrBreastfeeding' | 'knownEatingDisorder'
>;

/** Die Personenfelder eines Entwurfs für den Person-Upsert, beim Erstplan und bei der Neuberechnung. */
export function personFieldsOf(draft: GoalDraft): PersonBodyFields {
  const { calculationSex, birthDate, heightCm, activityLevel, pregnantOrBreastfeeding, knownEatingDisorder } = draft;
  return { calculationSex, birthDate, heightCm, activityLevel, pregnantOrBreastfeeding, knownEatingDisorder };
}

/** Ob `other` in jedem Feld von `fields` denselben Wert hat (flacher Vergleich). */
export function sameFields<T extends object>(fields: T, other: object): boolean {
  return (Object.keys(fields) as (keyof T & string)[]).every((key) => (other as Record<string, unknown>)[key] === fields[key]);
}

/**
 * Eingabe des Zielrechners zu einem Entwurf am Berechnungstag. `weightTrendG` ist das Basisgewicht der
 * Prognose; die Zielversion speichert keine Prognose, beim Speichern ist es daher `null`.
 */
export function calculatorInput(draft: GoalDraft, calculationDate: LocalDate, weightTrendG: number | null = null): GoalCalculatorInput {
  return {
    calculationDate,
    calculationSex: draft.calculationSex,
    ageYears: ageOn(draft.birthDate, calculationDate),
    heightCm: draft.heightCm,
    weightG: draft.weightG,
    weightTrendG,
    activityLevel: draft.activityLevel,
    pregnantOrBreastfeeding: draft.pregnantOrBreastfeeding,
    knownEatingDisorder: draft.knownEatingDisorder,
    goalWeightG: draft.goalWeightG,
    pace: draft.pace,
    manualBudgetKcal: draft.manualBudgetKcal,
    waterTargetMl: draft.waterTargetMl,
    weeklySportTargetMinutes: draft.weeklySportTargetMinutes,
  };
}

/**
 * Vorschau des Zielrechners zu einem Entwurf am Berechnungstag, ohne zu schreiben: im Onboarding für die
 * Schritte 4–7, als `Plan.preview` mit dem heutigen Tag.
 */
export function previewGoals(draft: GoalDraft, calculationDate: LocalDate): GoalCalculatorResult {
  return calculateGoals(calculatorInput(draft, calculationDate));
}

/**
 * Eingabe des Zielrechners zu einer gespeicherten Fassung, etwa um nachzurechnen, was sie nicht speichert.
 * Alter und Körperdaten stammen aus der Fassung, die Sicherheitsangaben von der Person; das Budget ist
 * das berechnete.
 */
export function versionCalculatorInput(
  version: GoalVersionValues,
  person: PersonGoalFields,
  calculationDate: LocalDate,
  weightTrendG: number | null,
): GoalCalculatorInput {
  return {
    calculationDate,
    calculationSex: version.calculationSex,
    ageYears: version.ageYears,
    heightCm: version.heightCm,
    weightG: version.weightG,
    weightTrendG,
    activityLevel: version.activityLevel,
    pregnantOrBreastfeeding: person.pregnantOrBreastfeeding ?? false,
    knownEatingDisorder: person.knownEatingDisorder ?? false,
    goalWeightG: version.goalWeightG,
    pace: version.pace,
    manualBudgetKcal: null,
    waterTargetMl: version.waterTargetMl,
    weeklySportTargetMinutes: version.weeklySportTargetMinutes,
  };
}

/**
 * Das Budget eines angenommenen Budgetvorschlags in `milli_kcal`, das ein Entwurf behält: Trägt die an
 * seinem Tag ohne die Änderung gültige Fassung ein solches Budget und nennt der Entwurf genau dieses als
 * manuelles Budget, bleibt es samt Herkunft erhalten, auch außerhalb des 10-kcal-Rasters (#134). Sonst `null`.
 */
export function keptSuggestedBudget(draft: GoalDraft, inForce: GoalVersionValues | undefined): number | null {
  if (inForce?.budgetSource !== 'budgetvorschlag' || draft.manualBudgetKcal === null) return null;
  return draft.manualBudgetKcal * 1_000 === inForce.calorieBudgetMilliKcal ? inForce.calorieBudgetMilliKcal : null;
}

/** Was „Ziele ändern“ von der eigenen Person braucht: Geburtsdatum und Sicherheitsangaben. */
export type PersonGoalFields = Readonly<{
  birthDate: string | null;
  pregnantOrBreastfeeding: boolean | null;
  knownEatingDisorder: boolean | null;
}>;

/**
 * Ausgangsentwurf für „Ziele ändern“ (Spezifikation 1, Abschnitt 10): die Werte einer Zielversion samt
 * Geburtsdatum und Sicherheitsangaben der Person. Körperdaten und Aktivitätsstufe sind die der Berechnung
 * dieser Fassung; sie ändert erst der Bereich „Körperdaten & Neuberechnung“ (#148). Ein Budget, das die
 * Person oder ein angenommener Budgetvorschlag gesetzt hat, bleibt als manuelles Budget erhalten. Ohne
 * Geburtsdatum gibt es keinen Entwurf.
 */
export function goalDraftOf(version: GoalVersionValues, person: PersonGoalFields): GoalDraft | null {
  if (person.birthDate === null) return null;
  return {
    calculationSex: version.calculationSex,
    birthDate: LocalDate.parse(person.birthDate),
    heightCm: version.heightCm,
    weightG: version.weightG,
    activityLevel: version.activityLevel,
    pregnantOrBreastfeeding: person.pregnantOrBreastfeeding ?? false,
    knownEatingDisorder: person.knownEatingDisorder ?? false,
    goalWeightG: version.goalWeightG,
    pace: version.pace,
    manualBudgetKcal: version.budgetSource === 'berechnet' ? null : version.calorieBudgetMilliKcal / 1_000,
    waterTargetMl: version.waterTargetMl,
    weeklySportTargetMinutes: version.weeklySportTargetMinutes,
  };
}

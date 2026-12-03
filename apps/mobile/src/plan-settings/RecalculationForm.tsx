import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { readingOf, startOfLocalDate } from '@abnehm/clock';
import { LocalDate } from '@abnehm/contracts/base';
import type { GoalCalculation, GoalInputError } from '@abnehm/contracts/goal-calculator';
import { ActivityLevel, CalculationSex } from '@abnehm/contracts/person';
import { kcalOfMilliKcal } from '@abnehm/contracts/plan';
import { Pace } from '@abnehm/contracts/ports';

import { useClock } from '../clock/clock-context';
import { Button, Chip, DateTimePicker, ListGroup, ListRow, Notice, ProblemMessage, space, Text, TextField } from '../design';
import { activityLevelParts } from '../onboarding/texts';
import { useAppPlan, type GoalVersionView, type RecalculationComparison, type RecalculationStart } from '../plan';
import { SectionTitle } from '../settings/SectionTitle';
import { useMessageHost } from '../shell/MessageHost';
import { thousandthsWithOneDecimal } from '../shell/texts';
import { gramsOfKgText } from '../trackers/kg-text';
import { ValueRow } from './BudgetDerivation';
import { LeaveGuard } from './LeaveGuard';
import { goalTexts, kcalText, kgText, recalculationTexts as texts } from './texts';

/** Frühestes wählbares Geburtsdatum, wie in Onboarding-Schritt 3 (Designwert ohne Beleg). */
const earliestBirthDate = LocalDate.parse('1900-01-01');

/** Ganze Zentimeter ohne Vorzeichen; den Bereich prüft der Zielrechner. */
function heightOfText(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,3}$/.test(trimmed) ? Number(trimmed) : null;
}

/** Die Eingaben des Bereichs; Größe, Gewicht und Zielgewicht als Text der Felder. */
type Form = Readonly<{
  calculationSex: CalculationSex;
  birthDate: LocalDate;
  heightText: string;
  weightText: string;
  activityLevel: ActivityLevel;
  pregnantOrBreastfeeding: boolean;
  knownEatingDisorder: boolean;
  /** Ausdrücklich gewähltes Tempo, wenn der erzwungene Haltemodus endet. */
  pace: Pace | undefined;
  /** Text des Zielgewichts, sobald die Seite danach fragt; davor gilt das bisherige. */
  goalWeightText: string | undefined;
}>;

function formOf({ body }: RecalculationStart): Form {
  return {
    calculationSex: body.calculationSex,
    birthDate: body.birthDate,
    heightText: String(body.heightCm),
    weightText: body.weightG === null ? '' : thousandthsWithOneDecimal(body.weightG),
    activityLevel: body.activityLevel,
    pregnantOrBreastfeeding: body.pregnantOrBreastfeeding,
    knownEatingDisorder: body.knownEatingDisorder,
    pace: undefined,
    goalWeightText: undefined,
  };
}

export type RecalculationFormProps = {
  start: RecalculationStart;
  onDone: () => void;
};

/**
 * Bereich „Körperdaten & Neuberechnung“ der Seite „Ziele“ (Spezifikation 1, Abschnitt 10; #148):
 * Berechnungsgeschlecht, Geburtsdatum, Größe, aktuelles Gewicht, Aktivitätsstufe und Sicherheitsangaben,
 * darunter die neu berechneten Werte, jeweils mit den bisherigen. Erst „Ab morgen übernehmen“ legt über
 * das Plan-Modul die Zielversion an, samt Gewichtseintrag, wenn das Gewicht fehlte oder sich geändert hat.
 * Was neu berechnet wird und was bleibt, entscheidet das Plan-Modul (`RecalculationStart.compare`).
 */
export function RecalculationForm({ start, onDone }: RecalculationFormProps) {
  const plan = useAppPlan();
  const clock = useClock();
  const now = clock.read();
  const { showMessage } = useMessageHost();
  const [form, setForm] = useState(() => formOf(start));
  // Je Neuberechnung einmal erzeugt: Ein Wiederholen nach einem Fehler trifft denselben Gewichtseintrag.
  const [weightEntryId] = useState(() => start.weightEntryId);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const change = (patch: Partial<Form>) => {
    setForm((current) => ({ ...current, ...patch }));
    setFailure(null);
  };

  const heightCm = heightOfText(form.heightText);
  const weightG = gramsOfKgText(form.weightText);
  const goalWeightG = form.goalWeightText === undefined ? undefined : gramsOfKgText(form.goalWeightText);
  const comparison =
    heightCm === null || weightG === null || goalWeightG === null
      ? null
      : start.compare({
          calculationSex: form.calculationSex,
          birthDate: form.birthDate,
          heightCm,
          weightG,
          activityLevel: form.activityLevel,
          pregnantOrBreastfeeding: form.pregnantOrBreastfeeding,
          knownEatingDisorder: form.knownEatingDisorder,
          ...(form.pace === undefined ? {} : { pace: form.pace }),
          ...(goalWeightG === undefined ? {} : { goalWeightG }),
        });
  const errors: readonly GoalInputError[] = comparison?.check.result.type === 'ungueltig' ? comparison.check.result.errors : [];
  const result = comparison?.check.result.type === 'berechnet' ? comparison.check.result : null;
  const reference = comparison?.check.reference ?? null;
  const valid = comparison !== null && comparison.check.valid;
  const changed = comparison?.changed ?? true;
  const goalWeightAsked = form.goalWeightText !== undefined || comparison?.goalWeightAsked === true;

  const heightProblem = heightCm === null || errors.some((error) => error.startsWith('height')) ? texts.heightInvalid : undefined;
  // Ohne Gewicht im Verlauf erklärt der Hinweis das leere Feld; erst ein geleertes Feld ist ein Problem.
  const weightProblem =
    form.weightText.trim() === ''
      ? start.body.weightG === null ? undefined : texts.weightMissing
      : weightG === null || errors.some((error) => error.startsWith('weight')) ? texts.weightInvalid : undefined;
  const goalWeightProblem =
    comparison?.check.goalWeightProblem === 'below_limit' && reference !== null
      ? goalTexts.goalWeightBelowLimit(reference.goalWeight.range.min)
      : goalWeightG === null || (comparison !== null && comparison.check.goalWeightProblem !== null) ? goalTexts.goalWeightInvalid : undefined;
  const weightHint = [
    start.lastWeighedOn === null ? texts.neverWeighed : texts.lastWeighed(start.lastWeighedOn),
    comparison?.recordsWeight === true && weightProblem === undefined ? texts.weightRecorded : null,
  ]
    .filter((part) => part !== null)
    .join(' ');

  /** Übernimmt die Neuberechnung ab morgen; liefert, ob das gelang. */
  async function save(): Promise<boolean> {
    if (plan === null || comparison === null || !valid || saving) return false;
    setSaving(true);
    try {
      const saved = await plan.recalculateGoals({ draft: comparison.draft, weightEntryId: comparison.recordsWeight ? weightEntryId : null });
      if (saved.type === 'gewicht_abgelehnt') setFailure(texts.weightRejected);
      if (saved.type === 'ungueltig') setFailure(texts.failed);
      if (saved.type === 'gespeichert') showMessage({ messageKey: 'ziele.ab_morgen_gespeichert', values: {} });
      return saved.type === 'gespeichert' || saved.type === 'unveraendert';
    } catch {
      setFailure(texts.failed);
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Text>{texts.intro}</Text>

      <View style={styles.section}>
        <SectionTitle>{texts.body}</SectionTitle>
        <View style={styles.group}>
          <Text variant="label">{texts.sex}</Text>
          <Text variant="caption" tone="inkMuted">
            {texts.sexExplanation}
          </Text>
          <View style={styles.chips}>
            {CalculationSex.options.map((sex) => (
              <Chip
                key={sex}
                label={texts.sexValues[sex]}
                selection="single"
                selected={form.calculationSex === sex}
                onPress={() => change({ calculationSex: sex })}
              />
            ))}
          </View>
        </View>
        <View style={styles.group}>
          {/* Sichtbar beschriftet: Der native Picker auf iOS zeigt nur das Datum. */}
          <Text variant="label" importantForAccessibility="no">
            {texts.birthDate}
          </Text>
          <DateTimePicker
            label={texts.birthDate}
            mode="date"
            value={startOfLocalDate(form.birthDate, now.timeZone)}
            onChange={(instant) => change({ birthDate: LocalDate.parse(readingOf(instant, now.timeZone).localDate) })}
            timeZone={now.timeZone}
            minimum={startOfLocalDate(earliestBirthDate, now.timeZone)}
            maximum={now.instant}
          />
          {errors.includes('underage') ? <ProblemMessage text={texts.underage} /> : null}
        </View>
        <TextField
          label={texts.height}
          kind="number"
          unit="cm"
          keyboardType="number-pad"
          value={form.heightText}
          onChangeText={(heightText) => change({ heightText })}
          hint={texts.heightHint}
          problem={heightProblem}
        />
        <TextField
          label={texts.weight}
          kind="number"
          unit="kg"
          value={form.weightText}
          onChangeText={(weightText) => change({ weightText })}
          hint={weightHint}
          problem={weightProblem}
        />
      </View>

      <View style={styles.section}>
        <SectionTitle>{texts.activity}</SectionTitle>
        <ListGroup>
          {ActivityLevel.options.map((level) => (
            <ListRow
              key={level}
              title={activityLevelParts[level].level}
              subtitle={activityLevelParts[level].everyday}
              accessibilityLabel={`${activityLevelParts[level].level}, ${activityLevelParts[level].everyday}`}
              selected={form.activityLevel === level}
              onPress={() => change({ activityLevel: level })}
            />
          ))}
        </ListGroup>
        <Text variant="caption" tone="inkMuted">
          {texts.activityDoubt}
        </Text>
      </View>

      <View style={styles.section}>
        <SectionTitle>{texts.safety}</SectionTitle>
        <Text variant="caption" tone="inkMuted">
          {texts.safetyIntro}
        </Text>
        {([
          ['pregnantOrBreastfeeding', texts.pregnant],
          ['knownEatingDisorder', texts.eatingDisorder],
        ] as const).map(([key, question]) => (
          <View key={key} style={styles.group}>
            <Text variant="label">{question.question}</Text>
            <View style={styles.chips}>
              {[true, false].map((value) => {
                const label = value ? texts.yes : texts.no;
                return (
                  <Chip
                    key={label}
                    label={label}
                    accessibilityLabel={`${question.name}: ${label}`}
                    selection="single"
                    selected={form[key] === value}
                    onPress={() => change({ [key]: value })}
                  />
                );
              })}
            </View>
          </View>
        ))}
        {comparison?.check.forced ? <Notice tone="hint" text={goalTexts.maintenanceForced(reference?.safetyTriggers ?? [])} /> : null}
      </View>

      {comparison?.paceOffered ? (
        <View style={styles.section}>
          <SectionTitle>{goalTexts.pace}</SectionTitle>
          <Text>{texts.paceOffered}</Text>
          <View style={styles.chips}>
            {Pace.options.map((pace) => (
              <Chip key={pace} label={goalTexts.paceChoice(pace)} selection="single" selected={form.pace === pace} onPress={() => change({ pace })} />
            ))}
          </View>
        </View>
      ) : null}

      {goalWeightAsked ? (
        <View style={styles.section}>
          <TextField
            label={goalTexts.goalWeight}
            kind="number"
            unit="kg"
            value={form.goalWeightText ?? (comparison === null ? '' : thousandthsWithOneDecimal(comparison.draft.goalWeightG ?? 0))}
            onChangeText={(goalWeightText) => change({ goalWeightText })}
            hint={reference === null ? undefined : goalTexts.goalWeightHint(reference.goalWeight.suggestion, reference.goalWeight.range.min)}
            problem={goalWeightProblem}
          />
          {comparison?.check.goalWeightNotBelowCurrent ? <Notice tone="hint" text={goalTexts.goalNotBelow(comparison.draft.weightG)} /> : null}
        </View>
      ) : null}

      {result === null || comparison === null ? null : <Comparison previous={start.previous} result={result} comparison={comparison} />}

      {failure === null ? null : <Notice tone="problem" cause="technik" text={failure} />}

      <View style={styles.actions}>
        {changed ? null : (
          <Text variant="caption" tone="inkMuted">
            {texts.nothingChanged}
          </Text>
        )}
        <Button label={goalTexts.save} block loading={saving} disabled={!valid || !changed} onPress={() => void save().then((done) => done && onDone())} />
        <Button label={goalTexts.cancel} variant="text" block onPress={onDone} />
      </View>

      <LeaveGuard changed={changed} valid={valid} onSave={save} />
    </>
  );
}

type ComparedRow = Readonly<{ title: string; after: string; before: string }>;

/** Die neu berechneten Werte, je Zeile mit dem bisherigen darunter. */
function Comparison({ previous, result, comparison }: { previous: GoalVersionView; result: GoalCalculation; comparison: RecalculationComparison }) {
  const before = previous.values;
  const kcal = (milliKcal: number) => kcalText(kcalOfMilliKcal(milliKcal));
  const maintenance = (reason: GoalVersionView['values']['maintenanceReason']) => (reason === null ? goalTexts.maintenanceShort.off : goalTexts.maintenanceShort[reason]);
  const rows: ComparedRow[] = [
    { title: goalTexts.budget, after: kcalText(result.calorieBudget.kcal), before: kcal(before.calorieBudgetMilliKcal) },
    { title: goalTexts.basal, after: kcalText(result.basalMetabolicRate.kcal), before: kcal(before.basalMetabolicRateMilliKcal) },
    { title: goalTexts.total, after: kcalText(result.totalEnergyExpenditure.kcal), before: kcal(before.totalEnergyExpenditureMilliKcal) },
    { title: goalTexts.lowerBound, after: kcalText(result.lowerBound.kcal), before: kcal(before.lowerBoundMilliKcal) },
    { title: goalTexts.pace, after: goalTexts.paceText(result.pace), before: goalTexts.paceText(before.pace) },
    { title: goalTexts.maintenance, after: maintenance(result.maintenanceReason), before: maintenance(before.maintenanceReason) },
    ...(comparison.draft.goalWeightG === before.goalWeightG
      ? []
      : [{ title: goalTexts.goalWeight, after: kgText(result.goalWeight.goalWeightG), before: kgText(before.goalWeightG) }]),
  ];
  return (
    <View style={styles.section}>
      <SectionTitle>{texts.comparison}</SectionTitle>
      <Text variant="label" tone="inkMuted">
        {texts.comparisonIntro}
      </Text>
      <ListGroup>
        {rows.map(({ title, after, before: previousText }) => (
          // Gleiche Werte heißen „unverändert“, damit die geänderten beim Überfliegen auffallen (Impeccable-critique).
          <ValueRow key={title} title={title} value={after} subtitle={after === previousText ? texts.unchanged : goalTexts.previously(previousText)} />
        ))}
      </ListGroup>
      {comparison.ownBudgetDropped ? <Notice tone="hint" text={texts.ownBudgetDropped} /> : null}
      {result.budgetRaisedToLowerBound ? <Notice tone="hint" text={goalTexts.raised} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[3] },
  group: { gap: space[1] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], paddingTop: space[1] },
  actions: { gap: space[2] },
});

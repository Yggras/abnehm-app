import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { readingOf, startOfLocalDate } from '@abnehm/clock';
import { LocalDate } from '@abnehm/contracts/base';
import { ActivityLevel } from '@abnehm/contracts/person';

import { useClock } from '../clock/clock-context';
import { Chip, DateTimePicker, ListGroup, ListRow, space, Text } from '../design';
import { activityLevelParts, bodyDataTexts as texts, safetyCheckTexts } from './texts';

// Eingaben von Körperdaten, Aktivitätsstufe und Sicherheitsangaben, gemeinsam für die Onboarding-Schritte 3–5
// und den Bereich „Körperdaten & Neuberechnung“ der Seite „Ziele“ (#148).

/** Frühestes wählbares Geburtsdatum (Designwert ohne Beleg). */
const earliestBirthDate = LocalDate.parse('1900-01-01');

/** Ganze Zentimeter ohne Vorzeichen; den Bereich prüft der Zielrechner. */
export function heightOfText(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,3}$/.test(trimmed) ? Number(trimmed) : null;
}

export type BirthDateFieldProps = {
  /** Das gewählte Geburtsdatum oder eine Vorauswahl des Pickers. */
  value: LocalDate;
  onChange: (birthDate: LocalDate) => void;
  /** Problem oder Hinweis unter dem Picker. */
  children?: ReactNode;
};

/**
 * Geburtsdatum über den nativen Picker, sichtbar beschriftet, vom 1. Januar 1900 bis heute in der Zone des
 * Geräts.
 */
export function BirthDateField({ value, onChange, children }: BirthDateFieldProps) {
  const now = useClock().read();
  return (
    <View style={styles.group}>
      {/* Sichtbar beschriftet: Der native Picker auf iOS zeigt nur das Datum. */}
      <Text variant="label" importantForAccessibility="no">
        {texts.birthDate}
      </Text>
      <DateTimePicker
        label={texts.birthDate}
        mode="date"
        value={startOfLocalDate(value, now.timeZone)}
        onChange={(instant) => onChange(LocalDate.parse(readingOf(instant, now.timeZone).localDate))}
        timeZone={now.timeZone}
        minimum={startOfLocalDate(earliestBirthDate, now.timeZone)}
        maximum={now.instant}
      />
      {children}
    </View>
  );
}

/** Die beiden Fragen des Sicherheits-Checks (Spezifikation 1, Abschnitt 9, Schritt 4). */
export type SafetyAnswers = Readonly<{ pregnantOrBreastfeeding?: boolean | undefined; knownEatingDisorder?: boolean | undefined }>;

const safetyQuestions = [
  { key: 'pregnantOrBreastfeeding', text: safetyCheckTexts.pregnant },
  { key: 'knownEatingDisorder', text: safetyCheckTexts.eatingDisorder },
] as const;

/** Je Frage „Ja“ und „Nein“ als Einzelauswahl; eine offene Frage hat keine Auswahl. */
export function SafetyQuestions({ answers, onAnswer }: { answers: SafetyAnswers; onAnswer: (key: keyof SafetyAnswers, value: boolean) => void }) {
  return (
    <>
      {safetyQuestions.map(({ key, text }) => (
        <View key={key} style={styles.group}>
          <Text variant="label">{text.question}</Text>
          <View style={styles.chips}>
            {[true, false].map((value) => {
              const label = value ? safetyCheckTexts.yes : safetyCheckTexts.no;
              return (
                <Chip
                  key={label}
                  label={label}
                  accessibilityLabel={`${text.name}: ${label}`}
                  selection="single"
                  selected={answers[key] === value}
                  onPress={() => onAnswer(key, value)}
                />
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
}

/** Die drei Aktivitätsstufen als Karten mit Einzelauswahl, ausgewählt mit Häkchen (#95). */
export function ActivityLevelChoice({ value, onChange }: { value: ActivityLevel; onChange: (level: ActivityLevel) => void }) {
  return (
    <>
      {ActivityLevel.options.map((level) => (
        <ListGroup key={level}>
          <ListRow
            title={activityLevelParts[level].level}
            subtitle={activityLevelParts[level].everyday}
            accessibilityLabel={`${activityLevelParts[level].level}, ${activityLevelParts[level].everyday}`}
            selected={value === level}
            onPress={() => onChange(level)}
          />
        </ListGroup>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[1] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], paddingTop: space[1] },
});

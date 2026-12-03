import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { readingOf, startOfLocalDate } from '@abnehm/clock';
import { LocalDate } from '@abnehm/contracts/base';

import { useClock } from '../clock/clock-context';
import { DateTimePicker, space, Text } from '../design';
import { bodyDataTexts as texts } from './texts';

// Eingaben der Körperdaten, gemeinsam für Onboarding-Schritt 3 und den Bereich „Körperdaten & Neuberechnung“
// der Seite „Ziele“ (#148).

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

const styles = StyleSheet.create({
  group: { gap: space[1] },
});

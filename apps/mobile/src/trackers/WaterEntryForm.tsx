import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { isInFuture, isValidWaterAmount } from '@abnehm/contracts/tracker-rules';

import { useClock } from '../clock/clock-context';
import { Button, DateTimePicker, ProblemMessage, space, Text, TextField } from '../design';
import { SheetLayout } from './SheetLayout';
import type { Trackers } from './trackers';
import { useTrackerCommand } from './use-tracker-command';
import { waterTexts } from './water-texts';

// Formular-Sheet des Wasser-Detailbildschirms (Spezifikation 3, Abschnitte 4 und 5; #38).
//
// Ohne `entry` ist es „Eigene Menge“: ein Zahlenfeld in ml (1–3000), „Speichern“ bucht auf den gezeigten
// Tag, an einem früheren Tag zur Uhrzeit von jetzt (#172). Mit `entry` bearbeitet es einen Eintrag: Menge
// und Zeitpunkt sind vorausgefüllt, der Zeitpunkt legt Uhrzeit und Tag fest; „Speichern“ ändert ihn,
// „Löschen“ löscht ihn ohne Bestätigungsdialog. Nach jedem Befehl schließt das Sheet, und der Meldungs-Host
// zeigt die Meldung mit „Rückgängig“. Titel und Felder scrollen, die Aktionen stehen als fester Fuß darunter
// (`SheetLayout`), damit sie bei offener Tastatur und auf dem iPhone SE erreichbar bleiben.

/** Ein Wassereintrag, den das Formular bearbeitet; die Uhrzeit zeigt es in der Zone seiner Anlage. */
export type EditedWater = Readonly<{ id: EntityId; ml: number; loggedAt: Instant; timeZone: TimeZone }>;

/** Was das Formular vom Tracker-Modul braucht. */
export type WaterFormTrackers = Pick<Trackers, 'addWater' | 'updateWater' | 'deleteWater' | 'undo' | 'expire'>;

export type WaterEntryFormProps = {
  trackers: WaterFormTrackers;
  /** Überschrift des Sheets, etwa „Eigene Menge“ oder „Eintrag bearbeiten“. */
  title: string;
  /** Bearbeitet diesen Eintrag, statt eine eigene Menge zu buchen. */
  entry?: EditedWater;
  /** Früherer Tag, auf den „Eigene Menge“ bucht; ohne ihn bucht es jetzt. */
  localDate?: LocalDate;
  /** Gebucht, gespeichert oder gelöscht; der Aufrufer schließt das Sheet. */
  onSaved: () => void;
};

type Problem = 'invalidAmount' | 'futureTime';

/** Ganze ml ohne Vorzeichen und Nachkommastellen, etwa „330“; sonst `null`. Den Bereich prüfen die Tracker-Regeln. */
function wholeMl(text: string): number | null {
  return /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : null;
}

export function WaterEntryForm({ trackers, title, entry, localDate, onSaved }: WaterEntryFormProps) {
  const clock = useClock();
  const run = useTrackerCommand(trackers);
  const [text, setText] = useState(entry === undefined ? '' : String(entry.ml));
  const [loggedAt, setLoggedAt] = useState<Instant | null>(entry?.loggedAt ?? null);
  const [problems, setProblems] = useState<ReadonlySet<Problem>>(new Set());
  const now = clock.read();

  const solve = (solved: Problem) => setProblems((current) => new Set([...current].filter((problem) => problem !== solved)));

  const save = () => {
    const ml = wholeMl(text);
    const found = new Set<Problem>();
    if (ml === null || !isValidWaterAmount(ml)) found.add('invalidAmount');
    if (loggedAt !== null && isInFuture(loggedAt, clock.read().instant)) found.add('futureTime');
    setProblems(found);
    if (found.size > 0 || ml === null) return;
    if (entry !== undefined && loggedAt !== null) return run(() => trackers.updateWater(entry.id, { ml, loggedAt }), onSaved);
    run(() => trackers.addWater(localDate === undefined ? { ml } : { ml, localDate }), onSaved);
  };

  const actions = (
    <>
      <Button label={waterTexts.save} block onPress={save} />
      {entry !== undefined ? <Button variant="text" label={waterTexts.delete} block onPress={() => run(() => trackers.deleteWater(entry.id), onSaved)} /> : null}
    </>
  );
  return (
    <SheetLayout title={title} actions={actions}>
      <TextField
        label={waterTexts.amountLabel}
        kind="number"
        unit="ml"
        value={text}
        onChangeText={(next) => {
          setText(next);
          solve('invalidAmount');
        }}
        problem={problems.has('invalidAmount') ? waterTexts.invalidAmount : undefined}
      />
      {entry !== undefined && loggedAt !== null ? (
        <View style={styles.group}>
          {/* Sichtbar beschriftet: Der native Picker auf iOS zeigt nur Datum und Uhrzeit. */}
          <Text variant="label" importantForAccessibility="no">
            {waterTexts.timeLabel}
          </Text>
          <DateTimePicker
            label={waterTexts.timeLabel}
            mode="datetime"
            value={loggedAt}
            onChange={(next) => {
              setLoggedAt(next);
              solve('futureTime');
            }}
            timeZone={entry.timeZone}
            maximum={now.instant}
          />
          {problems.has('futureTime') ? <ProblemMessage text={waterTexts.futureTime} /> : null}
        </View>
      ) : null}
    </SheetLayout>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[2] },
});

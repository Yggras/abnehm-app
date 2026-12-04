import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { localDateAfter, type LocalDate } from '@abnehm/contracts/base';

import { Card, Chip, ListGroup, ListRow, Sheet, space, Text } from '../design';
import { PeriodSwitch, ProgressSummary } from './DetailSummary';
import { useTrackerCommand } from './use-tracker-command';
import type { WaterDay, WaterListEntry } from './water-day';
import { WaterEntryForm, type EditedWater, type WaterFormTrackers } from './WaterEntryForm';
import { waterTexts } from './water-texts';

// Inhalt des Wasser-Detailbildschirms `capture.water` (Spezifikation 3, Abschnitt 5; #38), von oben nach
// unten: Tageswechsel, Fortschritt „0,8 von 1,5 l“ samt den Schnellwahl-Chips Glas 250 ml, Flasche 500 ml und
// „Eigene Menge“ und die Einträge des gewählten Tags mit Uhrzeit und Menge. Geblättert wird nur in die
// Vergangenheit und zurück bis heute. An einem früheren Tag buchen die Chips auf diesen Tag, zur Uhrzeit von
// jetzt (Nutzerentscheidung in #172). Ein Eintrag öffnet das Bearbeitungs-Sheet; nirgends gibt es einen
// Bestätigungsdialog, jede Buchung und Korrektur bietet „Rückgängig“.

export type WaterDayContentProps = {
  day: WaterDay;
  trackers: WaterFormTrackers;
  /** Blättert zu diesem Tag; `null` ist heute. */
  onDay: (localDate: LocalDate | null) => void;
};

/** Welches Sheet offen ist: „Eigene Menge“ oder ein Eintrag zum Bearbeiten. */
type OpenSheet = Readonly<{ type: 'custom' }> | Readonly<{ type: 'edit'; entry: EditedWater }>;

export function WaterDayContent({ day, trackers, onDay }: WaterDayContentProps) {
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const close = () => setSheet(null);
  /** Der Tag, auf den gebucht wird; heute ohne, damit „jetzt“ auch über Mitternacht gilt. */
  const bookingDay = day.isToday ? undefined : day.localDate;
  return (
    <>
      <DaySwitch day={day} onDay={onDay} />
      <DaySummary day={day} trackers={trackers} bookingDay={bookingDay} onCustom={() => setSheet({ type: 'custom' })} />
      {day.entries.length === 0 ? (
        <Card variant="empty">
          <Text>{waterTexts.empty(day.isToday)}</Text>
        </Card>
      ) : (
        <ListGroup>
          {day.entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onEdit={() => setSheet({ type: 'edit', entry: editedOf(entry) })} />
          ))}
        </ListGroup>
      )}
      <Sheet visible={sheet !== null} onClose={close} height="full">
        {sheet?.type === 'custom' ? <WaterEntryForm trackers={trackers} title={waterTexts.custom} localDate={bookingDay} onSaved={close} /> : null}
        {sheet?.type === 'edit' ? <WaterEntryForm key={sheet.entry.id} trackers={trackers} title={waterTexts.editTitle} entry={sheet.entry} onSaved={close} /> : null}
      </Sheet>
    </>
  );
}

/**
 * Tagesstand: die Menge groß wie auf dem Mini-Tracker, darunter der Balken bis zum Wasserziel, die Schnellwahl
 * und der Satz, was als Wasser zählt (Impeccable-Kritik von #171).
 */
function DaySummary({ day, trackers, bookingDay, onCustom }: { day: WaterDay; trackers: WaterFormTrackers; bookingDay: LocalDate | undefined; onCustom: () => void }) {
  const run = useTrackerCommand(trackers);
  const target = day.targetMl;
  /** Bucht die Menge eines Chips und zeigt „+250 ml Wasser · Rückgängig“. */
  const book = (ml: number) => run(() => trackers.addWater(bookingDay === undefined ? { ml } : { ml, localDate: bookingDay }));
  return (
    <ProgressSummary
      total={waterTexts.liters(day.countedMl)}
      of={target === null ? waterTexts.thisDay : waterTexts.ofTarget(target)}
      progress={target === null ? null : { label: waterTexts.barLabel, value: day.countedMl, target, valueText: waterTexts.progress(day.countedMl, target) }}
    >
      <View style={styles.chips}>
        <Chip selection="action" label={waterTexts.glass} onPress={() => book(250)} />
        <Chip selection="action" label={waterTexts.bottle} onPress={() => book(500)} />
        <Chip selection="action" label={waterTexts.custom} onPress={onCustom} />
      </View>
      <Text variant="caption" tone="inkMuted">
        {waterTexts.counts}
      </Text>
    </ProgressSummary>
  );
}

/** Voriger und nächster Tag; über heute hinaus geht es nicht. */
function DaySwitch({ day, onDay }: Pick<WaterDayContentProps, 'day' | 'onDay'>) {
  const next = localDateAfter(day.localDate, 1);
  return (
    <PeriodSwitch
      title={waterTexts.dayTitle(day.localDate, day.today)}
      spokenTitle={waterTexts.daySpoken(day.localDate, day.today)}
      previousLabel={waterTexts.previousDay}
      nextLabel={waterTexts.nextDay}
      isLatest={day.isToday}
      onPrevious={() => onDay(localDateAfter(day.localDate, -1))}
      onNext={() => onDay(next >= day.today ? null : next)}
    />
  );
}

function EntryRow({ entry, onEdit }: { entry: WaterListEntry; onEdit: () => void }) {
  return <ListRow icon="drop" title={waterTexts.time(entry)} value={waterTexts.amount(entry.ml)} accessibilityLabel={waterTexts.entrySpoken(entry)} onPress={onEdit} />;
}

function editedOf({ id, ml, loggedAt, timeZone }: WaterListEntry): EditedWater {
  return { id, ml, loggedAt, timeZone };
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});

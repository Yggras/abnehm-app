import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card, Icon, IconButton, ProgressBar, space, Text } from '../design';

// Gemeinsame Teile der Tracker-Detailbildschirme (Spezifikation 3, Abschnitt 5): der Blätter-Kopf und die
// Stand-Karte. Wasser blättert nach Tagen (#172), Sport nach Wochen (#174); Texte und Werte kommen vom
// jeweiligen Bildschirm.

const reachedText = 'erreicht';

export type PeriodSwitchProps = {
  /** Sichtbarer Titel, etwa „Gestern“ oder „KW 42“. */
  title: string;
  /** Titel für Screenreader, etwa „Gestern, 13.10.“. */
  spokenTitle: string;
  previousLabel: string;
  nextLabel: string;
  /** Der jüngste Zeitraum: über ihn hinaus geht es nicht. */
  isLatest: boolean;
  onPrevious: () => void;
  onNext: () => void;
};

/** Voriger und nächster Zeitraum; über den jüngsten hinaus geht es nicht. */
export function PeriodSwitch({ title, spokenTitle, previousLabel, nextLabel, isLatest, onPrevious, onNext }: PeriodSwitchProps) {
  return (
    <View style={styles.switch}>
      <IconButton icon="back" accessibilityLabel={previousLabel} onPress={onPrevious} />
      <Text variant="headline" accessibilityRole="header" accessibilityLabel={spokenTitle} style={styles.title}>
        {title}
      </Text>
      <IconButton icon="chevron" accessibilityLabel={nextLabel} disabled={isLatest} onPress={onNext} />
    </View>
  );
}

export type ProgressSummaryProps = {
  /** Der Stand groß wie auf dem Mini-Tracker, etwa „1,3 l“ oder „75 min“. */
  total: string;
  /** Der Bezug daneben, etwa „von 2,5 l“; ohne Ziel etwa „an diesem Tag“. */
  of: string;
  /** Balken bis zum Ziel; ohne gültiges Ziel fehlt er. */
  progress: Readonly<{ label: string; value: number; target: number; valueText: string }> | null;
  /** Aktionen und Hinweise unter dem Balken. */
  children?: ReactNode;
};

/** Stand-Karte: Stand, Bezug, „erreicht“ ab dem Ziel, Balken und darunter die Aktionen des Bildschirms. */
export function ProgressSummary({ total, of, progress, children }: ProgressSummaryProps) {
  const reached = progress !== null && progress.target > 0 && progress.value >= progress.target;
  return (
    <Card>
      <View style={styles.summary}>
        <View style={styles.total}>
          <Text variant="numberXl">{total}</Text>
          <Text tone="inkMuted">{of}</Text>
          {reached ? (
            <View style={styles.reached}>
              <Icon name="check" size="sm" tone="success" />
              <Text variant="label" tone="success">
                {reachedText}
              </Text>
            </View>
          ) : null}
        </View>
        {progress !== null ? <ProgressBar label={progress.label} value={progress.value} target={progress.target} valueText={progress.valueText} legend={false} /> : null}
        {children}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  title: { flex: 1, textAlign: 'center' },
  summary: { gap: space[3] },
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space[2] },
  reached: { flexDirection: 'row', alignItems: 'center', gap: space[1] },
});

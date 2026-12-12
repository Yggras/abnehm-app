import { DashPathEffect, useFont } from '@shopify/react-native-skia';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { CartesianChart, Line, Scatter } from 'victory-native';

import { localDateAfter, localDaysBetween } from '@abnehm/contracts/base';

import { color, skiaLabelFontSource, textScale, type as typeTokens } from '../design';
import { shortDate } from './entry-texts';
import type { WeightChartSeries } from './weight-chart';

// Diagramm-Hülle um Victory Native 42.x (Spezifikation 3, Abschnitt 5; #41, #177). Sie erhält bereits
// gefilterte Reihen in kg und zeichnet nur: Tagesgewichte als Punkte in `chart-day`, Trendwerte als Linie
// in `chart-trend` (3 dp) und das Zielgewicht gestrichelt in `chart-goal` (1,5 dp). Nach außen gibt sie
// keine Bibliothekstypen. Für Screenreader ist das Diagramm ein Bild mit der Textzusammenfassung als Name.

export type WeightChartProps = {
  series: WeightChartSeries;
  /** Zugängliche Beschreibung, etwa aus `chartSummary`. */
  summary: string;
};

type Row = { day: number; dayKg: number | null; trendKg: number | null; goalKg: number | null };

const strokes = { trend: 3, goal: 1.5 } as const;
const dotRadius = 4;
const goalDash = [6, 4];
const chartHeight = 220;
/** Abstand der Reihen zum Rand in dp, damit Punkte am Rand nicht abgeschnitten werden. */
const edge = 8;

export function WeightChart({ series, summary }: WeightChartProps) {
  // Achsenbeschriftung wie `caption`, mit der Systemschrift bis zum Faktor 2,0 vergrößert.
  const { fontScale } = useWindowDimensions();
  const font = useFont(skiaLabelFontSource, typeTokens.caption.fontSize * Math.min(Math.max(fontScale, 1), textScale.max));
  const span = localDaysBetween(series.from, series.to);
  const rows = rowsOf(series, span);
  const showsTrend = series.trend.length > 0;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={summary} style={styles.chart}>
      <CartesianChart
        data={rows}
        xKey="day"
        yKeys={['dayKg', 'trendKg', 'goalKg']}
        domain={{ x: [0, span], y: kgDomain(rows) }}
        domainPadding={{ left: edge, right: edge, top: edge, bottom: edge }}
        xAxis={{ font, tickCount: 4, labelColor: color.inkMuted, lineColor: color.chartGrid, formatXLabel: (day) => shortDate(localDateAfter(series.from, Math.round(day))) }}
        yAxis={[{ font, tickCount: 4, labelColor: color.inkMuted, lineColor: color.chartGrid, formatYLabel: (kg) => kgLabel(kg ?? 0) }]}
        frame={{ lineColor: color.chartGrid }}
      >
        {({ points }) => (
          <>
            {series.goalKg !== null ? (
              <Line points={points.goalKg} color={color.chartGoal} strokeWidth={strokes.goal} connectMissingData>
                <DashPathEffect intervals={goalDash} />
              </Line>
            ) : null}
            {showsTrend ? <Line points={points.trendKg} color={color.chartTrend} strokeWidth={strokes.trend} strokeCap="round" strokeJoin="round" connectMissingData /> : null}
            <Scatter points={points.dayKg} color={color.chartDay} radius={dotRadius} />
          </>
        )}
      </CartesianChart>
    </View>
  );
}

/**
 * Eine Zeile je Tag mit Tagesgewicht, dazu der erste und der letzte Tag des Zeitraums, damit die Linie des
 * Zielgewichts über die ganze Breite reicht.
 */
function rowsOf(series: WeightChartSeries, span: number): Row[] {
  const trendOn = new Map(series.trend.map((point) => [point.day, point.kg]));
  const rows = new Map<number, Row>();
  for (const point of series.days) rows.set(point.day, { day: point.day, dayKg: point.kg, trendKg: trendOn.get(point.day) ?? null, goalKg: series.goalKg });
  if (series.goalKg !== null) {
    for (const day of [0, span]) if (!rows.has(day)) rows.set(day, { day, dayKg: null, trendKg: null, goalKg: series.goalKg });
  }
  return [...rows.values()].sort((a, b) => a.day - b.day);
}

/** Wertebereich in ganzen kg mit mindestens 0,5 kg Luft über und unter allen Werten. */
function kgDomain(rows: readonly Row[]): [number, number] {
  const values = rows.flatMap((row) => [row.dayKg, row.trendKg, row.goalKg]).filter((kg): kg is number => kg !== null);
  return [Math.floor(Math.min(...values) - 0.5), Math.ceil(Math.max(...values) + 0.5)];
}

function kgLabel(kg: number): string {
  return kg.toLocaleString('de-DE', { maximumFractionDigits: 1 });
}

const styles = StyleSheet.create({
  chart: { height: chartHeight },
});

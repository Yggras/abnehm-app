import type { ReactNode } from 'react';
import { DashPathEffect } from '@shopify/react-native-skia';
import { StyleSheet, View } from 'react-native';
import { CartesianChart, Line, Scatter } from 'victory-native';

import { localDateAfter, localDaysBetween } from '@abnehm/contracts/base';

import { color, space, Text, useSkiaLabelFont } from '../design';
import { shortDate } from './entry-texts';
import type { WeightChartSeries } from './weight-chart';
import { axisKgText, weightTexts } from './weight-texts';

// Diagramm-Hülle um Victory Native 42.x (Spezifikation 3, Abschnitt 5; #41, #177). Sie erhält bereits
// gefilterte Reihen in g, rechnet sie für die Achse in kg um und zeichnet nur: Tagesgewichte als Punkte in `chart-day`, Trendwerte als Linie
// in `chart-trend` (3 dp) und das Zielgewicht gestrichelt in `chart-goal` (1,5 dp). Nach außen gibt sie
// keine Bibliothekstypen. Für Screenreader ist das Diagramm ein Bild mit der Textzusammenfassung als Name.
//
// Impeccable-Kritik auf Gerätebildern (#177): Der Trend ist das Signal, die Punkte sind die Schwankung. Deshalb
// liegt die Trendlinie über den Punkten, und die Punkte sind kleiner und gedämpft. Eine Legende unter dem
// Diagramm benennt die Zeichen, das Zielgewicht mit seinem Wert. Liegt das Ziel mehr als 5 kg neben den Werten
// (`GoalPlacement`), zeichnet die Hülle keine Ziellinie und bildet den Maßstab nur aus den Werten, damit der
// Verlauf nicht flach wird; die Legende nennt das Ziel dann mit Richtung.

export type WeightChartProps = {
  series: WeightChartSeries;
  /** Zugängliche Beschreibung, etwa aus `chartSummary`. */
  summary: string;
};

type Row = { day: number; dayKg: number | null; trendKg: number | null; goalKg: number | null };

const strokes = { trend: 3, goal: 1.5 } as const;
const dotRadius = 3;
/** Deckkraft der Punkte, damit die Trendlinie vorn liegt (Designwert dieses Tickets, nicht belegt). */
const dotOpacity = 0.6;
/** Strich und Lücke der Ziellinie in dp. */
const dash = { on: 6, off: 4 } as const;
const goalDash = [dash.on, dash.off];
const chartHeight = 220;
/** Abstand der Reihen zum Rand in dp, damit Punkte am Rand nicht abgeschnitten werden. */
const edge = 8;

export function WeightChart({ series, summary }: WeightChartProps) {
  const font = useSkiaLabelFont();
  const span = localDaysBetween(series.from, series.to);
  const rows = rowsOf(series, span);
  const hasTrendLine = series.trend.length > 0;
  const goalKg = goalInView(series);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={summary} style={styles.figure}>
      <View style={styles.chart}>
        <CartesianChart
          data={rows}
          xKey="day"
          yKeys={['dayKg', 'trendKg', 'goalKg']}
          domain={{ x: [0, span], y: kgDomain(rows) }}
          domainPadding={{ left: edge, right: edge, top: edge, bottom: edge }}
          xAxis={{ font, tickCount: 4, labelColor: color.inkMuted, lineColor: color.chartGrid, formatXLabel: (day) => shortDate(localDateAfter(series.from, Math.round(day))) }}
          yAxis={[{ font, tickCount: 4, labelColor: color.inkMuted, lineColor: color.chartGrid, formatYLabel: (kg) => axisKgText(kg ?? 0) }]}
          frame={{ lineColor: color.chartGrid }}
        >
          {({ points }) => (
            <>
              {goalKg !== null ? (
                <Line points={points.goalKg} color={color.chartGoal} strokeWidth={strokes.goal} connectMissingData>
                  <DashPathEffect intervals={goalDash} />
                </Line>
              ) : null}
              <Scatter points={points.dayKg} color={color.chartDay} radius={dotRadius} opacity={dotOpacity} />
              {hasTrendLine ? <Line points={points.trendKg} color={color.chartTrend} strokeWidth={strokes.trend} strokeCap="round" strokeJoin="round" connectMissingData /> : null}
            </>
          )}
        </CartesianChart>
      </View>
      <Legend hasTrendLine={hasTrendLine} goal={series.goal} />
    </View>
  );
}

/**
 * Legende der gezeigten Zeichen; Teil des Bildes, ihren Inhalt sagt die Textzusammenfassung. Ein Ziel außerhalb
 * des Ausschnitts steht nur als Text mit Richtung, ohne Linienzeichen.
 */
function Legend({ hasTrendLine, goal }: { hasTrendLine: boolean; goal: WeightChartSeries['goal'] }) {
  return (
    <View testID="weight-chart-legend" style={styles.legend}>
      <LegendItem mark={<View style={styles.dot} />} label={weightTexts.dayWeightLabel} />
      {hasTrendLine ? <LegendItem mark={<View style={styles.trendMark} />} label={weightTexts.chartTrend} /> : null}
      {goal !== null ? (
        <LegendItem mark={goal.placement === 'im_ausschnitt' ? <GoalMark /> : null} label={weightTexts.chartGoal(goal.weightG, goal.placement)} />
      ) : null}
    </View>
  );
}

function GoalMark() {
  return (
    <View style={styles.goalMark}>
      {goalDashes.map((index) => (
        <View key={index} style={styles.goalDash} />
      ))}
    </View>
  );
}

function LegendItem({ mark, label }: { mark: ReactNode; label: string }) {
  return (
    <View style={styles.legendItem}>
      {mark}
      <Text variant="caption" tone="inkMuted">
        {label}
      </Text>
    </View>
  );
}

/** Zwei Striche wie die Ziellinie; zusammen mit der Lücke genau `markWidth` breit. */
const goalDashes = [0, 1];

/**
 * Eine Zeile je Tag mit Tagesgewicht, dazu der erste und der letzte Tag des Zeitraums, damit die Linie des
 * Zielgewichts über die ganze Breite reicht.
 */
function rowsOf(series: WeightChartSeries, span: number): Row[] {
  const goalKg = goalInView(series);
  const trendOn = new Map(series.trend.map((point) => [point.day, kgOf(point.weightG)]));
  const rows = new Map<number, Row>();
  for (const point of series.days) rows.set(point.day, { day: point.day, dayKg: kgOf(point.weightG), trendKg: trendOn.get(point.day) ?? null, goalKg });
  if (goalKg !== null) {
    for (const day of [0, span]) if (!rows.has(day)) rows.set(day, { day, dayKg: null, trendKg: null, goalKg });
  }
  return [...rows.values()].sort((a, b) => a.day - b.day);
}

/** Zielgewicht in kg, wenn es im Ausschnitt liegt; sonst zeichnet die Hülle keine Linie und rechnet es nicht in den Maßstab. */
function goalInView(series: WeightChartSeries): number | null {
  return series.goal !== null && series.goal.placement === 'im_ausschnitt' ? kgOf(series.goal.weightG) : null;
}

function kgOf(weightG: number): number;
function kgOf(weightG: number | null): number | null;
function kgOf(weightG: number | null): number | null {
  return weightG === null ? null : weightG / 1000;
}

/** Wertebereich in ganzen kg mit mindestens 0,5 kg Luft über und unter allen Werten. */
function kgDomain(rows: readonly Row[]): [number, number] {
  const values = rows.flatMap((row) => [row.dayKg, row.trendKg, row.goalKg]).filter((kg): kg is number => kg !== null);
  return [Math.floor(Math.min(...values) - 0.5), Math.ceil(Math.max(...values) + 0.5)];
}

/** Breite der Linienzeichen in der Legende: zwei Striche der Ziellinie samt Lücke. */
const markWidth = 2 * dash.on + dash.off;

const styles = StyleSheet.create({
  figure: { gap: space[3] },
  chart: { height: chartHeight },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[4], rowGap: space[1] },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  dot: { width: dotRadius * 2, height: dotRadius * 2, borderRadius: dotRadius, backgroundColor: color.chartDay, opacity: dotOpacity },
  trendMark: { width: markWidth, height: strokes.trend, borderRadius: strokes.trend / 2, backgroundColor: color.chartTrend },
  goalMark: { width: markWidth, flexDirection: 'row', gap: dash.off },
  goalDash: { width: dash.on, height: strokes.goal, backgroundColor: color.chartGoal },
});

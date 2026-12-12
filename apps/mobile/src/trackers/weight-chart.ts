import { localDateAfter, localDaysBetween, LocalDate } from '@abnehm/contracts/base';
import { showsTrend } from '@abnehm/contracts/tracker-rules';

import type { WeightDay } from './weight-detail';

// Reihen des Gewichtsdiagramms (Spezifikation 3, Abschnitt 5; #177): Aus allen Tagesgewichten des
// Lesemodells werden die eines Zeitraums, in kg. Die Diagramm-Hülle (`WeightChart`) zeichnet sie nur noch.

export const chartRanges = ['4_wochen', '3_monate', 'alles'] as const;
export type ChartRange = (typeof chartRanges)[number];

/** Standardzeitraum laut Spezifikation 3, Abschnitt 5. */
export const defaultChartRange: ChartRange = '3_monate';

/** Ein Wert im Diagramm: `day` zählt die Tage ab Beginn des Zeitraums (0 = erster Tag). */
export type ChartPoint = Readonly<{ day: number; kg: number }>;

export type WeightChartSeries = Readonly<{
  /** Erster und letzter Tag des Zeitraums, beide eingeschlossen; der letzte ist heute. */
  from: LocalDate;
  to: LocalDate;
  /** Tagesgewichte im Zeitraum. */
  days: readonly ChartPoint[];
  /** Trendwerte an den Tagen mit Tagesgewicht; leer unter drei Tagesgewichten insgesamt. */
  trend: readonly ChartPoint[];
  goalKg: number | null;
}>;

/** Tage eines Zeitraums für „4 Wochen“ (Spezifikation 3, Abschnitt 5). */
const fourWeeksDays = 28;

/**
 * Die Reihen eines Zeitraums bis heute:
 * - 4 Wochen: die letzten 28 Tage;
 * - 3 Monate: drei Kalendermonate, also ab dem Tag nach demselben Tag vor drei Monaten (am 14.10. ab dem
 *   15.07.; fehlt der Tag im Monat, zählt dessen letzter, am 31.05. also ab dem 01.03.);
 * - Alles: ab dem ersten Tagesgewicht, mindestens aber 4 Wochen, damit wenige Messungen nicht am Rand kleben
 *   (Designwert dieses Tickets, nicht belegt).
 *
 * Der Trend erscheint erst ab drei Tagesgewichten insgesamt, wie im Kopfbereich (`showsTrend`).
 */
export function weightChartSeries(
  { today, days, goalWeightG }: Readonly<{ today: LocalDate; days: readonly WeightDay[]; goalWeightG: number | null }>,
  range: ChartRange,
): WeightChartSeries {
  const from = rangeStart(range, today, days[0]?.localDate ?? null);
  const visible = days.filter((day) => day.localDate >= from && day.localDate <= today);
  const point = (day: WeightDay, grams: number): ChartPoint => ({ day: localDaysBetween(from, day.localDate), kg: grams / 1000 });
  return {
    from,
    to: today,
    days: visible.map((day) => point(day, day.dayWeightG)),
    trend: showsTrend(days.length) ? visible.map((day) => point(day, day.trendG)) : [],
    goalKg: goalWeightG === null ? null : goalWeightG / 1000,
  };
}

function rangeStart(range: ChartRange, today: LocalDate, firstDay: LocalDate | null): LocalDate {
  const fourWeeks = localDateAfter(today, -(fourWeeksDays - 1));
  switch (range) {
    case '4_wochen':
      return fourWeeks;
    case '3_monate':
      return localDateAfter(monthsBefore(today, 3), 1);
    case 'alles':
      return firstDay !== null && firstDay < fourWeeks ? firstDay : fourWeeks;
  }
}

/** Derselbe Tag `months` Monate früher; fehlt er im Monat, dessen letzter Tag. */
function monthsBefore(localDate: LocalDate, months: number): LocalDate {
  const [year, month, day] = localDate.split('-').map(Number) as [number, number, number];
  const index = year * 12 + (month - 1) - months;
  const first = monthStart(Math.floor(index / 12), (index % 12) + 1);
  const next = monthStart(Math.floor((index + 1) / 12), ((index + 1) % 12) + 1);
  return localDateAfter(first, Math.min(day, localDaysBetween(first, next)) - 1);
}

function monthStart(year: number, month: number): LocalDate {
  return LocalDate.parse(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`);
}

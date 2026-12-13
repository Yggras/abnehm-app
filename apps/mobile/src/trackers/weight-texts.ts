import type { LocalDate } from '@abnehm/contracts/base';
import { changeInTenthKg, type WeightChange } from '@abnehm/contracts/tracker-rules';

import { dayText, longDateText, thousandthsWithOneDecimal as kg } from '../shell/texts';
import type { ChartRange, GoalPlacement, WeightChartSeries } from './weight-chart';

// Texte des Gewicht-Detailbildschirms (Spezifikation 3, Abschnitt 5). Gewichte stehen in g und werden nur
// hier auf 0,1 kg gerundet. Veränderungen sind neutral formuliert: Ein steigender Trend ist eine Zahl mit
// Vorzeichen, ohne Wertung und ohne Warnfarbe.

const minus = '−';

/** Gewicht in kg mit einer Nachkommastelle, etwa „82,4 kg“. */
export const kgText = (weightG: number) => `${kg(weightG)} kg`;

/** kg mit einer Nachkommastelle und Vorzeichen, etwa „−0,8 kg“ oder „+0,3 kg“; 0,0 kg ohne Vorzeichen. */
function signedTenthKgText(changeKg: number, spoken: boolean): string {
  const sign = changeKg === 0 ? '' : changeKg < 0 ? (spoken ? 'minus ' : minus) : spoken ? 'plus ' : '+';
  return `${sign}${Math.abs(changeKg).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

/** Veränderung in g, gerundet wie `changeKg` (`changeInTenthKg`), etwa „−0,8 kg“. */
const signedKgText = (changeG: number) => signedTenthKgText(changeInTenthKg(changeG), false);

/** Zugänglich gesprochen: „minus 0,8 kg“ statt eines Strichs. */
const spokenSignedKg = (changeG: number) => signedTenthKgText(changeInTenthKg(changeG), true);

/** „Trend −0,4 kg in 2 Wochen“; ohne Messung in den letzten 14 Tagen ein Hinweis statt der Zahl. */
export function changeText(change: WeightChange): string {
  if (change.changeKg === null) return 'Für die Veränderung in 2 Wochen fehlt eine Messung der letzten 14 Tage.';
  return `Trend ${signedTenthKgText(change.changeKg, false)} in 2 Wochen`;
}

/** Zugänglicher Name von `changeText`. */
export function spokenChange(change: WeightChange): string {
  if (change.changeKg === null) return changeText(change);
  return `Trend ${signedTenthKgText(change.changeKg, true)} in 2 Wochen`;
}

/** Je Zeitraum: Name der Wahl, Anfang der Zusammenfassung und Hinweis ohne Tagesgewicht. */
const rangeTexts: Readonly<Record<ChartRange, Readonly<{ name: string; intro: string; empty: string }>>> = {
  '4_wochen': {
    name: '4 Wochen',
    intro: 'Gewichtsverlauf der letzten 4 Wochen',
    empty: 'In den letzten 4 Wochen gibt es kein Tagesgewicht.',
  },
  '3_monate': {
    name: '3 Monate',
    intro: 'Gewichtsverlauf der letzten 3 Monate',
    empty: 'In den letzten 3 Monaten gibt es kein Tagesgewicht.',
  },
  alles: { name: 'Alles', intro: 'Gesamter Gewichtsverlauf', empty: 'Noch kein Tagesgewicht bis heute.' },
};

const goalPlacementNames: Readonly<Record<GoalPlacement, string>> = { im_ausschnitt: '', darunter: ' (darunter)', darueber: ' (darüber)' };

/** Achsenbeschriftung in kg mit höchstens einer Nachkommastelle, etwa „95“ oder „92,5“. */
export const axisKgText = (kg: number) => kg.toLocaleString('de-DE', { maximumFractionDigits: 1 });

const dayWeightCount = (count: number) => (count === 1 ? '1 Tagesgewicht' : `${count} Tagesgewichte`);

export type ChartSummaryFacts = Readonly<{
  range: ChartRange;
  series: WeightChartSeries;
  /** Aktueller Trend samt Veränderung, wie im Kopfbereich; unter drei Tagesgewichten `null`. */
  trend: Readonly<{ trendG: number; change: WeightChange }> | null;
}>;

/**
 * Textzusammenfassung des Gewichtsdiagramms als zugängliche Beschreibung (Spezifikation 3, Abschnitt 5),
 * etwa „Gewichtsverlauf der letzten 3 Monate, 4 Tagesgewichte. Trend 79,2 kg, minus 0,8 kg in 2 Wochen,
 * Zielgewicht 75,0 kg.“
 */
export function chartSummary({ range, series, trend }: ChartSummaryFacts): string {
  const { intro } = rangeTexts[range];
  const count = series.days.length;
  if (count === 0) return `${intro}: kein Tagesgewicht.`;
  const goal = series.goal === null ? null : `Zielgewicht ${kgText(series.goal.weightG)}`;
  if (trend === null) {
    const last = series.days[count - 1]!;
    return [`${intro}, ${dayWeightCount(count)}, zuletzt ${kgText(last.weightG)}.`, weightTexts.belowThree, goal === null ? null : `${goal}.`]
      .filter(Boolean)
      .join(' ');
  }
  const change = trend.change.changeKg === null ? null : `${signedTenthKgText(trend.change.changeKg, true)} in 2 Wochen`;
  return `${intro}, ${dayWeightCount(count)}. ${[`Trend ${kgText(trend.trendG)}`, change, goal].filter(Boolean).join(', ')}.`;
}

export const weightTexts = {
  trendLabel: 'Trendgewicht',
  trendExplained: 'Geglättet aus deinen Tagesgewichten: Einzelne Tage schwanken, der Trend zeigt die Richtung.',
  dayWeightLabel: 'Tagesgewicht',
  dayWeightOn: (weightG: number, localDate: LocalDate, today: LocalDate) => `Tagesgewicht ${kgText(weightG)} · ${dayText(localDate, today)}`,
  sinceStart: (changeG: number) => `Seit Start ${signedKgText(changeG)}`,
  spokenSinceStart: (changeG: number) => `Seit Start ${spokenSignedKg(changeG)}`,
  forecast: (goalWeightG: number, localDate: LocalDate) => `Zielgewicht ${kgText(goalWeightG)} etwa am ${longDateText(localDate)}`,
  estimate: 'Schätzung',
  belowThree: 'Ab drei Tagesgewichten zeigen wir deinen Trend.',
  empty: 'Noch keine Messung. Trag dein Gewicht ein, dann siehst du hier deinen Verlauf.',
  add: 'Gewicht eintragen',
  measurements: 'Messungen',
  dayWeightMark: 'Tagesgewicht',
  editTitle: 'Messung bearbeiten',
  delete: 'Löschen',
  chartTitle: 'Verlauf',
  chartRange: 'Zeitraum',
  chartTrend: 'Trend',
  /** Legende des Zielgewichts; außerhalb des Ausschnitts mit Richtung, etwa „Zielgewicht 84,0 kg (darunter)“. */
  chartGoal: (goalWeightG: number, placement: GoalPlacement) => `Zielgewicht ${kgText(goalWeightG)}${goalPlacementNames[placement]}`,
  rangeName: (range: ChartRange) => rangeTexts[range].name,
  rangeEmpty: (range: ChartRange) => rangeTexts[range].empty,
  loading: 'Gewicht lädt …',
  failed: 'Das Gewicht lässt sich gerade nicht laden.',
} as const;

import { localDateAfter, type LocalDate } from '@abnehm/contracts/base';
import { waterAmountMl } from '@abnehm/contracts/tracker-rules';

import { thousandthsWithOneDecimal } from '../shell/texts';
import { dayText, shortDate, timeText } from './entry-texts';
import type { WaterListEntry } from './water-day';

// Texte des Wasser-Detailbildschirms (Spezifikation 3, Abschnitt 5; #38). Wasser steht in ml und wird nur
// hier in l mit einer Nachkommastelle umgerechnet (Spezifikation 3, Abschnitt 1).

/** Liter mit einer Nachkommastelle, etwa „0,8“. */
const liters = thousandthsWithOneDecimal;

export const waterTexts = {
  loading: 'Wasser lädt …',
  failed: 'Der Wassertag lässt sich gerade nicht laden.',
  previousDay: 'Voriger Tag',
  nextDay: 'Nächster Tag',
  barLabel: 'Wasser an diesem Tag',
  /** Groß neben dem Balken, etwa „0,8 l“. */
  liters: (ml: number) => `${liters(ml)} l`,
  /** Neben der großen Menge, etwa „von 1,5 l“; ohne gültige Zielversion „an diesem Tag“. */
  ofTarget: (targetMl: number) => `von ${liters(targetMl)} l`,
  thisDay: 'an diesem Tag',
  /** Wert des Fortschrittsbalkens, etwa „0,8 von 1,5 l“. */
  progress: (countedMl: number, targetMl: number) => `${liters(countedMl)} von ${liters(targetMl)} l`,
  reached: 'erreicht',
  glass: 'Glas 250 ml',
  bottle: 'Flasche 500 ml',
  custom: 'Eigene Menge',
  /**
   * Was als Wasser zählt (Spezifikation 3, Abschnitt 3; #38): jeder Eintrag hier, ohne Getränkearten;
   * kalorienhaltige Getränke aus der Ernährung zählen nicht (Impeccable-Kritik von #171).
   */
  counts: 'Jedes Getränk hier zählt voll. Kalorienhaltige Getränke aus der Ernährung zählen nicht mit.',
  empty: (isToday: boolean) => (isToday ? 'Heute noch kein Wasser eingetragen.' : 'An diesem Tag ist kein Wasser eingetragen.'),
  /** Überschrift des Tags, etwa „Heute“, „Gestern“ oder „Mo, 12.10.“. */
  dayTitle(localDate: LocalDate, today: LocalDate): string {
    const text = dayText(localDate, today);
    return text.charAt(0).toUpperCase() + text.slice(1);
  },
  /** Zugänglicher Name der Überschrift, etwa „Gestern, 13.10.“; das Datum steht sonst schon im Titel. */
  daySpoken(localDate: LocalDate, today: LocalDate): string {
    const title = waterTexts.dayTitle(localDate, today);
    return localDate === today || localDateAfter(localDate, 1) === today ? `${title}, ${shortDate(localDate)}` : title;
  },
  amount: (ml: number) => `${ml} ml`,
  /** Uhrzeit eines Eintrags in der Zone seiner Anlage, etwa „07:30“. */
  time: (entry: WaterListEntry) => timeText(entry.loggedAt, entry.timeZone),
  /** Zugänglicher Name einer Zeile, etwa „250 ml um 07:30“. */
  entrySpoken: (entry: WaterListEntry) => `${entry.ml} ml um ${timeText(entry.loggedAt, entry.timeZone)}`,
  editTitle: 'Eintrag bearbeiten',
  amountLabel: 'Menge',
  timeLabel: 'Getrunken am',
  save: 'Speichern',
  delete: 'Löschen',
  // Die Grenzen kommen aus den Tracker-Regeln, damit der Satz bei einer Änderung stimmt.
  invalidAmount: `Bitte eine Menge von ${waterAmountMl.min} bis ${waterAmountMl.max} ml eingeben.`,
  futureTime: 'Der Zeitpunkt liegt in der Zukunft. Bitte einen Zeitpunkt bis jetzt wählen.',
} as const;

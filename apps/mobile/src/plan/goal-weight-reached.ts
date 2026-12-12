import { readingOf, type Clock } from '@abnehm/clock';
import { EntityId, Instant, LocalDate } from '@abnehm/contracts/base';
import type { WeightTrendReader } from '@abnehm/contracts/ports';

import type { LocalDatabase, ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { updateOwnPerson, type SyncWriter } from '../sync';
import { readGoalVersionOn, readGoalVersionsAfter, type GoalVersionValues } from './plan-repository';
import type { BudgetNoticeReader } from './today-contributions';

// Zielgewicht erreicht (Spezifikation 1, Abschnitt 8; Vorentscheidung 3 in #57): Liegt der Gewichtstrend der
// Person erstmals auf oder unter dem Zielgewicht ihrer gültigen Zielversion mit Defizit, markiert das
// Plan-Modul das Zielgewicht an der Person. Bis zu ihrer Wahl zeigt die Ernährungskarte den Hinweis
// `goal_weight_reached`; die App wechselt nie von sich aus. Erreichen ist ein Gesundheitsergebnis: Die
// Markierung ist ein Person-Upsert und bringt weder Energie noch Insel-Ereignis, Check-in, Benachrichtigung
// oder Partnerprojektion. Den Trend liest es ausschließlich über `WeightTrendReader.latest`.
//
// Gewählt hat die Person, sobald eine Zielversion mit `valid_from` nach dem Tag der Markierung den
// Haltemodus oder ein anderes Zielgewicht trägt: „Gewicht halten“ oder „Neues Zielgewicht“, jeweils ab
// morgen. Eine solche Fassung ab morgen beendet den Hinweis schon heute. Fassungen mit demselben
// Zielgewicht und Defizit, etwa nach einer Wasseränderung, sind keine Wahl (Entscheidung in #152).

/** Warum die Prüfung nichts markiert hat. */
export type GoalWeightNotReachedReason =
  | 'ohne_person'
  | 'ohne_zielversion'
  /** Die heute gültige Zielversion hat kein Defizit. */
  | 'haltemodus'
  /** Dieses Zielgewicht ist schon markiert; eine weitere Prüfung feiert nicht noch einmal. */
  | 'bereits_markiert'
  /** Unter drei Tagesgewichten gibt es noch keinen Trend. */
  | 'kein_trend'
  | 'ueber_ziel'
  /** Während des Lesens hat sich die heute gültige Zielversion geändert; der nächste Auslöser prüft neu. */
  | 'plan_geaendert';

export type GoalWeightReachedCheck =
  | Readonly<{ type: 'markiert'; goalWeightG: number }>
  | Readonly<{ type: 'nicht_erreicht'; reason: GoalWeightNotReachedReason }>;

/** Lesemodell der Feier `plan.goal_reached`: offen, solange die Person noch nicht gewählt hat. */
export type GoalReachedView = Readonly<{ type: 'offen'; goalWeightG: number }> | Readonly<{ type: 'nicht_offen' }>;

type Prepared =
  | Readonly<{ type: 'fertig'; check: GoalWeightReachedCheck }>
  | Readonly<{ type: 'pruefen'; personId: EntityId; goalWeightG: number }>;

export type GoalWeightReached = Readonly<{
  check(weightTrendReader: Pick<WeightTrendReader, 'latest'>): Promise<GoalWeightReachedCheck>;
  /** Die offene Feier der Person an diesem Tag. */
  view(tx: ReadContext, personId: EntityId, localDate: LocalDate): GoalReachedView;
  /** Hinweis `goal_weight_reached` der Ernährungskarte, solange die Feier offen ist. */
  notice: BudgetNoticeReader<'goal_weight_reached'>;
}>;

export function createGoalWeightReached({ database, clock, writer }: Readonly<{ database: LocalDatabase; clock: Clock; writer: SyncWriter }>): GoalWeightReached {
  /** Die Prüfung an einem Tag: Was SQLite allein entscheidet, steht vor dem Lesen des Trends fest. */
  function prepare(tx: ReadContext, today: LocalDate): Prepared {
    const own = readOwnPerson(tx);
    if (own === undefined) return { type: 'fertig', check: notReached('ohne_person') };
    const personId = EntityId.parse(own.id);
    const goal = readGoalVersionOn(tx, personId, today)?.values;
    if (goal === undefined) return { type: 'fertig', check: notReached('ohne_zielversion') };
    if (!hasDeficit(goal)) return { type: 'fertig', check: notReached('haltemodus') };
    if (own.goalWeightReachedG === goal.goalWeightG) return { type: 'fertig', check: notReached('bereits_markiert') };
    return { type: 'pruefen', personId, goalWeightG: goal.goalWeightG };
  }

  function view(tx: ReadContext, personId: EntityId, localDate: LocalDate): GoalReachedView {
    const own = readOwnPerson(tx);
    if (own === undefined || own.id !== personId || own.goalWeightReachedG === null || own.goalWeightReachedAt === null) return { type: 'nicht_offen' };
    const markedG = own.goalWeightReachedG;
    const goal = readGoalVersionOn(tx, personId, localDate)?.values;
    if (goal === undefined || !hasDeficit(goal) || goal.goalWeightG !== markedG) return { type: 'nicht_offen' };
    const markedOn = LocalDate.parse(readingOf(Instant.parse(own.goalWeightReachedAt), clock.read().timeZone).localDate);
    const chosen = readGoalVersionsAfter(tx, personId, markedOn).some((later) => !hasDeficit(later) || later.goalWeightG !== markedG);
    return chosen ? { type: 'nicht_offen' } : { type: 'offen', goalWeightG: markedG };
  }

  return {
    async check(weightTrendReader) {
      const reading = clock.read();
      const today = LocalDate.parse(reading.localDate);
      const at = Instant.parse(reading.instant);
      const prepared = database.read((tx) => prepare(tx, today));
      if (prepared.type === 'fertig') return prepared.check;
      const latest = await weightTrendReader.latest(prepared.personId);
      if (latest.trend.type !== 'verfuegbar') return notReached('kein_trend');
      if (latest.trend.trendG > prepared.goalWeightG) return notReached('ueber_ziel');
      return database.transaction((tx): GoalWeightReachedCheck => {
        // Zwischen Lesen und Schreiben kann ein anderer Auslöser markiert oder die Person neue Ziele gewählt haben.
        const again = prepare(tx, today);
        if (again.type === 'fertig') return again.check;
        if (again.goalWeightG !== prepared.goalWeightG) return notReached('plan_geaendert');
        mark(tx, again.goalWeightG, at);
        return { type: 'markiert', goalWeightG: again.goalWeightG };
      });
    },

    view,

    notice(tx, personId, localDate) {
      if (view(tx, personId, localDate).type !== 'offen') return null;
      return { type: 'goal_weight_reached', action: { actionId: 'plan.open_goal_reached', target: { type: 'plan.goal_reached' } } };
    },
  };

  /** Markiert Zielgewicht und Zeitpunkt samt Person-Upsert in derselben Transaktion. */
  function mark(tx: TransactionContext, goalWeightG: number, at: Instant): void {
    updateOwnPerson(tx, writer, { goalWeightReachedG: goalWeightG, goalWeightReachedAt: at }, at);
  }
}

/** Ob die Zielversion ein Defizit hat; im Haltemodus hat sie keines (Spezifikation 1, Abschnitt 3). */
function hasDeficit(goal: GoalVersionValues): boolean {
  return goal.deficitMilliKcal !== null;
}

function notReached(reason: GoalWeightNotReachedReason): GoalWeightReachedCheck {
  return { type: 'nicht_erreicht', reason };
}

import type { Clock } from '@abnehm/clock';
import { EntityId, LocalDate, localDateAfter, Weekday } from '@abnehm/contracts/base';
import { sportSessionThreshold } from '@abnehm/contracts/goal-calculator';
import { sportDayCountOf, type WeeklyPlanDays } from '@abnehm/contracts/plan';

import type { LocalDatabase, ReadContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import type { Refresh, Source } from '../shell/followed-source';
import { observeWithRefresh } from '../shell/observed-reading';
import { readGoalVersionOn, readWeeklyPlanOn } from './plan-repository';
import { freeWeeklyPlan, sameWeeklyPlanDay, type WeeklyPlanInput } from './weekly-plan';

// Lesemodell der Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitte 3, 4 und 10; #149): der heute
// gültige Wochenplan, eine bevorstehende Fassung „ab morgen“ samt den Wochentagen, die sie ändert, und der
// ab morgen gültige Plan als Ausgangsentwurf für „Wochenplan ändern“. Die Schwelle der Sporteinheit rechnet
// `check` live mit dem Sportwochenziel der ab morgen gültigen Zielversion, denn ab dann gilt der neue Plan.

/** Der heute gültige Wochenplan und die bevorstehende Fassung, sofern sie erst morgen gilt und Wochentage ändert. */
export type WeeklyPlansAround = Readonly<{
  current: Readonly<{ validFrom: LocalDate; days: WeeklyPlanDays }> | null;
  upcoming: Readonly<{ validFrom: LocalDate; days: WeeklyPlanDays; changedWeekdays: readonly Weekday[] }> | null;
  /** Der ab morgen gültige Wochenplan; `null` ohne Plan. */
  next: WeeklyPlanDays | null;
}>;

export function readWeeklyPlansAround(tx: ReadContext, personId: EntityId, today: LocalDate): WeeklyPlansAround {
  const current = readWeeklyPlanOn(tx, personId, today);
  const next = readWeeklyPlanOn(tx, personId, localDateAfter(today, 1));
  const changedWeekdays =
    next === undefined || next.validFrom <= today
      ? []
      : Weekday.options.filter((weekday) => current === undefined || !sameWeeklyPlanDay(current.days[weekday], next.days[weekday]));
  return {
    current: current === undefined ? null : { validFrom: current.validFrom, days: current.days },
    upcoming: next !== undefined && changedWeekdays.length > 0 ? { validFrom: next.validFrom, days: next.days, changedWeekdays } : null,
    next: next?.days ?? null,
  };
}

/** Prüfung eines bearbeiteten Wochenplans, wie „Wochenplan ändern“ ihn ab morgen anlegen würde; schreibt nichts. */
export type WeeklyPlanCheck = Readonly<{
  /** Wochentage mit Baustein Sporteinheit. */
  sportDayCount: number;
  /** Schwelle der Sporteinheit in Minuten; ohne Sporttag `null`. */
  minimumSessionMinutes: number | null;
  /** Jeder Wochentag trägt drei verschiedene Bausteine. */
  valid: boolean;
}>;

export type WeeklyPlanSettings = Readonly<{
  /** Der heute gültige Wochenplan; `null`, falls der erste erst ab morgen gilt. */
  current: WeeklyPlanDays | null;
  /** Die Fassung ab morgen, sofern sie Wochentage ändert. */
  upcoming: Readonly<{ changedWeekdays: readonly Weekday[] }> | null;
  /** Der ab morgen gültige Wochenplan als Ausgangsentwurf für „Wochenplan ändern“. */
  draft: WeeklyPlanDays;
  /** Sportwochenziel der ab morgen gültigen Zielversion in Minuten. */
  weeklySportTargetMinutes: number;
  check(days: WeeklyPlanInput): WeeklyPlanCheck;
}>;

export type WeeklyPlanSettingsState =
  | Readonly<{ type: 'loading' }>
  /** Noch kein Plan; er entsteht im Onboarding. */
  | Readonly<{ type: 'ohne_plan' }>
  | Readonly<{ type: 'ready'; settings: WeeklyPlanSettings }>;

/**
 * Beobachtet das Lesemodell: neu bei jedem Commit der Kontodatenbank und auf Anstoß von `refresh`, etwa am
 * Tageswechsel. Ohne eigene Person lädt es.
 */
export function weeklyPlanSettingsSource(
  { database, clock }: Readonly<{ database: Pick<LocalDatabase, 'observe' | 'read'>; clock: Clock }>,
  refresh: Refresh,
): Source<WeeklyPlanSettingsState> {
  const read = (tx: ReadContext): WeeklyPlanSettingsState => {
    const own = readOwnPerson(tx);
    if (own === undefined) return { type: 'loading' };
    const personId = EntityId.parse(own.id);
    const today = LocalDate.parse(clock.read().localDate);
    const plans = readWeeklyPlansAround(tx, personId, today);
    const goal = readGoalVersionOn(tx, personId, localDateAfter(today, 1));
    if (plans.next === null || goal === undefined) return { type: 'ohne_plan' };
    const weeklySportTargetMinutes = goal.values.weeklySportTargetMinutes;
    return {
      type: 'ready',
      settings: {
        current: plans.current?.days ?? null,
        upcoming: plans.upcoming === null ? null : { changedWeekdays: plans.upcoming.changedWeekdays },
        draft: plans.next,
        weeklySportTargetMinutes,
        check: (days) => checkOf(days, weeklySportTargetMinutes),
      },
    };
  };
  return { subscribe: (listener) => observeWithRefresh(database, refresh, read, listener) };
}

function checkOf(days: WeeklyPlanInput, weeklySportTargetMinutes: number): WeeklyPlanCheck {
  const sportDayCount = sportDayCountOf(days);
  return {
    sportDayCount,
    minimumSessionMinutes: sportSessionThreshold(weeklySportTargetMinutes, sportDayCount),
    valid: freeWeeklyPlan(days).type === 'gueltig',
  };
}

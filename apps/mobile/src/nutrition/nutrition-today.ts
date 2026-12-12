import { EntityId, LocalDate } from '@abnehm/contracts/base';
import { dailyIntakeKcal } from '@abnehm/contracts/nutrition';
import type { NutritionLogReady } from '@abnehm/contracts/today';

import type { ReadContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import type { Refresh } from '../shell/followed-source';
import { observeWithRefresh } from '../shell/observed-reading';
import type { TodaySource, TodayState } from '../shell/today-registry';
import { intakeByDay } from './entry-repository';
import type { NutritionDependencies } from './nutrition';

// Beitrag `nutrition.log` für „Heute“ (Spezifikation 2, Abschnitt 10): die Tagesaufnahme des heutigen lokalen
// Tags in kcal, gerundet wie im Tagesprotokoll, und die Aktion zum Tagesprotokoll. Kalorienring und Budget
// komponiert die Shell mit `nutrition.budget` aus Spezifikation 1; dieser Bereich liest keine Zieldaten.

const logAction: NutritionLogReady['logAction'] = { actionId: 'nutrition.open_log', target: { type: 'log' } };

/**
 * Liest bei jedem Commit der Kontodatenbank und auf Anstoß von `refresh` neu, damit „heute“ auch ohne neue
 * Eingabe zum nächsten Tag wechselt. `loading`, bis die eigene Person mit dem ersten Pull angekommen ist.
 */
export function nutritionTodaySource(
  { database, clock }: Pick<NutritionDependencies, 'database' | 'clock'>,
  refresh: Refresh,
): TodaySource<'nutrition.log'> {
  const read = (tx: ReadContext): TodayState<'nutrition.log'> => {
    const person = readOwnPerson(tx);
    if (person === undefined) return { type: 'loading' };
    const today = LocalDate.parse(clock.read().localDate);
    const intake = intakeByDay(tx, EntityId.parse(person.id), today, today).get(today);
    return { type: 'ready', data: { intakeKcal: dailyIntakeKcal([intake?.intakeMilliKcal ?? 0]), logAction } };
  };
  return { subscribe: (listener) => observeWithRefresh(database, refresh, read, listener) };
}

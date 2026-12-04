import { useEffect, useState } from 'react';

import type { LocalDate } from '@abnehm/contracts/base';

import { followSource, type Source } from '../shell/followed-source';
import { createOpenedModule, useOpenedModule, type OpenedModule } from '../shell/opened-module';
import type { SportWeekState } from './sport-week';
import type { Trackers } from './trackers';
import type { WaterDayState } from './water-day';
import type { WeightDetailState } from './weight-detail';

// Das Tracker-Modul des geöffneten Kontos für die Bildschirme des Bereichs. Die App-Sitzung meldet es
// je geöffneter Kontodatenbank mit `opened` an und löst es beim Sperren wieder
// (`src/session/device-session.ts`), wie die Handler der Quick-Command-Registry.

export type OpenedTrackers = OpenedModule<Trackers>;

export const appTrackers: OpenedTrackers = createOpenedModule<Trackers>();

/** Das Tracker-Modul des geöffneten Kontos; `null`, solange keines geöffnet ist. */
export function useAppTrackers(): Trackers | null {
  return useOpenedModule(appTrackers);
}

/**
 * Lesemodell des Gewicht-Detailbildschirms für das geöffnete Konto; ohne geöffnetes Konto lädt es. Der
 * Composition Root meldet es mit dem `PlanReader` dieses Kontos an
 * (`appWeightDetail.opened(trackers.weightDetail(planReaderOf(database), appTodayRefresh))`).
 */
export const appWeightDetail = followSource<WeightDetailState>({ type: 'loading' });

/** Der jüngste Zustand des Gewicht-Detailbildschirms. */
export function useWeightDetail(): WeightDetailState {
  const [state, setState] = useState<WeightDetailState>({ type: 'loading' });
  useEffect(() => appWeightDetail.source.subscribe(setState), []);
  return state;
}

/** Die Wochen des Sport-Detailbildschirms: zu einem Tag (`null`: heute) die beobachtbare Woche. */
export type SportWeeks = (week: LocalDate | null) => Source<SportWeekState>;

/**
 * Lesemodell des Sport-Detailbildschirms für das geöffnete Konto. Der Composition Root meldet es mit dem
 * `PlanReader` dieses Kontos an
 * (`appSportWeeks.opened((week) => trackers.sportWeek(planReaderOf(database), appTodayRefresh, week))`).
 */
export const appSportWeeks = createOpenedModule<SportWeeks>();

/** Der jüngste Stand der Woche von `week` (`null`: die laufende); ohne geöffnetes Konto lädt sie. */
export function useSportWeek(week: LocalDate | null): SportWeekState {
  return usePeriodSource(appSportWeeks, week);
}

/** Die Tage des Wasser-Detailbildschirms: zu einem Tag (`null`: heute) der beobachtbare Tag. */
export type WaterDays = (localDate: LocalDate | null) => Source<WaterDayState>;

/**
 * Lesemodell des Wasser-Detailbildschirms für das geöffnete Konto. Der Composition Root meldet es mit dem
 * `PlanReader` dieses Kontos an
 * (`appWaterDays.opened((localDate) => trackers.waterDay(planReaderOf(database), appTodayRefresh, localDate))`).
 */
export const appWaterDays = createOpenedModule<WaterDays>();

/** Der jüngste Stand des Tags `localDate` (`null`: heute); ohne geöffnetes Konto lädt er. */
export function useWaterDay(localDate: LocalDate | null): WaterDayState {
  return usePeriodSource(appWaterDays, localDate);
}

const loading = { type: 'loading' } as const;

/**
 * Der jüngste Stand eines Lesemodells zu einem Zeitraum, etwa einer Sportwoche oder eines Wassertags; der
 * Zeitraum ist durch einen Tag bestimmt (`null`: der laufende). Bis zum ersten Stand lädt er.
 */
function usePeriodSource<S>(module: OpenedModule<(day: LocalDate | null) => Source<S>>, day: LocalDate | null): S | typeof loading {
  const sources = useOpenedModule(module);
  // Der Stand gehört zum Lesemodell eines Kontos. Beim Blättern bleibt der bisherige Stand stehen, bis der
  // neue gelesen ist; ein anderes oder kein Konto zeigt nie den Stand des vorigen.
  const [latest, setLatest] = useState<Readonly<{ sources: typeof sources; state: S }> | null>(null);
  useEffect(() => sources?.(day).subscribe((state) => setLatest({ sources, state })), [sources, day]);
  return latest !== null && latest.sources === sources ? latest.state : loading;
}

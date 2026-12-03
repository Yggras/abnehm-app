import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import type { EffectivePlan, PlanReader } from '@abnehm/contracts/ports';
import { countedWaterMl } from '@abnehm/contracts/tracker-rules';

import type { ReadContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import type { Source } from '../shell/followed-source';
import { observedSource, type Refresh } from './observed-source';
import type { TrackerDependencies } from './trackers';
import { waterEntriesOfDay, type WaterRow } from './water-repository';

// Lesemodell des Wasser-Detailbildschirms `capture.water` (Spezifikation 3, Abschnitte 3 und 5): ein lokaler
// Tag mit den gezählten ml nach der Wasser-Zählregel, dem Wasserziel der an diesem Tag gültigen Zielversion
// aus dem `PlanReader` und den Einträgen des Tags. Maßgeblich ist wie überall der gespeicherte lokale Tag
// eines Eintrags, nicht die Zone des Geräts. Der Tageswechsel führt höchstens bis heute.

/** Ein Eintrag der Tagesliste. */
export type WaterListEntry = Readonly<{
  id: EntityId;
  ml: number;
  loggedAt: Instant;
  /** Gespeicherter lokaler Tag. */
  localDate: LocalDate;
  /** Zone der Anlage; in ihr zeigt die Liste die Uhrzeit. */
  timeZone: TimeZone;
}>;

export type WaterDay = Readonly<{
  localDate: LocalDate;
  today: LocalDate;
  /** Der Tag von heute; weiter in die Zukunft blättert der Bildschirm nicht. */
  isToday: boolean;
  /** Summe der zählenden Einträge des Tags. */
  countedMl: number;
  /** Wasserziel der an diesem Tag gültigen Zielversion; ohne gültige `null`. */
  targetMl: number | null;
  /** Nicht gelöschte Einträge des Tags, der neueste zuerst. */
  entries: readonly WaterListEntry[];
}>;

export type WaterDayState = Readonly<{ type: 'loading' }> | Readonly<{ type: 'ready'; day: WaterDay }> | Readonly<{ type: 'error' }>;

type WaterDayReading = Readonly<{ personId: EntityId; today: LocalDate; localDate: LocalDate; rows: readonly WaterRow[] }>;

/**
 * Beobachtet den Tag `localDate` (`null`: heute): neu bei jedem Commit der Kontodatenbank und auf Anstoß von
 * `refresh`, etwa am Tageswechsel. Ein Tag nach heute zeigt heute. Ohne eigene Person lädt es; scheitert der
 * `PlanReader`, meldet es `error`.
 */
export function waterDaySource(
  { database, clock }: Pick<TrackerDependencies, 'database' | 'clock'>,
  planReader: PlanReader,
  refresh: Refresh,
  localDate: LocalDate | null,
): Source<WaterDayState> {
  const read = (tx: ReadContext): WaterDayReading | null => {
    const person = readOwnPerson(tx);
    if (person === undefined) return null;
    const personId = EntityId.parse(person.id);
    const today = LocalDate.parse(clock.read().localDate);
    const shown = localDate === null || localDate > today ? today : localDate;
    return { personId, today, localDate: shown, rows: waterEntriesOfDay(tx, personId, shown) };
  };
  return observedSource<WaterDayReading, WaterDayState>(
    database,
    refresh,
    read,
    async (reading) => ({ type: 'ready', day: waterDayOf(reading, await planReader.effectivePlan(reading.personId, reading.localDate)) }),
    { loading: { type: 'loading' }, failed: { type: 'error' } },
  );
}

function waterDayOf({ today, localDate, rows }: WaterDayReading, plan: EffectivePlan): WaterDay {
  return {
    localDate,
    today,
    isToday: localDate === today,
    countedMl: countedWaterMl(rows, localDate),
    targetMl: plan.type === 'gueltig' ? plan.goal.waterTargetMl : null,
    entries: rows
      .filter((row) => row.deletedAt === null)
      .reverse()
      .map((row) => ({
        id: EntityId.parse(row.id),
        ml: row.amountMl,
        loggedAt: Instant.parse(row.loggedAt),
        localDate: LocalDate.parse(row.localDate),
        timeZone: TimeZone.parse(row.timeZone),
      })),
  };
}

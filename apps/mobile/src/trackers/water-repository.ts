import { and, asc, eq } from 'drizzle-orm';

import { EntityId, Instant, LocalDate, TimeZone, type ServerVersion } from '@abnehm/contracts/base';
import { countedWaterMl } from '@abnehm/contracts/tracker-rules';
import type { WaterEntryUpsert } from '@abnehm/contracts/trackers';

import type { ReadContext, TransactionContext } from '../local-db';
import { waterEntry } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';

// Repository der Wassereinträge: die einzige Stelle des Tracker-Moduls, die Drizzle und die Tabelle
// `water_entry` sieht. Andere Bereiche lesen sie nie (Spezifikation 3, Abschnitt 2).

/** Was Befehle und Sync von einem gespeicherten Eintrag wissen müssen. */
export type StoredWaterEntry = Readonly<{
  personId: EntityId;
  amountMl: number;
  loggedAt: Instant;
  localDate: LocalDate;
  /** Zone und Offset der Anlage; Bearbeiten ändert sie nie (Spezifikation 3, Abschnitt 4). */
  timeZone: TimeZone;
  utcOffsetMinutes: number;
  deletedAt: Instant | null;
  serverVersion: ServerVersion | null;
}>;

/** Legt den Eintrag an oder überschreibt seine fachlichen Felder (Last-Write-Wins). */
export function writeWaterEntry(tx: TransactionContext, entityId: EntityId, personId: EntityId, payload: WaterEntryUpsert, at: Instant): void {
  const fields = { ...payload, updatedAt: at };
  sqliteOf(tx)
    .insert(waterEntry)
    .values({ ...fields, id: entityId, personId, createdAt: at })
    .onConflictDoUpdate({ target: waterEntry.id, set: fields })
    .run();
}

/** Setzt die Löschmarkierung; Löschen ist ein Tombstone und für Clientoperationen endgültig. */
export function tombstoneWaterEntry(tx: TransactionContext, entityId: EntityId, at: Instant): void {
  sqliteOf(tx).update(waterEntry).set({ deletedAt: at, updatedAt: at }).where(eq(waterEntry.id, entityId)).run();
}

export function readWaterEntry(tx: ReadContext, entityId: EntityId): StoredWaterEntry | undefined {
  const row = sqliteOf(tx).select().from(waterEntry).where(eq(waterEntry.id, entityId)).get();
  return row && {
    personId: EntityId.parse(row.personId),
    amountMl: row.amountMl,
    loggedAt: Instant.parse(row.loggedAt),
    localDate: LocalDate.parse(row.localDate),
    timeZone: TimeZone.parse(row.timeZone),
    utcOffsetMinutes: row.utcOffsetMinutes,
    deletedAt: row.deletedAt as Instant | null,
    serverVersion: row.serverVersion as ServerVersion | null,
  };
}

/** Gezählte Wassermenge einer Person an einem lokalen Tag in ml, nach der Zählregel der Tracker-Regeln. */
export function countedWaterMlOfDay(tx: ReadContext, personId: EntityId, localDate: LocalDate): number {
  return countedWaterMl(waterEntriesOfDay(tx, personId, localDate), localDate);
}

/** Ein gespeicherter Eintrag eines Tags, wie ihn Zählregel und Liste des Detailbildschirms brauchen. */
export type WaterRow = Readonly<{ id: EntityId; amountMl: number; loggedAt: Instant; localDate: LocalDate; timeZone: TimeZone; deletedAt: Instant | null }>;

/** Alle Einträge einer Person an einem lokalen Tag, auch gelöschte, der früheste zuerst; die Zählregel filtert selbst. */
export function waterEntriesOfDay(tx: ReadContext, personId: EntityId, localDate: LocalDate): WaterRow[] {
  return sqliteOf(tx)
    .select({
      id: waterEntry.id,
      amountMl: waterEntry.amountMl,
      loggedAt: waterEntry.loggedAt,
      localDate: waterEntry.localDate,
      timeZone: waterEntry.timeZone,
      deletedAt: waterEntry.deletedAt,
    })
    .from(waterEntry)
    .where(and(eq(waterEntry.personId, personId), eq(waterEntry.localDate, localDate)))
    .orderBy(asc(waterEntry.loggedAt), asc(waterEntry.id))
    .all()
    .map((row) => ({
      id: EntityId.parse(row.id),
      amountMl: row.amountMl,
      loggedAt: Instant.parse(row.loggedAt),
      localDate: LocalDate.parse(row.localDate),
      timeZone: TimeZone.parse(row.timeZone),
      deletedAt: row.deletedAt === null ? null : Instant.parse(row.deletedAt),
    }));
}

import { and, asc, eq, gte, inArray, isNotNull, lte, ne, or } from 'drizzle-orm';

import { EntityId, Instant, LocalDate, type ServerVersion } from '@abnehm/contracts/base';
import type { DailyGoalRecord, MaterializeDailyGoals } from '@abnehm/contracts/plan';

import { removeUnconfirmedDayCredits } from '../daily-goals';
import type { ReadContext, TransactionContext } from '../local-db';
import { dailyGoal } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';

// Repository der materialisierten Tagesziele (Spezifikation 1, Abschnitt 5): Das Plan-Modul legt sie an,
// übernimmt die kanonische Fassung des Servers (#133) und entfernt sie nur, wenn der Server ihre
// Materialisierung nie bestätigt hat. Ausgewertet werden sie vom Persistenzdienst des Fundaments, der die
// Tabelle selbst liest.

/** Sync-Typ der Tagesziele, in `affectedRefs` und für den Sync-Adapter `dailyGoalEntity`. */
export const dailyGoalEntityType = 'daily_goal';

/** Ein materialisierter Tag einer Person: lokaler Tag und festgeschriebenes Tagesende. */
export type MaterializedDay = Readonly<{ localDate: LocalDate; dayEndsAt: Instant }>;

/** Ob für Person und Tag schon Tagesziele bestehen; ein bestehender Tag bleibt unverändert. */
export function hasDailyGoals(tx: ReadContext, personId: EntityId, localDate: LocalDate): boolean {
  return sqliteOf(tx)
    .select({ id: dailyGoal.id })
    .from(dailyGoal)
    .where(and(eq(dailyGoal.personId, personId), eq(dailyGoal.localDate, localDate)))
    .limit(1)
    .get() !== undefined;
}

/** Die materialisierten Tage zwischen `from` und `to` (beide einschließlich), aufsteigend. */
export function materializedDays(tx: ReadContext, personId: EntityId, from: LocalDate, to: LocalDate): MaterializedDay[] {
  return sqliteOf(tx)
    .selectDistinct({ localDate: dailyGoal.localDate, dayEndsAt: dailyGoal.dayEndsAt })
    .from(dailyGoal)
    .where(and(eq(dailyGoal.personId, personId), gte(dailyGoal.localDate, from), lte(dailyGoal.localDate, to)))
    .orderBy(asc(dailyGoal.localDate))
    .all()
    .map((row) => ({ localDate: LocalDate.parse(row.localDate), dayEndsAt: Instant.parse(row.dayEndsAt) }));
}

/**
 * Die gespeicherten Snapshots der Tagesziele eines Tags, nach Platz geordnet; leer, solange der Tag nicht
 * materialisiert ist. Die Snapshots sind ungeprüft, der Aufrufer prüft sie gegen `DailyGoalSnapshot`.
 */
export function dailyGoalSnapshotsOn(tx: ReadContext, personId: EntityId, localDate: LocalDate): unknown[] {
  return sqliteOf(tx)
    .select({ snapshot: dailyGoal.snapshot })
    .from(dailyGoal)
    .where(and(eq(dailyGoal.personId, personId), eq(dailyGoal.localDate, localDate)))
    .orderBy(asc(dailyGoal.slot))
    .all()
    .map((row) => row.snapshot);
}

/** Legt die drei Tagesziele eines Tags an; Zone und Offset gehören zum Beginn des Tags. */
export function insertDailyGoals(
  tx: TransactionContext,
  { goals }: MaterializeDailyGoals,
  stamps: Readonly<{ utcOffsetMinutes: number; createdAt: Instant }>,
): void {
  sqliteOf(tx)
    .insert(dailyGoal)
    .values(goals.map(({ id, snapshot }) => ({
      id,
      personId: snapshot.personId,
      localDate: snapshot.localDate,
      timeZone: snapshot.timeZone,
      utcOffsetMinutes: stamps.utcOffsetMinutes,
      slot: snapshot.slot,
      baustein: snapshot.type,
      snapshot,
      dayEndsAt: snapshot.dayEndsAt,
      createdAt: stamps.createdAt,
    })))
    .run();
}

/**
 * Übernimmt ein kanonisches Tagesziel des Servers (#133), etwa die zuerst angenommene Fassung eines
 * anderen Geräts oder die vom Server korrigierte eigene. Die ID ist auf allen Geräten dieselbe, also
 * ersetzt der Datensatz die lokale Zeile samt Snapshot und Tagesende; Erfüllungen desselben Bausteins
 * bleiben gültig. Ist eine neuere Serverversion schon übernommen, bleibt alles unverändert.
 *
 * Hatte das Gerät den Tag mit anderen Fassungen angelegt, kann ein Platz einen anderen Baustein tragen.
 * Dann weichen die lokalen Zeilen, die dem kanonischen Tagesziel im Weg stehen (derselbe Platz oder
 * derselbe Baustein), zusammen mit den nie bestätigten Erfüllungen, Gutschriften und dem Tagesbonus des
 * Tags. Die übrigen kanonischen Tagesziele kommen in derselben Antwort; die Auswertung danach legt die
 * Erfüllungen für die kanonische Fassung neu an.
 */
export function applyCanonicalDailyGoal(tx: TransactionContext, entityId: EntityId, record: DailyGoalRecord, serverVersion: ServerVersion): void {
  if (record.id !== entityId) throw new Error('Tagesziel mit abweichender ID');
  const { snapshot } = record;
  const db = sqliteOf(tx);
  const local = db.select({ serverVersion: dailyGoal.serverVersion }).from(dailyGoal).where(eq(dailyGoal.id, entityId)).get();
  if (local?.serverVersion != null && BigInt(local.serverVersion) > BigInt(serverVersion)) return;
  const inTheWay = db
    .select({ id: dailyGoal.id })
    .from(dailyGoal)
    .where(and(
      eq(dailyGoal.personId, record.personId),
      eq(dailyGoal.localDate, snapshot.localDate),
      or(
        and(eq(dailyGoal.id, entityId), ne(dailyGoal.baustein, snapshot.type)),
        and(ne(dailyGoal.id, entityId), or(eq(dailyGoal.slot, snapshot.slot), eq(dailyGoal.baustein, snapshot.type))),
      ),
    ))
    .all();
  if (inTheWay.length > 0) {
    removeUnconfirmedDayCredits(tx, record.personId, snapshot.localDate);
    db.delete(dailyGoal).where(inArray(dailyGoal.id, inTheWay.map(({ id }) => id))).run();
  }
  const row = {
    personId: record.personId,
    localDate: snapshot.localDate,
    timeZone: snapshot.timeZone,
    utcOffsetMinutes: record.utcOffsetMinutes,
    slot: snapshot.slot,
    baustein: snapshot.type,
    snapshot,
    dayEndsAt: snapshot.dayEndsAt,
    createdAt: record.createdAt,
    serverVersion,
  };
  db.insert(dailyGoal).values({ ...row, id: entityId }).onConflictDoUpdate({ target: dailyGoal.id, set: row }).run();
}

/** Person und Tag eines lokalen Tagesziels; `undefined`, wenn es lokal fehlt. */
export function dailyGoalDay(tx: ReadContext, id: EntityId): Readonly<{ personId: EntityId; localDate: LocalDate }> | undefined {
  const row = sqliteOf(tx).select({ personId: dailyGoal.personId, localDate: dailyGoal.localDate }).from(dailyGoal).where(eq(dailyGoal.id, id)).get();
  return row === undefined ? undefined : { personId: EntityId.parse(row.personId), localDate: LocalDate.parse(row.localDate) };
}

/**
 * Entfernt die Tagesziele eines Tags, solange der Server keines davon bestätigt hat; sonst bleibt der Tag,
 * wie er ist. Ob noch eine Erfüllung auf sie zeigt, klärt vorher das Fundament (`removeUnconfirmedDayCredits`).
 */
export function removeUnconfirmedDailyGoals(tx: TransactionContext, ids: readonly EntityId[]): void {
  const db = sqliteOf(tx);
  const confirmed = db.select({ id: dailyGoal.id }).from(dailyGoal).where(and(inArray(dailyGoal.id, [...ids]), isNotNull(dailyGoal.serverVersion))).limit(1).get();
  if (confirmed === undefined) db.delete(dailyGoal).where(inArray(dailyGoal.id, [...ids])).run();
}

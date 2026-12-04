import { and, asc, eq, isNull } from 'drizzle-orm';

import { EntityId, type Instant, type ServerVersion } from '@abnehm/contracts/base';
import { MealFavoriteItem, type MealFavoriteRecord } from '@abnehm/contracts/nutrition';

import type { ReadContext, TransactionContext } from '../local-db';
import { mealFavorite, mealFavoriteItem } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';

// Repository der Mahlzeitenfavoriten (Spezifikation 2, Abschnitt 7; #159): neben dem Sync-Adapter die einzige
// Stelle, die Drizzle und die Tabellen `meal_favorite` und `meal_favorite_item` sieht. Ein Favorit ist eine
// Zeile samt geordneten Bestandteilen; geschrieben werden beide immer zusammen. Die Nutzlast führt die
// Referenz als `foodRef` und die Menge als `amount`, die Tabelle als einzelne Spalten.

/** Name und geordnete Bestandteile eines Favoriten. */
export type MealFavoriteContent = Readonly<{ name: string; items: readonly MealFavoriteItem[] }>;

/** Was Befehle und Sync von einem gespeicherten Favoriten wissen müssen. */
export type StoredMealFavorite = Readonly<{
  id: EntityId;
  personId: EntityId;
  serverVersion: ServerVersion | null;
  deletedAt: Instant | null;
  content: MealFavoriteContent;
}>;

/** Zeitpunkte und Serverversion einer Fassung; ohne Serverversion ist sie nur lokal. */
type Stamp = Readonly<{ createdAt: Instant; updatedAt: Instant; serverVersion: ServerVersion | null }>;

function write(tx: TransactionContext, id: EntityId, personId: EntityId, content: MealFavoriteContent, stamp: Stamp): void {
  const db = sqliteOf(tx);
  const fields = { name: content.name, updatedAt: stamp.updatedAt, serverVersion: stamp.serverVersion, deletedAt: null };
  db.insert(mealFavorite)
    .values({ ...fields, id, personId, createdAt: stamp.createdAt })
    .onConflictDoUpdate({ target: mealFavorite.id, set: fields })
    .run();
  db.delete(mealFavoriteItem).where(eq(mealFavoriteItem.mealFavoriteId, id)).run();
  for (const [position, item] of content.items.entries()) {
    db.insert(mealFavoriteItem)
      .values({
        mealFavoriteId: id,
        personId,
        position,
        foodRefType: item.foodRef.type,
        foodRefKey: item.foodRef.key,
        baseAmount: item.amount.baseAmount,
        displayUnit: item.amount.displayUnit,
        displayAmountMilli: item.amount.displayAmountMilli,
        snapshot: item.snapshot,
      })
      .run();
  }
}

/**
 * Legt den Favoriten an oder ersetzt Name und alle Bestandteile, optimistisch vor der Bestätigung durch den
 * Server: Die Serverversion bleibt, wie sie ist, bis der kanonische Datensatz kommt.
 */
export function writeMealFavorite(tx: TransactionContext, id: EntityId, personId: EntityId, content: MealFavoriteContent, at: Instant): void {
  const existing = readMealFavorite(tx, id);
  write(tx, id, personId, content, { createdAt: at, updatedAt: at, serverVersion: existing?.serverVersion ?? null });
}

/** Übernimmt den kanonischen Datensatz; ist die lokale Serverversion schon neuer, bleibt alles, wie es ist. */
export function applyMealFavoriteRecord(tx: TransactionContext, id: EntityId, record: MealFavoriteRecord, serverVersion: ServerVersion): void {
  const local = readMealFavorite(tx, id)?.serverVersion;
  if (local != null && BigInt(local) > BigInt(serverVersion)) return;
  write(tx, id, record.personId, record, { createdAt: record.createdAt, updatedAt: record.updatedAt, serverVersion });
}

/** Setzt die Löschmarkierung; eine Serverversion stammt vom Server, lokal bleibt die bisherige. */
export function tombstoneMealFavorite(tx: TransactionContext, id: EntityId, at: Instant, serverVersion?: ServerVersion): void {
  sqliteOf(tx)
    .update(mealFavorite)
    .set({ deletedAt: at, updatedAt: at, ...(serverVersion !== undefined && { serverVersion }) })
    .where(eq(mealFavorite.id, id))
    .run();
}

/** Entfernt einen Favoriten samt Bestandteilen, den der Server nie bestätigt hat. */
export function removeUnconfirmedMealFavorite(tx: TransactionContext, id: EntityId): void {
  if (readMealFavorite(tx, id)?.serverVersion !== null) return;
  const db = sqliteOf(tx);
  db.delete(mealFavoriteItem).where(eq(mealFavoriteItem.mealFavoriteId, id)).run();
  db.delete(mealFavorite).where(eq(mealFavorite.id, id)).run();
}

export function readMealFavorite(tx: ReadContext, id: EntityId): StoredMealFavorite | undefined {
  const row = sqliteOf(tx).select().from(mealFavorite).where(eq(mealFavorite.id, id)).get();
  return row && storedOf(tx, row);
}

/** Die nicht gelöschten Favoriten der Person, in keiner besonderen Reihenfolge. */
export function livingMealFavorites(tx: ReadContext, personId: EntityId): StoredMealFavorite[] {
  return sqliteOf(tx)
    .select()
    .from(mealFavorite)
    .where(and(eq(mealFavorite.personId, personId), isNull(mealFavorite.deletedAt)))
    .all()
    .map((row) => storedOf(tx, row));
}

function storedOf(tx: ReadContext, row: typeof mealFavorite.$inferSelect): StoredMealFavorite {
  const items = sqliteOf(tx)
    .select()
    .from(mealFavoriteItem)
    .where(eq(mealFavoriteItem.mealFavoriteId, row.id))
    .orderBy(asc(mealFavoriteItem.position))
    .all()
    .map((item) =>
      MealFavoriteItem.parse({
        foodRef: { type: item.foodRefType, key: item.foodRefKey },
        amount: { baseAmount: item.baseAmount, displayUnit: item.displayUnit, displayAmountMilli: item.displayAmountMilli },
        snapshot: item.snapshot,
      }),
    );
  return {
    id: EntityId.parse(row.id),
    personId: EntityId.parse(row.personId),
    serverVersion: row.serverVersion as ServerVersion | null,
    deletedAt: row.deletedAt as Instant | null,
    content: { name: row.name, items },
  };
}

import { and, asc, eq, inArray } from 'drizzle-orm';

import type { EntityId } from '@abnehm/contracts/base';
import { MealFavoriteRecord, SaveMealFavorite, saveMealFavoriteKey, type MealFavoriteItem } from '@abnehm/contracts/nutrition';
import type { CanonicalChange } from '@abnehm/contracts/sync';

import { policies } from '../authorization/authorization.ts';
import type { DbExecutor } from '../database.ts';
import { mealFavorite, mealFavoriteItem, ownFood } from '../db/schema/index.ts';
import { nextServerVersion, recordChange } from '../sync/change-log.ts';
import { CommandRejection, type ServerCommand } from '../sync/commands.ts';
import type { ServerSyncEntity } from '../sync/registry.ts';
import { canonicalAfterWrite } from '../sync/sync.ts';

// Mahlzeitenfavorit auf dem Server (Spezifikation 2, Abschnitte 7 und 11; #159): eine Zeile samt geordneten
// Bestandteilen. Name und Bestandteile schreibt nur der Fachbefehl `saveMealFavorite`, als eine Operation in
// einem Savepoint: Lehnt er ab, rollt jede schon geschriebene Zeile zurück. Löschen ist das generische
// Delete (Tombstone); danach nimmt der Favorit kein Speichern mehr an. Es gilt Last-Write-Wins für den
// ganzen Favoriten in Server-Eingangsreihenfolge.

/** Name und Bestandteile einer Favoritenzeile, wie sie die Tabellen halten. */
function recordOf(row: typeof mealFavorite.$inferSelect, items: readonly (typeof mealFavoriteItem.$inferSelect)[]): MealFavoriteRecord {
  return MealFavoriteRecord.parse({
    name: row.name,
    items: items.map(
      (item): MealFavoriteItem => ({
        foodRef: { type: item.foodRefType, key: item.foodRefKey } as MealFavoriteItem['foodRef'],
        amount: { baseAmount: item.baseAmount, displayUnit: item.displayUnit as MealFavoriteItem['amount']['displayUnit'], displayAmountMilli: item.displayAmountMilli },
        snapshot: item.snapshot as MealFavoriteItem['snapshot'],
      }),
    ),
    personId: row.personId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/**
 * Die Entität im Sync: lesbar und löschbar, ohne generisches Upsert. Ein Tombstone liefert keine
 * Bestandteile mehr; sie bleiben in Postgres, bis die Zeile gelöscht wird.
 */
export const mealFavoriteEntity: ServerSyncEntity = {
  entityType: 'meal_favorite',
  resource: 'meal_favorite',
  upsert: null,
  deletable: true,
  async read(tx, ids) {
    if (ids.length === 0) return new Map();
    const rows = await tx.select().from(mealFavorite).where(inArray(mealFavorite.id, [...ids]));
    const items = await tx
      .select()
      .from(mealFavoriteItem)
      .where(inArray(mealFavoriteItem.mealFavoriteId, rows.map((row) => row.id)))
      .orderBy(asc(mealFavoriteItem.position));
    return new Map(
      rows.map((row) => [
        row.id,
        {
          serverVersion: row.serverVersion,
          deletedAt: row.deletedAt,
          data: recordOf(row, items.filter((item) => item.mealFavoriteId === row.id)),
        },
      ]),
    );
  },
  async write() {
    throw new Error('Mahlzeitenfavoriten entstehen nur im Fachbefehl saveMealFavorite');
  },
  async remove(tx, removal) {
    await tx
      .update(mealFavorite)
      .set({ deletedAt: removal.at, updatedAt: removal.at, serverVersion: removal.serverVersion })
      .where(and(eq(mealFavorite.id, removal.entityId), eq(mealFavorite.personId, removal.ownerPersonId)));
  },
};

/** Der kanonische Zustand vor dem Schreiben; `null`, solange es den Favoriten nicht gibt. */
async function stateBefore(tx: DbExecutor, id: EntityId): Promise<CanonicalChange | null> {
  const [row] = await tx.select({ id: mealFavorite.id }).from(mealFavorite).where(eq(mealFavorite.id, id));
  return row === undefined ? null : canonicalAfterWrite(tx, mealFavoriteEntity, id);
}

/** Ob ein eigenes Lebensmittel der Person gehört, gleich ob gelöscht: Ein Bestandteil bleibt über seine Fassung nutzbar. */
async function ownsFood(tx: DbExecutor, personId: EntityId, foodId: string): Promise<boolean> {
  const [row] = await tx.select({ id: ownFood.id }).from(ownFood).where(and(eq(ownFood.id, foodId), eq(ownFood.personId, personId)));
  return row !== undefined;
}

/**
 * `saveMealFavorite`: legt den Favoriten an oder ersetzt Name und alle Bestandteile. Ziel der Autorisierung
 * ist der Favorit: Eine unbekannte ID legt die Person an, eine fremde ist generisch verweigert. Abgelehnt
 * werden ein Schlüssel, der nicht zum Speichern passt, ein gelöschter Favorit (`conflict`) und ein
 * Bestandteil, dessen eigenes Lebensmittel nicht der Person gehört (`invalid_payload`). Jede Ablehnung
 * nennt den kanonischen Zustand davor, damit die App ihren optimistischen Stand verwirft.
 */
export const saveMealFavoriteCommand: ServerCommand<SaveMealFavorite> = {
  type: 'saveMealFavorite',
  identity: 'none',
  policy: policies.resource('meal_favorite', 'befehl'),
  payload: SaveMealFavorite,
  target: (operation) => ({ id: SaveMealFavorite.parse(operation.payload).mealFavoriteId }),
  canonicalRequest: (operation) => SaveMealFavorite.parse(operation.payload),
  // Der Favorit hat seine ID von der App; ein Duplikat desselben Speicherns ist der Retry, nichts zuzuordnen.
  duplicate: () => [],
  async execute(tx, { actor, payload, businessKey, at }) {
    const id = payload.mealFavoriteId;
    const before = await stateBefore(tx, id);
    if (businessKey !== saveMealFavoriteKey(payload.saveId)) throw new CommandRejection('invalid_payload', before);
    if (before?.type === 'tombstone') throw new CommandRejection('conflict', before);

    const serverVersion = await nextServerVersion(tx);
    await tx
      .insert(mealFavorite)
      .values({ id, personId: actor.personId, name: payload.name, createdAt: at, updatedAt: at, serverVersion })
      .onConflictDoUpdate({ target: mealFavorite.id, set: { name: payload.name, updatedAt: at, serverVersion } });
    await tx.delete(mealFavoriteItem).where(eq(mealFavoriteItem.mealFavoriteId, id));
    for (const [position, item] of payload.items.entries()) {
      if (item.foodRef.type === 'eigen' && !(await ownsFood(tx, actor.personId, item.foodRef.key))) throw new CommandRejection('invalid_payload', before);
      await tx.insert(mealFavoriteItem).values({
        mealFavoriteId: id,
        personId: actor.personId,
        position,
        foodRefType: item.foodRef.type,
        foodRefKey: item.foodRef.key,
        baseAmount: item.amount.baseAmount,
        displayUnit: item.amount.displayUnit,
        displayAmountMilli: item.amount.displayAmountMilli,
        snapshot: item.snapshot,
      });
    }
    await recordChange(tx, { position: serverVersion, entityType: mealFavoriteEntity.entityType, entityId: id, operation: 'upsert',
      ownerPersonId: actor.personId, createdAt: at });
    return { changes: [await canonicalAfterWrite(tx, mealFavoriteEntity, id)], idMappings: [] };
  },
};

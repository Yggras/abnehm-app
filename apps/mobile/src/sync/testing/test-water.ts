import { asc, eq, isNull } from 'drizzle-orm';

import { EntityId, LocalDate, type Instant, type ServerVersion } from '@abnehm/contracts/base';
import { testCommandType, TestWaterRecord, TestWaterUpsert } from '@abnehm/contracts/fixtures';

import type { ReadContext, TransactionContext } from '../../local-db';
import { person, waterEntry } from '../../local-db/schema';
import { sqliteOf } from '../../local-db/sqlite';
import type { SyncWriter } from '../outbox';
import type { SyncEntityAdapter } from '../registry';
import { sqliteEntity } from '../sqlite-entity';

// Test-Entität `test_water_entry` auf der Tabelle `water_entry` (#99): Sie steht für einen Bereich,
// der eine eigene Entität anmeldet. Den echten Wassereintrag (`water_entry`) meldet das Tracker-Modul
// an (#171); der eigene Typ hält beide im Sync auseinander. Diese Fassung gibt es nur in Tests.

/** Die einzige lokale Person; Eigentümerin neuer Einträge. */
function ownPersonId(tx: ReadContext): string {
  const own = sqliteOf(tx).select({ id: person.id }).from(person).get();
  if (own === undefined) throw new Error('Die eigene Person ist noch nicht synchronisiert');
  return own.id;
}

function writeLocal(tx: TransactionContext, entityId: EntityId, payload: TestWaterUpsert, at: Instant) {
  const fields = { ...payload, origin: 'manuell', updatedAt: at };
  sqliteOf(tx)
    .insert(waterEntry)
    .values({ ...fields, id: entityId, personId: ownPersonId(tx), createdAt: at })
    .onConflictDoUpdate({ target: waterEntry.id, set: fields })
    .run();
}

function deleteLocal(tx: TransactionContext, entityId: EntityId, at: Instant) {
  sqliteOf(tx).update(waterEntry).set({ deletedAt: at, updatedAt: at }).where(eq(waterEntry.id, entityId)).run();
}

const sqliteWaterEntity = sqliteEntity({
  entityType: 'test_water_entry',
  ownerField: 'personId',
  upsert: TestWaterUpsert,
  deletable: true,
  record: TestWaterRecord,
  table: waterEntry,
  row: (entityId, data) => ({ ...data, id: entityId, origin: 'manuell' }),
  replay(tx, entityId, change) {
    if (change.type === 'upsert_entity') writeLocal(tx, entityId, change.payload, change.createdAt);
    else deleteLocal(tx, entityId, change.createdAt);
  },
});

/** Test-Entität samt ihrem Tag; so prüfen Tests den Pull-Haken der Tagesziele (#105). */
export const testWaterEntity: SyncEntityAdapter<TestWaterUpsert, TestWaterRecord> = {
  ...sqliteWaterEntity,
  affectedDays(tx, entityId) {
    const row = sqliteOf(tx).select({ personId: waterEntry.personId, localDate: waterEntry.localDate }).from(waterEntry).where(eq(waterEntry.id, entityId)).get();
    return row === undefined ? [] : [{ type: 'tag', personId: EntityId.parse(row.personId), localDate: LocalDate.parse(row.localDate) }];
  },
};

/** Test-Adapter für #100: die produktive Wasser-Entität braucht keine natürliche Duplikat-ID.
 * Verweise anderer Fachbereiche werden dort im jeweiligen Bereichsadapter umgeschrieben. */
export const testWaterCommandEntity = {
  ...testWaterEntity,
  replaceCanonicalId(tx: TransactionContext, from: EntityId, to: EntityId, { preserveLocalChanges }: { preserveLocalChanges: boolean }) {
    if (from === to) return;
    const db = sqliteOf(tx);
    const local = db.select().from(waterEntry).where(eq(waterEntry.id, from)).get();
    if (preserveLocalChanges && local !== undefined) {
      const moved = { ...local, id: to };
      db.insert(waterEntry).values(moved).onConflictDoUpdate({ target: waterEntry.id, set: moved }).run();
    }
    db.delete(waterEntry).where(eq(waterEntry.id, from)).run();
  },
};

/** Wie ein Bereichs-Repository: Fachänderung und Outbox-Operation in derselben Transaktion. */
export function testWaterRepository(writer: SyncWriter, now: () => Instant) {
  function knownVersion(tx: ReadContext, entityId: EntityId): ServerVersion | null {
    const row = sqliteOf(tx).select({ serverVersion: waterEntry.serverVersion }).from(waterEntry).where(eq(waterEntry.id, entityId)).get();
    return (row?.serverVersion ?? null) as ServerVersion | null;
  }
  return {
    save(tx: TransactionContext, entityId: EntityId, payload: TestWaterUpsert) {
      writeLocal(tx, entityId, payload, now());
      writer.upsert(tx, { entityType: 'test_water_entry', entityId, payload, knownServerVersion: knownVersion(tx, entityId) });
    },
    /** Nur im Test-Artefakt: zwei Geräte erzeugen dieselbe fachliche Zeile unabhängig. */
    saveTestCommand(tx: TransactionContext, entityId: EntityId, businessKey: string, payload: TestWaterUpsert) {
      writeLocal(tx, entityId, payload, now());
      writer.command(tx, { type: testCommandType, businessKey, payload: { ...payload, localId: entityId },
        knownServerVersion: null, affectedRefs: [{ entityType: 'test_water_entry', entityId }],
        referencePaths: [['payload', 'localId'], ['businessKey']] });
    },
    remove(tx: TransactionContext, entityId: EntityId) {
      deleteLocal(tx, entityId, now());
      writer.delete(tx, { entityType: 'test_water_entry', entityId, knownServerVersion: knownVersion(tx, entityId) });
    },
    /** Sichtbare (nicht gelöschte) Einträge. */
    visible(tx: ReadContext) {
      return sqliteOf(tx)
        .select({ id: waterEntry.id, amountMl: waterEntry.amountMl, serverVersion: waterEntry.serverVersion })
        .from(waterEntry)
        .where(isNull(waterEntry.deletedAt))
        .orderBy(asc(waterEntry.createdAt), asc(waterEntry.id))
        .all();
    },
    /** Eine Zeile samt Löschmarkierung, auch wenn sie gelöscht ist. */
    row(tx: ReadContext, entityId: EntityId) {
      return sqliteOf(tx).select().from(waterEntry).where(eq(waterEntry.id, entityId)).get();
    },
  };
}

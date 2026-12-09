import { and, eq, ne } from 'drizzle-orm';

import type { EntityId } from '@abnehm/contracts/base';
import { CouplingMemberRecord, CouplingRecord } from '@abnehm/contracts/coupling';
import { IslandRecord, SharedAction } from '@abnehm/contracts/island';
import type { EntityData } from '@abnehm/contracts/sync';

import { coupling, couplingMember, island, sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { SyncEntityAdapter } from './registry';
import { serverManagedEntity as serverManaged, sqliteEntity } from './sqlite-entity';

// Kopplung, Mitglieder, Insel und gemeinsame Aktionen im App-Sync (Spezifikation 0, Abschnitte 8–10).
// Sie entstehen nur auf dem Server und kommen per Pull; ein generisches Upsert oder Löschen gibt es
// nicht, deshalb auch keine offenen Operationen, die erneut anzuwenden wären. Nach einer Entkopplung
// kommt nur noch die archivierte Kopplung; Mitglieder samt Anzeigenamen bleiben lokal erhalten. Die
// Freigaben stehen in `sharing-entities.ts`.

/**
 * Die gemeinsame Aktion einer lokalen Zeile, geprüft am Vertrag; die Umkehrung von `row` im Adapter unten.
 * Bereiche lesen gemeinsame Aktionen nur hierüber, nie über das Spaltenmapping selbst.
 */
export function sharedActionOf(row: typeof sharedAction.$inferSelect): SharedAction {
  return SharedAction.parse({
    id: row.id, couplingId: row.couplingId, requesterPersonId: row.requesterPersonId, type: row.kind,
    payload: row.payload, status: row.status, createdAt: row.createdAt, decidedAt: row.decidedAt,
  });
}

// Gemeinsame Aktion: Die Art steht im Vertrag als `type`, lokal als `kind`. Eine Aktion ändert sich nur
// einmal, mit ihrer Entscheidung; das ist ihr letzter Änderungszeitpunkt.
const sharedActionRows = sqliteEntity({
  entityType: 'shared_action',
  ownerField: 'couplingId',
  upsert: null,
  deletable: false,
  record: SharedAction,
  table: sharedAction,
  row: (id: EntityId, { type, decidedAt, createdAt, ...data }: SharedAction) => ({
    ...data,
    id,
    kind: type,
    decidedAt,
    createdAt,
    updatedAt: decidedAt ?? createdAt,
  }),
  replay: () => undefined,
});

/**
 * Höchstens eine offene Rollenwahl je Kopplung, lokal wie in Postgres (`shared_action_open_role_choice_uq`).
 * Das Ergebnis eines eigenen Antrags kann vor dem Pull ankommen, der eine ältere Rollenwahl als beendet
 * meldet; deren lokale Zeile ist dann veraltet. Sie weicht der neueren und kommt mit ihrem Endzustand im
 * nächsten Pull wieder, denn ihre spätere Änderung liegt hinter dem Cursor. Ist umgekehrt die lokal offene
 * Zeile neuer, ist der eingehende Datensatz veraltet und wartet ebenso auf den Pull (#180).
 */
const sharedActionEntity: SyncEntityAdapter<EntityData, SharedAction> = {
  ...sharedActionRows,
  applyCanonical(tx, record) {
    const action = record.data;
    if (action.type === 'rollenwahl' && action.status === 'offen') {
      const db = sqliteOf(tx);
      const others = db
        .select({ id: sharedAction.id, serverVersion: sharedAction.serverVersion })
        .from(sharedAction)
        .where(and(eq(sharedAction.couplingId, action.couplingId), eq(sharedAction.kind, 'rollenwahl'), eq(sharedAction.status, 'offen'), ne(sharedAction.id, record.entityId)))
        .all();
      const incoming = BigInt(record.serverVersion);
      if (others.some((other) => other.serverVersion !== null && BigInt(other.serverVersion) > incoming)) return;
      for (const other of others) db.delete(sharedAction).where(eq(sharedAction.id, other.id)).run();
    }
    sharedActionRows.applyCanonical(tx, record);
  },
};

const couplingMemberRows = serverManaged({
  entityType: 'coupling_member',
  ownerField: 'couplingId',
  record: CouplingMemberRecord,
  table: couplingMember,
  // Den Status spiegelt das Mitglied von seiner Kopplung; der Pull liefert sie als Ziel des Fremdschlüssels zuerst (#352).
  mirrored(data, tx) {
    const parent = sqliteOf(tx).select({ status: coupling.status }).from(coupling).where(eq(coupling.id, data.couplingId)).get();
    if (parent === undefined) throw new Error('Kopplungsmitglied ohne lokale Kopplung');
    return { couplingStatus: parent.status };
  },
});

/**
 * Je Kopplung ist eine Rolle eindeutig, lokal wie in Postgres (`coupling_member_role_uq`). Ein Rollentausch (#196)
 * kommt als zwei Mitglieder, jedes an der Stelle seiner letzten Änderung und womöglich auf zwei Pull-Seiten. Hält
 * das andere Mitglied lokal noch die eingehende Rolle, übernimmt es vorläufig die frei werdende; sein eigener
 * Datensatz folgt im selben Pull. Ein veralteter Datensatz ändert nichts.
 */
const couplingMemberEntity: SyncEntityAdapter<EntityData, CouplingMemberRecord> = {
  ...couplingMemberRows,
  applyCanonical(tx, record) {
    const { couplingId, role } = record.data;
    const db = sqliteOf(tx);
    const local = db.select({ role: couplingMember.role, serverVersion: couplingMember.serverVersion }).from(couplingMember).where(eq(couplingMember.id, record.entityId)).get();
    const stale = local?.serverVersion != null && BigInt(local.serverVersion) > BigInt(record.serverVersion);
    if (!stale && role !== null) {
      const holder = and(eq(couplingMember.couplingId, couplingId), eq(couplingMember.role, role), ne(couplingMember.id, record.entityId));
      if (db.select({ id: couplingMember.id }).from(couplingMember).where(holder).get() !== undefined) {
        // Die Eindeutigkeit gilt je Zeile: erst die eigene Rolle abgeben, dann übernimmt sie das andere Mitglied.
        db.update(couplingMember).set({ role: null }).where(eq(couplingMember.id, record.entityId)).run();
        db.update(couplingMember).set({ role: local?.role ?? null }).where(holder).run();
      }
    }
    couplingMemberRows.applyCanonical(tx, record);
  },
};

export const couplingSyncEntities: readonly SyncEntityAdapter[] = [
  // Die Kopplung ist selbst die Eigentumsgrenze; ihr Paar setzt nur der Server.
  serverManaged({ entityType: 'coupling', ownerField: 'personLowId', record: CouplingRecord, table: coupling }),
  couplingMemberEntity,
  serverManaged({ entityType: 'island', ownerField: 'couplingId', record: IslandRecord, table: island }),
  sharedActionEntity,
];

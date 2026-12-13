import { and, eq, isNull } from 'drizzle-orm';

import type { Clock } from '@abnehm/clock';
import { EntityId, Instant } from '@abnehm/contracts/base';
import { RequestUncoupling, requestUncouplingKey } from '@abnehm/contracts/partner';

import type { ReadContext, TransactionContext } from '../local-db';
import { sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { pendingCommandState, withdrawCommand, type LocalCommand, type SyncWriter } from '../sync';
import { activePartner } from './coupling-state';

// Entkoppeln in der App (Spezifikation 5, Abschnitt 5; #130). „Kopplung beenden“ legt lokal die gemeinsame Aktion
// vom Typ `entkoppeln` mit Status `offen` und die Outbox-Operation `requestUncoupling` in einer Transaktion an. Der
// Server nimmt sofort an. Sein Ergebnis bringt die Aktion als `angenommen` und die archivierte Kopplung; danach ist
// das Gerät solo, und der Pull entfernt mit der Revocation-Notice den Partnercache. Solange die Operation nicht gesendet
// wird, lässt sich die Entkopplung zurückziehen; läuft sie bereits, gilt das Ergebnis des Servers. Entkoppeln ist nie
// antwortbedürftig: Die Quellen von „Wir“ und „Momo“ lesen nur ihre eigenen Arten gemeinsamer Aktionen.

/** Die vorgemerkte eigene Entkopplung der aktiven Kopplung. */
export type PendingUncoupling = Readonly<{
  actionId: EntityId;
  /** Ob „Zurückziehen“ noch geht: nur, solange die Operation nicht gesendet wird. */
  withdrawable: boolean;
}>;

export type UncouplingDependencies = Readonly<{ writer: SyncWriter; newId: () => EntityId; clock: Clock }>;

/** `nicht_gekoppelt`, wenn die Kopplung schon endete; `schon_vorgemerkt`, wenn eine Entkopplung wartet. */
export type UncouplingOutcome = 'vorgemerkt' | 'nicht_gekoppelt' | 'schon_vorgemerkt';

/** `wird_gesendet`, wenn die Operation gerade unterwegs ist; `nichts_vorgemerkt`, wenn keine Entkopplung wartet. */
export type WithdrawUncouplingOutcome = 'zurueckgezogen' | 'wird_gesendet' | 'nichts_vorgemerkt';

/** Die vorgemerkte eigene Entkopplung der aktiven Kopplung, sonst `null`. */
export function readPendingUncoupling(tx: ReadContext): PendingUncoupling | null {
  const active = activePartner(tx);
  if (active === null) return null;
  const row = sqliteOf(tx)
    .select({ id: sharedAction.id })
    .from(sharedAction)
    .where(
      and(
        eq(sharedAction.couplingId, active.couplingId),
        eq(sharedAction.kind, 'entkoppeln'),
        eq(sharedAction.status, 'offen'),
        eq(sharedAction.requesterPersonId, active.personId),
      ),
    )
    .get();
  if (row === undefined) return null;
  const actionId = EntityId.parse(row.id);
  return { actionId, withdrawable: pendingCommandState(tx, 'requestUncoupling', requestUncouplingKey(actionId)) === 'vorgemerkt' };
}

/** „Kopplung beenden“, in der Transaktion des Aufrufers: lokale Aktion `offen` und Outbox-Operation zusammen. */
export function requestUncoupling(tx: TransactionContext, { writer, newId, clock }: UncouplingDependencies): UncouplingOutcome {
  const active = activePartner(tx);
  if (active === null) return 'nicht_gekoppelt';
  if (readPendingUncoupling(tx) !== null) return 'schon_vorgemerkt';
  const payload = RequestUncoupling.parse({ actionId: newId() });
  const at = Instant.parse(clock.read().instant);
  sqliteOf(tx)
    .insert(sharedAction)
    .values({
      id: payload.actionId,
      couplingId: active.couplingId,
      kind: 'entkoppeln',
      requesterPersonId: active.personId,
      payload: {},
      status: 'offen',
      decidedAt: null,
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
      serverVersion: null,
    })
    .run();
  writer.command(tx, {
    type: 'requestUncoupling',
    businessKey: requestUncouplingKey(payload.actionId),
    payload,
    knownServerVersion: null,
    affectedRefs: [{ entityType: 'shared_action', entityId: payload.actionId }],
    referencePaths: [],
  });
  return 'vorgemerkt';
}

/** „Zurückziehen“, in der Transaktion des Aufrufers: Outbox-Operation und lokale Aktion zusammen, solange nicht gesendet. */
export function withdrawUncoupling(tx: TransactionContext): WithdrawUncouplingOutcome {
  const pending = readPendingUncoupling(tx);
  if (pending === null) return 'nichts_vorgemerkt';
  const state = withdrawCommand(tx, 'requestUncoupling', requestUncouplingKey(pending.actionId));
  if (state === 'wird_gesendet') return 'wird_gesendet';
  removeLocalAction(tx, pending.actionId);
  return 'zurueckgezogen';
}

/** Die lokal vorgemerkte Aktion, solange der Server sie nicht bestätigt hat. */
function removeLocalAction(tx: TransactionContext, actionId: EntityId) {
  sqliteOf(tx).delete(sharedAction).where(and(eq(sharedAction.id, actionId), isNull(sharedAction.serverVersion))).run();
}

/**
 * Der Fachbefehl für die lokale Befehls-Registry. Erzeugen darf ihn nur `requestUncoupling` oben, das die Kopplung
 * liest; die Registry braucht ihn für die Reconciliation einer dauerhaften Ablehnung: Dann verschwindet die lokale
 * Aktion, und die Kopplung bleibt, wie der Server sie kennt.
 */
export const requestUncouplingCommand: LocalCommand<RequestUncoupling> = {
  type: 'requestUncoupling',
  payload: RequestUncoupling,
  referencePaths: [],
  apply() {
    throw new Error('requestUncoupling entsteht nur im Partnerbereich');
  },
  reconcileRejected(tx, operation) {
    removeLocalAction(tx, RequestUncoupling.parse(operation.payload).actionId);
  },
};

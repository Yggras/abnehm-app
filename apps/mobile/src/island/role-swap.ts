import { and, asc, eq } from 'drizzle-orm';

import { EntityId, type Instant } from '@abnehm/contracts/base';
import { DecideSharedAction, RequestSharedAction, sharedActionDecisionKey, sharedActionRequestKey, type SharedActionDecision } from '@abnehm/contracts/island';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { couplingMember, island, sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { SyncWriter } from '../sync';
import { sharedActionOf } from '../sync/coupling-entities';
import { pendingCommandPayloads } from '../sync/outbox';

// Rollentausch (Spezifikation 4, Abschnitte 2.5 und 7; #196). Auf der geschlüpften Insel beantragt eine Person
// im Momo-Sheet den Tausch, der Partner nimmt an oder lehnt ab (über die Karte auf „Wir“), die beantragende
// Person kann zurückziehen. Getauscht wird auf dem Server; die neuen Rollen kommen per Pull.
//
// Gemeinsame Aktionen sind offline nur vorgemerkt (Spezifikation 4, Abschnitt 11): Die Befehle ändern lokal
// keine Fachzeile, sie stehen nur in der Outbox, und das Lesemodell liest sie dort als vorgemerkt mit. Lehnt der
// Server einen Antrag dauerhaft ab, etwa den späteren von zwei gleichzeitigen, verschwindet er mit seiner
// Outbox-Operation.

/** Ein offener Rollentausch aus Sicht der eigenen Person. */
export type RoleSwap = Readonly<{
  actionId: EntityId;
  by: 'self' | 'partner';
  /** Vom Server bestätigt erstellt; `null`, solange der eigene Antrag nur vorgemerkt ist. */
  createdAt: Instant | null;
  /** Die eigene Annahme ist vorgemerkt; getauscht wird mit dem nächsten Sync. */
  accepted: boolean;
}>;

/** Der offene Rollentausch der Kopplung samt vorgemerkter Befehle, sonst `null`. */
export function readRoleSwap(tx: ReadContext, { couplingId, personId }: Readonly<{ couplingId: EntityId; personId: EntityId }>): RoleSwap | null {
  const decisions = pendingCommandPayloads(tx, 'decideSharedAction').map((payload) => DecideSharedAction.parse(payload));
  // Abgelehnt oder zurückgezogen ist ein Antrag sofort weg; angenommen bleibt er bis zum Tausch sichtbar.
  const decided = new Set(decisions.filter((decision) => decision.decision !== 'annehmen').map((decision) => decision.actionId));
  const accepted = new Set(decisions.filter((decision) => decision.decision === 'annehmen').map((decision) => decision.actionId));
  const canonical = sqliteOf(tx)
    .select()
    .from(sharedAction)
    .where(and(eq(sharedAction.couplingId, couplingId), eq(sharedAction.kind, 'rollentausch'), eq(sharedAction.status, 'offen')))
    .orderBy(asc(sharedAction.createdAt))
    .all()
    .map(sharedActionOf)
    .filter((action) => !decided.has(action.id))
    .at(-1);
  // Ein bestätigter offener Antrag geht einem vorgemerkten vor: Den vorgemerkten lehnt der Server dann ab.
  if (canonical !== undefined) {
    return { actionId: canonical.id, by: canonical.requesterPersonId === personId ? 'self' : 'partner', createdAt: canonical.createdAt, accepted: accepted.has(canonical.id) };
  }
  const pending = pendingCommandPayloads(tx, 'requestSharedAction')
    .map((payload) => RequestSharedAction.parse(payload))
    .filter((request) => request.type === 'rollentausch' && !decided.has(request.actionId))
    .at(-1);
  return pending === undefined ? null : { actionId: pending.actionId, by: 'self', createdAt: null, accepted: false };
}

/** Die aktive Kopplung der eigenen Person mit geschlüpfter Insel; nur dort lässt sich tauschen. */
function activeIsland(tx: ReadContext): Readonly<{ couplingId: EntityId; personId: EntityId }> | null {
  const own = readOwnPerson(tx);
  if (own === undefined) return null;
  const personId = EntityId.parse(own.id);
  const db = sqliteOf(tx);
  const membership = db
    .select({ couplingId: couplingMember.couplingId })
    .from(couplingMember)
    .where(and(eq(couplingMember.personId, personId), eq(couplingMember.couplingStatus, 'aktiv')))
    .get();
  if (membership === undefined) return null;
  const couplingId = EntityId.parse(membership.couplingId);
  const state = db.select({ state: island.state }).from(island).where(eq(island.couplingId, couplingId)).get()?.state;
  return state === 'aktiv' ? { couplingId, personId } : null;
}

/** Ergebnis eines Befehls des Rollentauschs; `nicht_moeglich`, wenn der lokale Stand ihn nicht zulässt. */
export type RoleSwapOutcome = 'vorgemerkt' | 'nicht_moeglich';

export type RoleSwapDependencies = Readonly<{
  writer: SyncWriter;
  newId: () => EntityId;
  /** Zone des Geräts für `decideSharedAction`; der Rollentausch nutzt sie nicht, der Vertrag verlangt sie. */
  timeZone: () => DecideSharedAction['timeZone'];
}>;

/**
 * Die Befehle des Rollentauschs, je in der Transaktion des Aufrufers. Beantragen geht nur auf der geschlüpften
 * Insel ohne offenen Tausch, annehmen und ablehnen nur einen des Partners, zurückziehen nur einen eigenen.
 */
export function roleSwapCommands({ writer, newId, timeZone }: RoleSwapDependencies) {
  const current = (tx: ReadContext) => {
    const at = activeIsland(tx);
    return at === null ? null : { swap: readRoleSwap(tx, at) };
  };
  const decide = (tx: TransactionContext, actionId: EntityId, decision: SharedActionDecision, allowed: (swap: RoleSwap) => boolean): RoleSwapOutcome => {
    const swap = current(tx)?.swap;
    if (swap == null || swap.actionId !== actionId || swap.accepted || !allowed(swap)) return 'nicht_moeglich';
    writer.command(tx, {
      type: 'decideSharedAction',
      businessKey: sharedActionDecisionKey(actionId),
      payload: DecideSharedAction.parse({ actionId, decision, timeZone: timeZone() }),
      knownServerVersion: null,
      affectedRefs: [],
      referencePaths: [],
    });
    return 'vorgemerkt';
  };
  return {
    propose(tx: TransactionContext): RoleSwapOutcome {
      const state = current(tx);
      if (state === null || state.swap !== null) return 'nicht_moeglich';
      const actionId = newId();
      writer.command(tx, {
        type: 'requestSharedAction',
        businessKey: sharedActionRequestKey(actionId),
        payload: RequestSharedAction.parse({ type: 'rollentausch', actionId, payload: {} }),
        knownServerVersion: null,
        affectedRefs: [],
        referencePaths: [],
      });
      return 'vorgemerkt';
    },
    // Antworten geht erst auf einen vom Server bestätigten Antrag des Partners.
    accept: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'annehmen', (swap) => swap.by === 'partner' && swap.createdAt !== null),
    decline: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'ablehnen', (swap) => swap.by === 'partner' && swap.createdAt !== null),
    withdraw: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'zurueckziehen', (swap) => swap.by === 'self'),
  };
}

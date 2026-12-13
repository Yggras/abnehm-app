import { and, eq } from 'drizzle-orm';

import { EntityId } from '@abnehm/contracts/base';
import {
  DecideSharedAction,
  RequestSharedAction,
  sharedActionDecisionKey,
  sharedActionRequestKey,
  IslandState,
  type RequestedSharedActionType,
  type SharedActionDecision,
} from '@abnehm/contracts/island';

import type { ReadContext, TransactionContext } from '../local-db';
import { couplingMember, island } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { SyncWriter } from '../sync';
import { pendingCommandPayloads } from '../sync/outbox';

// Gemeinsame Aktionen in der App (Spezifikation 0, Abschnitt 9): Sie sind offline nur vorgemerkt (Spezifikation 4,
// Abschnitt 11), ändern lokal keine Fachzeile und stehen nur in der Outbox. Die Lesemodelle von Rollenwahl (#180),
// Rollentausch (#196) und Deko schenken (#198) lesen sie dort mit; die Befehle schreiben sie über den Sync-Writer.

/** Ergebnis eines Befehls einer gemeinsamen Aktion; `nicht_moeglich`, wenn der lokale Stand ihn nicht zulässt. */
export type SharedActionOutcome = 'vorgemerkt' | 'nicht_moeglich';

/** Was die Befehle einer Art gemeinsamer Aktionen brauchen. */
export type SharedActionDependencies = Readonly<{
  writer: SyncWriter;
  newId: () => EntityId;
  /** Zone des Geräts für `decideSharedAction`; bei angenommener Rollenwahl wird sie die Zeitzone der Insel. */
  timeZone: () => DecideSharedAction['timeZone'];
}>;

/** Vorgemerkte Entscheidungen: abgelehnt oder zurückgezogen ist eine Aktion sofort weg, angenommen bleibt sie bis zum Sync. */
export type PendingDecisions = Readonly<{ decided: ReadonlySet<EntityId>; accepted: ReadonlySet<EntityId> }>;

export function pendingDecisions(tx: ReadContext): PendingDecisions {
  const decisions = pendingCommandPayloads(tx, 'decideSharedAction').map((payload) => DecideSharedAction.parse(payload));
  return {
    decided: new Set(decisions.filter((decision) => decision.decision !== 'annehmen').map((decision) => decision.actionId)),
    accepted: new Set(decisions.filter((decision) => decision.decision === 'annehmen').map((decision) => decision.actionId)),
  };
}

/** Die vorgemerkten eigenen Anträge dieser Art, die nicht schon zurückgezogen sind, in der Reihenfolge der Outbox. */
export function pendingRequests<T extends RequestedSharedActionType>(tx: ReadContext, type: T, { decided }: PendingDecisions) {
  return pendingCommandPayloads(tx, 'requestSharedAction')
    .map((payload) => RequestSharedAction.parse(payload))
    .filter((request): request is Extract<RequestSharedAction, { type: T }> => request.type === type && !decided.has(request.actionId));
}

/** Der jüngste vorgemerkte eigene Antrag dieser Art, der nicht schon zurückgezogen ist. */
export function pendingRequest<T extends RequestedSharedActionType>(tx: ReadContext, type: T, pending: PendingDecisions) {
  return pendingRequests(tx, type, pending).at(-1);
}

/** Die aktive Kopplung der Person samt Zustand ihrer Insel; `null` ohne aktive Kopplung. */
export function activeCoupling(tx: ReadContext, personId: EntityId): Readonly<{ couplingId: EntityId; islandState: IslandState | null }> | null {
  const db = sqliteOf(tx);
  const membership = db
    .select({ couplingId: couplingMember.couplingId })
    .from(couplingMember)
    .where(and(eq(couplingMember.personId, personId), eq(couplingMember.couplingStatus, 'aktiv')))
    .get();
  if (membership === undefined) return null;
  const couplingId = EntityId.parse(membership.couplingId);
  // Die Insel kommt im selben Pull wie die Kopplung; bis dahin hat sie keinen Zustand.
  const state = db.select({ state: island.state }).from(island).where(eq(island.couplingId, couplingId)).get()?.state;
  return { couplingId, islandState: state === undefined ? null : IslandState.parse(state) };
}

/** Merkt einen Antrag in der Outbox vor; die ID vergibt das Gerät. */
export function requestSharedAction(writer: SyncWriter, tx: TransactionContext, request: RequestSharedAction): void {
  writer.command(tx, {
    type: 'requestSharedAction',
    businessKey: sharedActionRequestKey(request.actionId),
    payload: RequestSharedAction.parse(request),
    knownServerVersion: null,
    affectedRefs: [],
    referencePaths: [],
  });
}

/** Merkt eine Entscheidung in der Outbox vor, mit der Zone des Geräts. */
export function decideSharedAction(writer: SyncWriter, tx: TransactionContext, decision: Readonly<{ actionId: EntityId; decision: SharedActionDecision; timeZone: DecideSharedAction['timeZone'] }>): void {
  writer.command(tx, {
    type: 'decideSharedAction',
    businessKey: sharedActionDecisionKey(decision.actionId),
    payload: DecideSharedAction.parse(decision),
    knownServerVersion: null,
    affectedRefs: [],
    referencePaths: [],
  });
}

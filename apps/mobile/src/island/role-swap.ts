import { and, asc, eq } from 'drizzle-orm';

import { EntityId, type Instant } from '@abnehm/contracts/base';
import type { SharedActionDecision } from '@abnehm/contracts/island';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { sharedActionOf } from '../sync/coupling-entities';
import {
  activeCoupling,
  decideSharedAction,
  pendingDecisions,
  pendingRequest,
  requestSharedAction,
  type SharedActionDependencies,
  type SharedActionOutcome,
} from './pending-shared-actions';

// Rollentausch (Spezifikation 4, Abschnitte 2.5 und 7; #196). Auf der geschlüpften Insel beantragt eine Person
// im Momo-Sheet den Tausch, der Partner nimmt an oder lehnt ab (über die Karte auf „Wir“), die beantragende
// Person kann zurückziehen. Getauscht wird auf dem Server; die neuen Rollen kommen per Pull. Anträge und
// Entscheidungen sind offline nur vorgemerkt (`pending-shared-actions.ts`). Lehnt der Server einen Antrag dauerhaft
// ab, etwa den späteren von zwei gleichzeitigen, verschwindet er mit seiner Outbox-Operation.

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
  const pending = pendingDecisions(tx);
  const canonical = sqliteOf(tx)
    .select()
    .from(sharedAction)
    .where(and(eq(sharedAction.couplingId, couplingId), eq(sharedAction.kind, 'rollentausch'), eq(sharedAction.status, 'offen')))
    .orderBy(asc(sharedAction.createdAt))
    .all()
    .map(sharedActionOf)
    .filter((action) => !pending.decided.has(action.id))
    .at(-1);
  // Ein bestätigter offener Antrag geht einem vorgemerkten vor: Den vorgemerkten lehnt der Server dann ab.
  if (canonical !== undefined) {
    return { actionId: canonical.id, by: canonical.requesterPersonId === personId ? 'self' : 'partner', createdAt: canonical.createdAt, accepted: pending.accepted.has(canonical.id) };
  }
  const own = pendingRequest(tx, 'rollentausch', pending);
  return own === undefined ? null : { actionId: own.actionId, by: 'self', createdAt: null, accepted: false };
}

/** Ob die eigene Person den Tausch beantworten kann: ein vom Server bestätigter Antrag des Partners, noch nicht angenommen. */
export function answerable(swap: RoleSwap): boolean {
  return swap.by === 'partner' && swap.createdAt !== null && !swap.accepted;
}

/** Wo die eigene Person gerade steht: ohne geschlüpfte Insel oder auf ihr, mit dem offenen Tausch oder ohne. */
type SwapStage = Readonly<{ type: 'keine_insel' }> | Readonly<{ type: 'insel'; swap: RoleSwap | null }>;

function swapStage(tx: ReadContext): SwapStage {
  const own = readOwnPerson(tx);
  if (own === undefined) return { type: 'keine_insel' };
  const personId = EntityId.parse(own.id);
  const coupling = activeCoupling(tx, personId);
  if (coupling?.islandState !== 'aktiv') return { type: 'keine_insel' };
  return { type: 'insel', swap: readRoleSwap(tx, { couplingId: coupling.couplingId, personId }) };
}

/** Ergebnis eines Befehls des Rollentauschs. */
export type RoleSwapOutcome = SharedActionOutcome;

/**
 * Die Befehle des Rollentauschs, je in der Transaktion des Aufrufers. Beantragen geht nur auf der geschlüpften
 * Insel ohne offenen Tausch, annehmen und ablehnen nur einen bestätigten des Partners, zurückziehen nur einen eigenen.
 */
export function roleSwapCommands({ writer, newId, timeZone }: SharedActionDependencies) {
  const decide = (tx: TransactionContext, actionId: EntityId, decision: SharedActionDecision, allowed: (swap: RoleSwap) => boolean): RoleSwapOutcome => {
    const stage = swapStage(tx);
    if (stage.type !== 'insel' || stage.swap === null || stage.swap.actionId !== actionId || !allowed(stage.swap)) return 'nicht_moeglich';
    decideSharedAction(writer, tx, { actionId, decision, timeZone: timeZone() });
    return 'vorgemerkt';
  };
  return {
    propose(tx: TransactionContext): RoleSwapOutcome {
      const stage = swapStage(tx);
      if (stage.type !== 'insel' || stage.swap !== null) return 'nicht_moeglich';
      requestSharedAction(writer, tx, { type: 'rollentausch', actionId: newId(), payload: {} });
      return 'vorgemerkt';
    },
    accept: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'annehmen', answerable),
    decline: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'ablehnen', answerable),
    withdraw: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'zurueckziehen', (swap) => swap.by === 'self' && !swap.accepted),
  };
}

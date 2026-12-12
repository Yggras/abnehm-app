import { and, asc, eq } from 'drizzle-orm';

import { EntityId, type Instant } from '@abnehm/contracts/base';
import type { SharedActionDecision } from '@abnehm/contracts/island';
import { IslandObjectOrigin } from '@abnehm/contracts/island-records';
import { decideGift } from '@abnehm/game-rules/building';
import { indexCatalog, type ArtKey } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { islandObject, sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { sharedActionOf } from '../sync/coupling-entities';
import {
  activeCoupling,
  decideSharedAction,
  pendingDecisions,
  pendingRequests,
  requestSharedAction,
  type SharedActionDependencies,
  type SharedActionOutcome,
} from './pending-shared-actions';

// Deko schenken in der App (Spezifikation 4, Abschnitt 7, „Lager“; #198). Im Lager-Sheet verschenkt eine Person Deko
// aus ihrem Lager oder zieht das Geschenk zurück; die beschenkte Person nimmt dort an oder lehnt ab, wohin auch die
// Karte auf „Wir“ führt. Anträge und Entscheidungen sind offline nur vorgemerkt (`pending-shared-actions.ts`).
// Vorgemerkt ist ein Stück, solange ein eigenes Geschenk dafür offen ist, ob schon vom Server bestätigt oder erst in
// der Outbox; so lange ist es nicht platzierbar (`object-options.ts`, `object-commands.ts`). Den Besitzwechsel nach
// der Annahme bringt der Pull.

const catalog = indexCatalog(gameCatalog);

/** Ein offenes Geschenk aus Sicht der eigenen Person. */
export type DecoGift = Readonly<{
  actionId: EntityId;
  islandObjectId: EntityId;
  decoKey: string;
  /** Grafik der Deko; ein unbekannter Schlüssel zeichnet sich neutral. */
  art: ArtKey;
  by: 'self' | 'partner';
  /** Vom Server bestätigt erstellt; `null`, solange der eigene Antrag nur vorgemerkt ist. */
  createdAt: Instant | null;
  /** Die eigene Annahme ist vorgemerkt; das Stück kommt mit dem nächsten Sync. */
  accepted: boolean;
}>;

const artOf = (decoKey: string): ArtKey => {
  const deko = catalog.find('deko', decoKey);
  return deko.type === 'found' ? deko.entry.art : decoKey;
};

/** Die offenen Geschenke der Kopplung samt vorgemerkter Befehle, älteste zuerst. */
export function readDecoGifts(tx: ReadContext, { couplingId, personId }: Readonly<{ couplingId: EntityId; personId: EntityId }>): DecoGift[] {
  const pending = pendingDecisions(tx);
  const confirmed = sqliteOf(tx)
    .select()
    .from(sharedAction)
    .where(and(eq(sharedAction.couplingId, couplingId), eq(sharedAction.kind, 'deko_schenken'), eq(sharedAction.status, 'offen')))
    .orderBy(asc(sharedAction.createdAt), asc(sharedAction.id))
    .all()
    .map(sharedActionOf)
    .flatMap((action) => (action.type === 'deko_schenken' && !pending.decided.has(action.id) ? [action] : []))
    .map(
      (action): DecoGift => ({
        actionId: action.id,
        islandObjectId: action.payload.islandObjectId,
        decoKey: action.payload.decoKey,
        art: artOf(action.payload.decoKey),
        by: action.requesterPersonId === personId ? 'self' : 'partner',
        createdAt: action.createdAt,
        accepted: pending.accepted.has(action.id),
      }),
    );
  const known = new Set(confirmed.map((gift) => gift.actionId));
  const queued = pendingRequests(tx, 'deko_schenken', pending)
    .filter((request) => !known.has(request.actionId))
    .map(
      ({ actionId, payload }): DecoGift => ({
        actionId,
        islandObjectId: payload.islandObjectId,
        decoKey: payload.decoKey,
        art: artOf(payload.decoKey),
        by: 'self',
        createdAt: null,
        accepted: false,
      }),
    );
  return [...confirmed, ...queued];
}

/** Ob die eigene Person das Geschenk beantworten kann: ein vom Server bestätigtes des Partners, noch nicht angenommen. */
export function answerableGift(gift: DecoGift): gift is DecoGift & Readonly<{ createdAt: Instant }> {
  return gift.by === 'partner' && gift.createdAt !== null && !gift.accepted;
}

/** Die offenen Geschenke der eigenen Person auf der geschlüpften Insel; ohne sie `null`. */
function giftStage(tx: ReadContext): Readonly<{ personId: EntityId; gifts: DecoGift[] }> | null {
  const own = readOwnPerson(tx);
  if (own === undefined) return null;
  const personId = EntityId.parse(own.id);
  const coupling = activeCoupling(tx, personId);
  if (coupling?.islandState !== 'aktiv') return null;
  return { personId, gifts: readDecoGifts(tx, { couplingId: coupling.couplingId, personId }) };
}

/**
 * Die Befehle von Deko schenken, je in der Transaktion des Aufrufers. Verschenken geht nur mit eigener Deko aus dem
 * Lager, die nicht schon vorgemerkt ist; nie mit Gebautem (`decideGift`). Annehmen und ablehnen geht nur ein
 * bestätigtes Geschenk des Partners, zurückziehen nur ein eigenes.
 */
export function decoGiftCommands({ writer, newId, timeZone }: SharedActionDependencies) {
  const decide = (tx: TransactionContext, actionId: EntityId, decision: SharedActionDecision, allowed: (gift: DecoGift) => boolean): SharedActionOutcome => {
    const gift = giftStage(tx)?.gifts.find((candidate) => candidate.actionId === actionId);
    if (gift === undefined || !allowed(gift)) return 'nicht_moeglich';
    decideSharedAction(writer, tx, { actionId, decision, timeZone: timeZone() });
    return 'vorgemerkt';
  };
  return {
    gift(tx: TransactionContext, islandObjectId: EntityId): SharedActionOutcome {
      const stage = giftStage(tx);
      if (stage === null || stage.gifts.some((gift) => gift.islandObjectId === islandObjectId)) return 'nicht_moeglich';
      const object = sqliteOf(tx).select().from(islandObject).where(eq(islandObject.id, islandObjectId)).get();
      if (object === undefined || object.ownerPersonId !== stage.personId || object.deletedAt !== null) return 'nicht_moeglich';
      const decision = decideGift(catalog, { object: { catalogKey: object.catalogKey, origin: IslandObjectOrigin.parse(object.origin) }, inStorage: object.fieldId === null });
      if (decision.type === 'verboten') return 'nicht_moeglich';
      requestSharedAction(writer, tx, { type: 'deko_schenken', actionId: newId(), payload: { islandObjectId, decoKey: object.catalogKey } });
      return 'vorgemerkt';
    },
    accept: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'annehmen', answerableGift),
    decline: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'ablehnen', answerableGift),
    withdraw: (tx: TransactionContext, actionId: EntityId) => decide(tx, actionId, 'zurueckziehen', (gift) => gift.by === 'self'),
  };
}

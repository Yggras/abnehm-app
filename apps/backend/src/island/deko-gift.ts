import { and, eq, ne, sql } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { IslandObjectOrigin, islandEventId } from '@abnehm/contracts/island-records';
import { notificationIntentId } from '@abnehm/contracts/notifications';
import { decideGift, giftOccasionKey } from '@abnehm/game-rules/building';
import { indexCatalog } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';

import { changeWriter, updated } from '../coupling/change-writer.ts';
import type { SharedActionKind } from '../coupling/shared-actions.ts';
import type { DbExecutor } from '../database.ts';
import { couplingMember, island, islandEvent, islandObject, sharedAction } from '../db/schema/index.ts';
import { CommandRejection } from '../sync/commands.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';
import { gameRejection } from './game-rejection.ts';

// Deko schenken (Spezifikation 4, Abschnitt 7, „Lager“; #198): Eine Person verschenkt Deko aus ihrem Lager, der
// Partner nimmt an oder lehnt ab. Den Rahmen samt Beteiligung, Zurückziehen und Ablehnen liefert
// `shared-actions.ts` (#107); dass das Stück der antragstellenden Person gehört, prüft die zentrale Autorisierung
// (`shared_action_request`). Bis zur Entscheidung ist das Stück vorgemerkt: Eine offene Aktion sperrt Platzieren
// (`object-commands.ts`) und ein zweites Geschenk desselben Stücks. Bei Annahme wechselt es atomar ins Lager des
// Partners, und beide sehen das gemeinsame Ereignis „Deko geschenkt“. Bei Ablehnen oder Zurückziehen ändert sich
// am Stück nichts; es ist damit wieder platzierbar.
//
// Gleichzeitige Befehle zum selben Stück ordnet die Sperre seiner Zeile (`lockObject`).

const catalog = indexCatalog(gameCatalog);

/** Sperrt das Stück; nach erfolgreicher Autorisierung gibt es es. */
async function lockObject(tx: DbExecutor, islandObjectId: EntityId) {
  const [object] = await tx.select().from(islandObject).where(eq(islandObject.id, islandObjectId)).for('update');
  if (object === undefined) throw new Error('Inselobjekt fehlt trotz Autorisierung');
  return object;
}

/** Ob für das Stück ein Geschenk offen ist, außer `except`; es ist dann vorgemerkt. */
export async function giftPending(tx: DbExecutor, islandObjectId: EntityId, except?: EntityId): Promise<boolean> {
  const [open] = await tx
    .select({ id: sharedAction.id })
    .from(sharedAction)
    .where(
      and(
        eq(sharedAction.kind, 'deko_schenken'),
        eq(sharedAction.status, 'offen'),
        sql`${sharedAction.payload}->>'islandObjectId' = ${islandObjectId}`,
        except === undefined ? undefined : ne(sharedAction.id, except),
      ),
    )
    .limit(1);
  return open !== undefined;
}

export const decoGiftKind: SharedActionKind<'deko_schenken'> = {
  type: 'deko_schenken',
  async request(tx, { action, partnerPersonId, at }) {
    const object = await lockObject(tx, action.payload.islandObjectId);
    if (object.catalogKey !== action.payload.decoKey) throw new CommandRejection('invalid_payload');
    const [current] = await tx.select({ state: island.state }).from(island).where(eq(island.id, object.islandId));
    if (current?.state !== 'aktiv') throw new CommandRejection('conflict');
    const decision = decideGift(catalog, { object: { catalogKey: object.catalogKey, origin: IslandObjectOrigin.parse(object.origin) }, inStorage: object.fieldId === null });
    if (decision.type === 'verboten') throw gameRejection(decision);
    if (await giftPending(tx, action.payload.islandObjectId, action.id)) throw new CommandRejection('conflict');

    const [requester] = await tx
      .select({ displayName: couplingMember.displayName })
      .from(couplingMember)
      .where(and(eq(couplingMember.couplingId, action.couplingId), eq(couplingMember.personId, action.requesterPersonId)));
    if (requester === undefined) throw new Error('Antragsteller ist kein Mitglied der Kopplung');
    await insertNotificationIntent(tx, {
      intentId: notificationIntentId({ sourceEventId: action.id, recipientPersonId: partnerPersonId, type: 'deko_geschenk' }),
      sourceEventId: action.id,
      recipientPersonId: partnerPersonId,
      type: 'deko_geschenk',
      messageKey: 'deko_geschenk',
      createdAt: Instant.parse(at.toISOString()),
      payload: { actionId: action.id, decoKey: action.payload.decoKey, senderDisplayName: requester.displayName },
    });
  },
  async accept(tx, { action, partnerPersonId, at }) {
    const objectId = action.payload.islandObjectId;
    const object = await lockObject(tx, objectId);
    // Vorgemerkt bleibt das Stück im Lager der antragstellenden Person; alles andere ist ein Integrationsfehler.
    if (object.ownerPersonId !== action.requesterPersonId || object.fieldId !== null || object.deletedAt !== null) throw new CommandRejection('conflict');
    const couplingId = EntityId.parse(action.couplingId);
    const islandId = EntityId.parse(object.islandId);
    const write = changeWriter(tx, at);
    await write({ entityType: 'island_object', couplingId }, async (stamp) => {
      await tx.update(islandObject).set({ ownerPersonId: partnerPersonId, ...updated(stamp) }).where(eq(islandObject.id, objectId));
      return objectId;
    });
    const occasionKey = giftOccasionKey(action.id);
    const eventId = islandEventId(islandId, occasionKey);
    await write({ entityType: 'island_event', couplingId }, async (stamp) => {
      await tx.insert(islandEvent).values({
        id: eventId,
        islandId,
        couplingId,
        type: 'deko_geschenkt',
        templateKey: object.catalogKey,
        responsiblePersonId: null,
        occasionKey,
        status: 'abgeschlossen',
        reward: null,
        occurredAt: at,
        ...stamp,
      });
      return eventId;
    });
  },
};

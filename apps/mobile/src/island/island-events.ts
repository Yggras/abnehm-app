import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { ClaimEventReward, claimEventRewardKey, IslandEventKind, MarkEventsSeen, markEventsSeenKey, type MomoSlot } from '@abnehm/contracts/island';
import { DiscoveryEventDetails, eventRewardId, IslandObjectOrigin, MomoWishDetails, VisitorEventDetails, type VisitorReward } from '@abnehm/contracts/island-records';
import { indexCatalog, parseEndlessAreaKey, type ArtKey } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';
import { isWishFulfilled, resolveClaimedReward, resolveMomoWishReward, type WishObject } from '@abnehm/game-rules/events';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { blueprintUnlock, islandEvent, islandEventState, islandObject, momoAccessory } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { LocalCommand } from '../sync';
import { onlyTheGameService, playingRole, type IslandCommandDependencies } from './island-access';
import { hasPendingCornerMove, undressUnconfirmed } from './momo-wardrobe';

// Insel-Ereignisse in der App (Spezifikation 4, Abschnitt 9; #202). Ereignisse entstehen nur auf dem
// Server und kommen per Pull. Das Gerät zeigt sie, merkt sie als gesehen vor und holt Belohnungen offline
// vorläufig ab: Ereignisstand und Belohnung stehen lokal sofort mit ihrer Outbox-Operation in einer
// Transaktion. Ob ein Wunsch erfüllt ist und welche Belohnung es gibt, rechnet das Gerät mit denselben
// Spielregeln wie der Server; der Server bestätigt kanonisch. Lehnt er ab oder gewährt er etwas anderes,
// verschwindet die vorläufige Belohnung in derselben Transaktion wie die Operation.
//
// Entdeckung (#204): Mit einem neuen Gebiet kommt für beide Personen eine Entdeckung. Ihre Baupläne sind mit
// dem Ereignis für die Insel freigeschaltet; die Entdeckungs-Deko holt jede Person selbst ab. Eine Entdeckung
// ohne Deko (endlose Gebiete) wartet nur, bis die Person sie gesehen hat.
//
// Momos Wunsch (#206): Momo wünscht sich, dass die Person ein Objekt neu in ihre Ecke stellt; dafür kommt ein
// Accessoire in den gemeinsamen Schrank. Erfüllbar ist der Wunsch, sobald der Server ihn so gesetzt hat oder
// eine eigene, noch ausstehende Operation ein Objekt in die Ecke stellt (`hasPendingCornerMove`); der Server
// prüft dieselbe Handlung bei ihrem Eingang.

const catalog = indexCatalog(gameCatalog);

const nameOf = (kind: 'bauplan' | 'deko' | 'besuchervorlage' | 'gebiet' | 'landschaftsvorlage' | 'accessoire', key: string): string => {
  const found = catalog.find(kind, key);
  return found.type === 'found' ? found.entry.name : key;
};

/** Bauplan oder Deko eines Besuchers bzw. einer Entdeckung mit sichtbarem Namen und Grafik. */
export type ShownObjectReward = VisitorReward & Readonly<{ name: string; art: ArtKey }>;

/** Eine Belohnung mit sichtbarem Namen und Grafik: Bauplan, Deko oder ein Accessoire aus Momos Wunsch (#206). */
export type ShownReward = ShownObjectReward | Readonly<{ type: 'accessoire'; key: string; name: string; art: ArtKey; slot: MomoSlot }>;

/**
 * Ein Accessoire mit sichtbarem Namen, Grafik und Stelle. Einen unbekannten Schlüssel (neuerer Katalog) zeigt der
 * Wunsch wie `shownReward` unter seinem Schlüssel, damit er abholbar bleibt; die Stelle richtet dann nur die
 * Vorschau aus. Der Schrank (`readWardrobe`) blendet solche Stücke dagegen aus, weil Momo sie nicht tragen kann.
 */
function shownAccessory(key: string): Extract<ShownReward, { type: 'accessoire' }> {
  const accessory = catalog.find('accessoire', key);
  return accessory.type === 'found'
    ? { type: 'accessoire', key, name: accessory.entry.name, art: accessory.entry.art, slot: accessory.entry.slot }
    : { type: 'accessoire', key, name: key, art: key, slot: 'kopf' };
}

function shownReward(reward: VisitorReward): ShownObjectReward {
  if (reward.type === 'deko') {
    const deko = catalog.find('deko', reward.key);
    return { ...reward, name: nameOf('deko', reward.key), art: deko.type === 'found' ? deko.entry.art : reward.key };
  }
  const blueprint = catalog.find('bauplan', reward.key);
  return { ...reward, name: nameOf('bauplan', reward.key), art: blueprint.type === 'found' ? blueprint.entry.art[0] : reward.key };
}

/** Ein Besucher mit Wunsch, wie die zuständige Person ihn sieht. */
export type VisitorWish = Readonly<{
  kind: 'besuch';
  eventId: EntityId;
  stateId: EntityId;
  occurredAt: Instant;
  visitor: Readonly<{ key: string; name: string; animal: ArtKey }>;
  wish: Readonly<{ blueprintKey: string; name: string }>;
  /** Geplante Belohnung; beim Abholen kann der Server eine andere bestimmen. */
  reward: ShownObjectReward;
  /** Ob die Person das Ereignis schon angesehen hat. */
  seen: boolean;
  /** Ob die Bedingung erfüllt ist und die Belohnung abgeholt werden kann. */
  claimable: boolean;
}>;

/** Eine Entdeckung, wie jede Person sie sieht: das neue Gebiet, seine Baupläne für die Insel und die Deko zum Abholen. */
export type Discovery = Readonly<{
  kind: 'entdeckung';
  eventId: EntityId;
  stateId: EntityId;
  occurredAt: Instant;
  /** Name des Gebiets; bei einem endlosen Gebiet der Name seiner Landschaftsvorlage. */
  area: Readonly<{ key: string; name: string }>;
  blueprints: readonly Readonly<{ key: string; name: string }>[];
  /**
   * Bild der Entdeckung: die Deko zum Abholen, ohne Deko die erste Stufe des ersten neuen Bauplans. Die Katalogprüfung
   * verlangt Entdeckungs-Baupläne je Rolle, eines von beiden gibt es also immer.
   */
  art: ArtKey;
  /** Entdeckungs-Deko für das eigene Lager; leer bei endlosen Gebieten. */
  deko: readonly ShownObjectReward[];
  seen: boolean;
  /** Ob es Deko gibt, die die Person noch abholen kann. */
  claimable: boolean;
}>;

/** Momos Wunsch, wie die zuständige Person ihn sieht: ein Objekt neu in die eigene Ecke für ein Accessoire. */
export type MomoWish = Readonly<{
  kind: 'momos_wunsch';
  eventId: EntityId;
  stateId: EntityId;
  occurredAt: Instant;
  /** Das Accessoire, das Momo sich wünscht; es kommt in den gemeinsamen Schrank. */
  reward: Extract<ShownReward, { type: 'accessoire' }>;
  seen: boolean;
  claimable: boolean;
}>;

/** Ein Insel-Ereignis der Person. */
export type IslandEvent = VisitorWish | Discovery | MomoWish;

/**
 * Was für die Person auf der Insel wartet: alle noch nicht abgeholten Ereignisse, neueste zuerst. Neu ist,
 * was sie noch nicht gesehen hat; abgeholt hat sie keines davon. Eine Entdeckung ohne Deko bleibt, bis die
 * Person sie gesehen hat. Ereignisse verfallen nie.
 */
export type IslandEvents = Readonly<{ open: readonly IslandEvent[] }>;

/** Die offenen Ereignisse der Person auf der Insel. */
export function readIslandEvents(tx: ReadContext, { islandId, personId }: Readonly<{ islandId: EntityId; personId: EntityId }>): IslandEvents {
  const db = sqliteOf(tx);
  const rows = db
    .select({ event: islandEvent, state: islandEventState })
    .from(islandEvent)
    .innerJoin(islandEventState, and(eq(islandEventState.islandEventId, islandEvent.id), eq(islandEventState.personId, personId)))
    .where(and(eq(islandEvent.islandId, islandId), inArray(islandEvent.type, IslandEventKind.options), isNull(islandEventState.claimedAt)))
    .orderBy(desc(islandEvent.occurredAt), desc(islandEvent.occasionKey))
    .all();
  const built = ownBuilt(tx, islandId, personId);
  const cornerMovePending = hasPendingCornerMove(tx, islandId);
  return {
    open: rows.flatMap(({ event, state }): IslandEvent[] => {
      if (event.type === 'entdeckung') {
        const discovery = discoveryOf(event, state);
        return discovery === null || (!discovery.claimable && discovery.seen) ? [] : [discovery];
      }
      if (event.type === 'momos_wunsch') {
        const details = MomoWishDetails.safeParse(event.reward);
        if (!details.success || event.responsiblePersonId !== personId) return [];
        return [{
          kind: 'momos_wunsch' as const,
          eventId: EntityId.parse(event.id),
          stateId: EntityId.parse(state.id),
          occurredAt: Instant.parse(event.occurredAt),
          reward: shownAccessory(details.data.reward.key),
          seen: state.seenAt !== null,
          claimable: momoWishClaimable(event.status, cornerMovePending),
        }];
      }
      // Inselwetter kommt mit seinem Ticket (#207).
      const details = VisitorEventDetails.safeParse(event.reward);
      if (event.type !== 'besuch' || event.templateKey === null || !details.success) return [];
      const template = catalog.find('besuchervorlage', event.templateKey);
      const claimable = claimableOf(event, details.data, personId, built);
      return [{
        kind: 'besuch' as const,
        eventId: EntityId.parse(event.id),
        stateId: EntityId.parse(state.id),
        occurredAt: Instant.parse(event.occurredAt),
        visitor: { key: event.templateKey, name: nameOf('besuchervorlage', event.templateKey), animal: template.type === 'found' ? template.entry.animal : event.templateKey },
        wish: { blueprintKey: details.data.wish.blueprintKey, name: nameOf('bauplan', details.data.wish.blueprintKey) },
        reward: shownReward(details.data.reward),
        seen: state.seenAt !== null,
        claimable,
      }];
    }),
  };
}

/** Eine Entdeckung aus Ereignis und eigenem Stand; `null` bei unlesbarem Inhalt. */
function discoveryOf(
  event: Readonly<{ id: string; reward: unknown; occurredAt: string }>,
  state: Readonly<{ id: string; seenAt: string | null; claimedAt: string | null }>,
): Discovery | null {
  const details = DiscoveryEventDetails.safeParse(event.reward);
  if (!details.success) return null;
  const { areaKey, blueprints, deko } = details.data;
  const endless = parseEndlessAreaKey(areaKey);
  return {
    kind: 'entdeckung',
    eventId: EntityId.parse(event.id),
    stateId: EntityId.parse(state.id),
    occurredAt: Instant.parse(event.occurredAt),
    area: { key: areaKey, name: endless === undefined ? nameOf('gebiet', areaKey) : nameOf('landschaftsvorlage', endless.template) },
    blueprints: blueprints.map((key) => ({ key, name: nameOf('bauplan', key) })),
    art: shownReward(deko[0] !== undefined ? { type: 'deko', key: deko[0] } : { type: 'bauplan', key: blueprints[0] ?? areaKey }).art,
    deko: deko.map((key) => shownReward({ type: 'deko', key })),
    seen: state.seenAt !== null,
    claimable: deko.length > 0 && state.claimedAt === null,
  };
}

/**
 * Ob ein Wunsch erfüllbar ist: Der Server hat ihn erfüllbar gesetzt, oder ein eigener Bau nach dem Erzeugen
 * erfüllt ihn lokal, etwa offline (Spezifikation 4, Abschnitt 9).
 */
function claimableOf(
  event: Readonly<{ status: string; occurredAt: string }>,
  details: VisitorEventDetails,
  personId: EntityId,
  built: readonly WishObject[],
): boolean {
  if (event.status === 'erfuellbar') return true;
  return event.status === 'offen' && isWishFulfilled({ wish: details.wish, responsiblePersonId: personId, occurredAt: event.occurredAt }, built);
}

/**
 * Ob Momos Wunsch erfüllbar ist: Der Server hat ihn erfüllbar gesetzt, oder eine eigene ausstehende Operation
 * stellt ein Objekt neu in die eigene Ecke, etwa offline (#206).
 */
function momoWishClaimable(status: string, cornerMovePending: boolean): boolean {
  return status === 'erfuellbar' || (status === 'offen' && cornerMovePending);
}

/** Eigene, mit Energie gebaute Objekte der Insel, wie die Bedingung eines Wunschs sie sieht. */
function ownBuilt(tx: ReadContext, islandId: EntityId, personId: EntityId) {
  return sqliteOf(tx)
    .select({ ownerPersonId: islandObject.ownerPersonId, catalogKey: islandObject.catalogKey, origin: islandObject.origin, createdAt: islandObject.createdAt })
    .from(islandObject)
    .where(and(eq(islandObject.islandId, islandId), eq(islandObject.ownerPersonId, personId), eq(islandObject.origin, 'gebaut')))
    .all()
    .map((object) => ({ ...object, origin: IslandObjectOrigin.parse(object.origin) }));
}

/** Ereignisstand der eigenen Person samt Ereignis; `null`, wenn es ihn lokal nicht gibt. */
function ownState(tx: TransactionContext, stateId: EntityId) {
  const own = readOwnPerson(tx);
  if (own === undefined) return null;
  const row = sqliteOf(tx)
    .select({ event: islandEvent, state: islandEventState })
    .from(islandEventState)
    .innerJoin(islandEvent, eq(islandEvent.id, islandEventState.islandEventId))
    .where(and(eq(islandEventState.id, stateId), eq(islandEventState.personId, own.id)))
    .get();
  return row === undefined ? null : { ...row, personId: EntityId.parse(own.id) };
}

/**
 * Merkt die Ereignisse als gesehen vor, in der Transaktion des Aufrufers: je noch nicht gesehenem
 * eigenen Ereignisstand eine Operation. Liefert, wie viele neu gesehen sind.
 */
export function markEventsSeen(tx: TransactionContext, { writer, clock }: Pick<IslandCommandDependencies, 'writer' | 'clock'>, stateIds: readonly EntityId[]): number {
  const { instant } = clock.read();
  let marked = 0;
  for (const islandEventStateId of stateIds) {
    const found = ownState(tx, islandEventStateId);
    if (found === null || found.state.seenAt !== null) continue;
    sqliteOf(tx).update(islandEventState).set({ seenAt: instant, updatedAt: instant }).where(eq(islandEventState.id, islandEventStateId)).run();
    writer.command(tx, {
      type: 'markEventsSeen',
      businessKey: markEventsSeenKey(islandEventStateId),
      payload: MarkEventsSeen.parse({ islandEventStateId }),
      knownServerVersion: null,
      affectedRefs: [{ entityType: 'island_event_state', entityId: islandEventStateId }],
      referencePaths: [],
    });
    marked += 1;
  }
  return marked;
}

export type ClaimOutcome =
  | Readonly<{ type: 'abgeholt'; rewards: readonly ShownReward[] }>
  | Readonly<{ type: 'verboten'; reason: 'kein_eigenes_ereignis' | 'schon_abgeholt' | 'nicht_erfuellt' }>;

/**
 * Holt die Belohnung eines erfüllten Wunschs vorläufig ab, in der Transaktion des Aufrufers: Ereignisstand
 * abgeholt, dazu ein Besucher-Bauplan für die Insel oder Deko ins eigene Lager. Die ID der Belohnung leitet
 * sich aus dem Ereignisstand ab, wie auf dem Server.
 */
export function claimEventReward(tx: TransactionContext, { writer, clock }: Pick<IslandCommandDependencies, 'writer' | 'clock'>, islandEventStateId: EntityId): ClaimOutcome {
  const found = ownState(tx, islandEventStateId);
  if (found === null) return { type: 'verboten', reason: 'kein_eigenes_ereignis' };
  const { event, state, personId } = found;
  if (state.claimedAt !== null) return { type: 'verboten', reason: 'schon_abgeholt' };
  if (event.type === 'entdeckung') return claimDiscovery(tx, { writer, clock }, { event, seenAt: state.seenAt, personId, islandEventStateId });
  if (event.type === 'momos_wunsch') return claimMomoWish(tx, { writer, clock }, { event, seenAt: state.seenAt, personId, islandEventStateId });
  const { templateKey } = event;
  if (event.type !== 'besuch' || event.responsiblePersonId !== personId || templateKey === null) return { type: 'verboten', reason: 'kein_eigenes_ereignis' };
  const role = playingRole(tx, { islandId: event.islandId, couplingId: event.couplingId, personId });
  const details = VisitorEventDetails.safeParse(event.reward);
  if (role === null || !details.success) return { type: 'verboten', reason: 'kein_eigenes_ereignis' };
  const islandId = EntityId.parse(event.islandId);
  if (!claimableOf(event, details.data, personId, ownBuilt(tx, islandId, personId))) return { type: 'verboten', reason: 'nicht_erfuellt' };

  const db = sqliteOf(tx);
  const unlocked = db.select({ key: blueprintUnlock.catalogKey }).from(blueprintUnlock).where(eq(blueprintUnlock.islandId, islandId)).all();
  const reward = resolveClaimedReward(gameCatalog, {
    eventId: event.id,
    templateKey,
    planned: details.data.reward,
    role,
    unlockedBlueprints: new Set(unlocked.map((row) => row.key)),
  });
  const { instant } = clock.read();
  const rewardId = eventRewardId(islandEventStateId);
  if (reward.type === 'bauplan') {
    db.insert(blueprintUnlock).values({ id: rewardId, islandId, couplingId: event.couplingId, catalogKey: reward.key, reason: 'besucher', unlockedAt: instant, createdAt: instant, serverVersion: null }).run();
  } else {
    db.insert(islandObject).values({
      id: rewardId, islandId, couplingId: event.couplingId, ownerPersonId: personId, catalogKey: reward.key, origin: 'besucher', level: 1, fieldId: null,
      createdAt: instant, updatedAt: instant, deletedAt: null, serverVersion: null,
    }).run();
  }
  db.update(islandEventState).set({ claimedAt: instant, seenAt: state.seenAt ?? instant, updatedAt: instant }).where(eq(islandEventState.id, islandEventStateId)).run();
  writer.command(tx, {
    type: 'claimEventReward',
    businessKey: claimEventRewardKey(islandEventStateId),
    payload: ClaimEventReward.parse({ islandEventStateId }),
    knownServerVersion: null,
    affectedRefs: [
      { entityType: 'island_event_state', entityId: islandEventStateId },
      { entityType: reward.type === 'bauplan' ? 'blueprint_unlock' : 'island_object', entityId: rewardId },
    ],
    referencePaths: [],
  });
  return { type: 'abgeholt', rewards: [shownReward(reward)] };
}

/**
 * Holt die Entdeckungs-Deko vorläufig ab: jedes Stück ins eigene Lager, mit der ID aus Ereignisstand und Index
 * wie auf dem Server (#204). Eine Entdeckung ohne Deko hat nichts zum Abholen.
 */
function claimDiscovery(
  tx: TransactionContext,
  { writer, clock }: Pick<IslandCommandDependencies, 'writer' | 'clock'>,
  { event, seenAt, personId, islandEventStateId }: Readonly<{
    event: Readonly<{ islandId: string; couplingId: string; reward: unknown }>;
    seenAt: string | null;
    personId: EntityId;
    islandEventStateId: EntityId;
  }>,
): ClaimOutcome {
  const details = DiscoveryEventDetails.safeParse(event.reward);
  if (!details.success || details.data.deko.length === 0) return { type: 'verboten', reason: 'nicht_erfuellt' };
  const db = sqliteOf(tx);
  const { instant } = clock.read();
  const rewardIds = details.data.deko.map((_, index) => eventRewardId(islandEventStateId, index));
  details.data.deko.forEach((key, index) => {
    db.insert(islandObject).values({
      id: rewardIds[index]!, islandId: event.islandId, couplingId: event.couplingId, ownerPersonId: personId, catalogKey: key, origin: 'entdeckung', level: 1,
      fieldId: null, createdAt: instant, updatedAt: instant, deletedAt: null, serverVersion: null,
    }).run();
  });
  db.update(islandEventState).set({ claimedAt: instant, seenAt: seenAt ?? instant, updatedAt: instant }).where(eq(islandEventState.id, islandEventStateId)).run();
  writer.command(tx, {
    type: 'claimEventReward',
    businessKey: claimEventRewardKey(islandEventStateId),
    payload: ClaimEventReward.parse({ islandEventStateId }),
    knownServerVersion: null,
    affectedRefs: [
      { entityType: 'island_event_state', entityId: islandEventStateId },
      ...rewardIds.map((entityId) => ({ entityType: 'island_object' as const, entityId })),
    ],
    referencePaths: [],
  });
  return { type: 'abgeholt', rewards: details.data.deko.map((key) => shownReward({ type: 'deko', key })) };
}

/**
 * Holt das Accessoire von Momos Wunsch vorläufig in den gemeinsamen Schrank, mit der ID aus dem Ereignisstand wie
 * auf dem Server (#206). Den Wunsch erfüllt ein Objekt, das die Person neu in ihre Ecke stellt.
 */
function claimMomoWish(
  tx: TransactionContext,
  { writer, clock }: Pick<IslandCommandDependencies, 'writer' | 'clock'>,
  { event, seenAt, personId, islandEventStateId }: Readonly<{
    event: Readonly<{ id: string; islandId: string; couplingId: string; status: string; responsiblePersonId: string | null; reward: unknown }>;
    seenAt: string | null;
    personId: EntityId;
    islandEventStateId: EntityId;
  }>,
): ClaimOutcome {
  const details = MomoWishDetails.safeParse(event.reward);
  if (!details.success || event.responsiblePersonId !== personId) return { type: 'verboten', reason: 'kein_eigenes_ereignis' };
  const islandId = EntityId.parse(event.islandId);
  if (!momoWishClaimable(event.status, hasPendingCornerMove(tx, islandId))) return { type: 'verboten', reason: 'nicht_erfuellt' };
  const db = sqliteOf(tx);
  const owned = new Set(db.select({ key: momoAccessory.catalogKey }).from(momoAccessory).where(eq(momoAccessory.islandId, islandId)).all().map((row) => row.key));
  const key = resolveMomoWishReward(gameCatalog, { eventId: event.id, planned: details.data.reward.key, ownedAccessories: owned });
  if (key === null) return { type: 'verboten', reason: 'nicht_erfuellt' };

  const { instant } = clock.read();
  const rewardId = eventRewardId(islandEventStateId);
  db.insert(momoAccessory)
    .values({ id: rewardId, islandId, couplingId: event.couplingId, catalogKey: key, sourceEventId: event.id, receivedAt: instant, createdAt: instant, serverVersion: null })
    .run();
  db.update(islandEventState).set({ claimedAt: instant, seenAt: seenAt ?? instant, updatedAt: instant }).where(eq(islandEventState.id, islandEventStateId)).run();
  writer.command(tx, {
    type: 'claimEventReward',
    businessKey: claimEventRewardKey(islandEventStateId),
    payload: ClaimEventReward.parse({ islandEventStateId }),
    knownServerVersion: null,
    affectedRefs: [
      { entityType: 'island_event_state', entityId: islandEventStateId },
      { entityType: 'momo_accessory', entityId: rewardId },
    ],
    referencePaths: [],
  });
  return { type: 'abgeholt', rewards: [shownAccessory(key)] };
}

/** Entfernt die vorläufige Belohnung, soweit der Server sie nicht bestätigt hat; bei einer Entdeckung jedes Stück. */
function removeUnconfirmedReward(tx: TransactionContext, islandEventStateId: EntityId) {
  const db = sqliteOf(tx);
  const event = db
    .select({ reward: islandEvent.reward })
    .from(islandEventState)
    .innerJoin(islandEvent, eq(islandEvent.id, islandEventState.islandEventId))
    .where(eq(islandEventState.id, islandEventStateId))
    .get();
  const discovery = DiscoveryEventDetails.safeParse(event?.reward);
  const count = discovery.success ? Math.max(discovery.data.deko.length, 1) : 1;
  const rewardIds = Array.from({ length: count }, (_, index) => eventRewardId(islandEventStateId, index));
  db.delete(blueprintUnlock).where(and(inArray(blueprintUnlock.id, rewardIds), isNull(blueprintUnlock.serverVersion))).run();
  db.delete(islandObject).where(and(inArray(islandObject.id, rewardIds), isNull(islandObject.serverVersion))).run();
  // Ein vorläufiges Accessoire (#206) trägt Momo womöglich schon; die Ausstattung gibt es vorher frei.
  undressUnconfirmed(tx, rewardIds);
}

const markEventsSeenCommand: LocalCommand<MarkEventsSeen> = {
  type: 'markEventsSeen',
  payload: MarkEventsSeen,
  referencePaths: [],
  apply: onlyTheGameService('markEventsSeen'),
  // Den kanonischen Ereignisstand übernimmt die Engine aus der Ablehnung.
  reconcileRejected: () => undefined,
};

const claimEventRewardCommand: LocalCommand<ClaimEventReward> = {
  type: 'claimEventReward',
  payload: ClaimEventReward,
  referencePaths: [],
  apply: onlyTheGameService('claimEventReward'),
  // Den kanonischen Ereignisstand übernimmt die Engine aus der Ablehnung; die vorläufige Belohnung geht.
  reconcileRejected(tx, operation) {
    removeUnconfirmedReward(tx, ClaimEventReward.parse(operation.payload).islandEventStateId);
  },
  // Hat der Server eine andere Art von Belohnung gewährt, bleibt die vorläufige unbestätigt zurück.
  reconcileApplied(tx, operation) {
    removeUnconfirmedReward(tx, ClaimEventReward.parse(operation.payload).islandEventStateId);
  },
};

export const islandEventCommands: readonly LocalCommand[] = [markEventsSeenCommand, claimEventRewardCommand];

import { and, eq, isNull } from 'drizzle-orm';

import { EntityId } from '@abnehm/contracts/base';
import { BuildObject, DressMomo, dressMomoKey, type MomoSlot, PlaceObject } from '@abnehm/contracts/island';
import { momoOutfitId } from '@abnehm/contracts/island-records';
import { indexCatalog, type ArtKey } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';
import { fulfillsMomoWish, zoneOf, type ObjectZone } from '@abnehm/game-rules/events';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import { couplingMember, island, islandField, momoAccessory, momoOutfit } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { LocalCommand } from '../sync';
import { pendingCommandPayloads } from '../sync/outbox';
import { onlyTheGameService, playingRole, type IslandCommandDependencies } from './island-access';

// Momos Schrank in der App (Spezifikation 4, Abschnitte 2.3 und 6; #206): alle Accessoires der Insel und je
// Stelle das getragene. Accessoires gehören dem Paar und kommen nur aus Momos Wunsch (`island-events.ts`).
// An- und Ablegen ist `dressMomo`: Die Ausstattung steht lokal sofort mit ihrer Outbox-Operation in einer
// Transaktion, auch offline. Auf dem Server gilt Last-Write-Wins in Eingangsreihenfolge; sein kanonischer
// Stand kommt mit der Antwort bzw. dem nächsten Pull. Die Zeile je Insel und Stelle trägt auf Gerät und
// Server dieselbe ID (`momoOutfitId`).

const catalog = indexCatalog(gameCatalog);

/** Ein Stück im Schrank mit sichtbarem Namen, Stelle und Grafik. */
export type WardrobeItem = Readonly<{ key: string; name: string; slot: MomoSlot; art: ArtKey; worn: boolean }>;

/** Der gemeinsame Schrank: die Stücke in Katalogreihenfolge und je Stelle das getragene. */
export type Wardrobe = Readonly<{ items: readonly WardrobeItem[]; worn: Readonly<Record<MomoSlot, string | null>> }>;

/** Der Schrank einer Insel aus den lokalen Daten. */
export function readWardrobe(tx: ReadContext, islandId: EntityId): Wardrobe {
  const db = sqliteOf(tx);
  const owned = new Set(db.select({ key: momoAccessory.catalogKey }).from(momoAccessory).where(eq(momoAccessory.islandId, islandId)).all().map((row) => row.key));
  const outfit = db.select({ slot: momoOutfit.slot, key: momoOutfit.accessoryKey }).from(momoOutfit).where(eq(momoOutfit.islandId, islandId)).all();
  const wornAt = (slot: MomoSlot) => {
    const key = outfit.find((row) => row.slot === slot)?.key ?? null;
    return key !== null && owned.has(key) ? key : null;
  };
  const worn = { kopf: wornAt('kopf'), hals: wornAt('hals') };
  // Unbekannte Schlüssel, etwa aus einem neueren Katalog, zeigt der Schrank erst mit dem App-Update.
  const items = gameCatalog.accessories
    .filter((accessory) => owned.has(accessory.key))
    .map((accessory) => ({ key: accessory.key, name: accessory.name, slot: accessory.slot, art: accessory.art, worn: worn[accessory.slot] === accessory.key }));
  return { items, worn };
}

/** Die geschlüpfte, aktive Insel der eigenen Person in aktiver Kopplung; sonst `null`. */
function ownActiveIsland(tx: TransactionContext) {
  const own = readOwnPerson(tx);
  if (own === undefined) return null;
  const db = sqliteOf(tx);
  const membership = db
    .select({ couplingId: couplingMember.couplingId })
    .from(couplingMember)
    .where(and(eq(couplingMember.personId, own.id), eq(couplingMember.couplingStatus, 'aktiv')))
    .get();
  const found = membership && db.select({ id: island.id, couplingId: island.couplingId }).from(island).where(eq(island.couplingId, membership.couplingId)).get();
  if (found === undefined || playingRole(tx, { islandId: found.id, couplingId: found.couplingId, personId: own.id }) === null) return null;
  return { islandId: EntityId.parse(found.id), couplingId: EntityId.parse(found.couplingId) };
}

export type DressOutcome =
  | Readonly<{ type: 'angezogen' }>
  /** Nur auf dem Gerät: keine geschlüpfte Insel, das Stück fehlt im Schrank oder passt nicht an die Stelle. */
  | Readonly<{ type: 'verboten'; reason: 'keine_insel' | 'nicht_im_schrank' | 'falsche_stelle' }>;

/**
 * Legt Momo an einer Stelle ein Accessoire aus dem Schrank an oder mit `null` ab, in der Transaktion des
 * Aufrufers. Ein Stück an einer anderen Stelle bleibt, wo es ist; je Stelle trägt Momo höchstens eines.
 */
export function dressMomo(
  tx: TransactionContext,
  { writer, newId, clock }: IslandCommandDependencies,
  request: Readonly<{ slot: MomoSlot; accessoryKey: string | null }>,
): DressOutcome {
  const current = ownActiveIsland(tx);
  if (current === null) return { type: 'verboten', reason: 'keine_insel' };
  const db = sqliteOf(tx);
  if (request.accessoryKey !== null) {
    const accessory = catalog.find('accessoire', request.accessoryKey);
    if (accessory.type !== 'found') return { type: 'verboten', reason: 'nicht_im_schrank' };
    if (accessory.entry.slot !== request.slot) return { type: 'verboten', reason: 'falsche_stelle' };
    const owned = db
      .select({ id: momoAccessory.id })
      .from(momoAccessory)
      .where(and(eq(momoAccessory.islandId, current.islandId), eq(momoAccessory.catalogKey, request.accessoryKey)))
      .get();
    if (owned === undefined) return { type: 'verboten', reason: 'nicht_im_schrank' };
  }

  const { instant } = clock.read();
  const payload = DressMomo.parse({ commandId: newId(), islandId: current.islandId, slot: request.slot, accessoryKey: request.accessoryKey });
  const outfitId = momoOutfitId(current.islandId, request.slot);
  db.insert(momoOutfit)
    .values({ id: outfitId, islandId: current.islandId, couplingId: current.couplingId, slot: request.slot, accessoryKey: request.accessoryKey, createdAt: instant, updatedAt: instant, serverVersion: null })
    .onConflictDoUpdate({ target: momoOutfit.id, set: { accessoryKey: request.accessoryKey, updatedAt: instant } })
    .run();
  writer.command(tx, {
    type: 'dressMomo',
    businessKey: dressMomoKey(payload.commandId),
    payload,
    knownServerVersion: null,
    affectedRefs: [{ entityType: 'momo_outfit', entityId: outfitId }],
    referencePaths: [],
  });
  return { type: 'angezogen' };
}

/**
 * Ob eine eigene, noch nicht bestätigte Operation ein Objekt neu in die eigene Ecke stellt: ein Bau dorthin oder
 * ein Umstellen aus Lager bzw. Rollenbereich. Der Server wertet sie bei ihrem Eingang gegen Momos offene Wünsche
 * aus (`fulfillMomoWishes`); bis dahin gilt der Wunsch auf dem Gerät damit schon als erfüllbar. Lehnt der Server
 * die Operation ab, verschwindet sie aus der Outbox und mit ihr dieser Nachweis.
 */
export function hasPendingCornerMove(tx: ReadContext, islandId: EntityId): boolean {
  const db = sqliteOf(tx);
  const fieldKeys = new Map(db.select({ id: islandField.id, key: islandField.fieldKey }).from(islandField).where(eq(islandField.islandId, islandId)).all().map((row) => [row.id, row.key]));
  const zone = (fieldId: string | null): ObjectZone | null => {
    if (fieldId === null) return 'lager';
    const key = fieldKeys.get(fieldId);
    return key === undefined ? null : zoneOf(catalog, key);
  };
  const moves: (readonly [ObjectZone | null, ObjectZone | null])[] = [
    ...pendingCommandPayloads(tx, 'buildObject').map((payload) => ['neu', zone(BuildObject.parse(payload).fieldId)] as const),
    ...pendingCommandPayloads(tx, 'placeObject').map((payload) => {
      const { fromFieldId, target } = PlaceObject.parse(payload);
      return [zone(fromFieldId), zone(target.type === 'feld' ? target.fieldId : null)] as const;
    }),
  ];
  return moves.some(([from, to]) => from !== null && to !== null && fulfillsMomoWish(from, to));
}

/**
 * Entfernt die Ausstattung, die auf ein unbestätigtes Accessoire verweist, bevor es verschwindet; etwa wenn der
 * Server das vorläufige Abholen ablehnt.
 */
export function undressUnconfirmed(tx: TransactionContext, accessoryIds: readonly string[]) {
  const db = sqliteOf(tx);
  for (const id of accessoryIds) {
    const accessory = db.select().from(momoAccessory).where(and(eq(momoAccessory.id, id), isNull(momoAccessory.serverVersion))).get();
    if (accessory === undefined) continue;
    db.update(momoOutfit)
      .set({ accessoryKey: null })
      .where(and(eq(momoOutfit.islandId, accessory.islandId), eq(momoOutfit.accessoryKey, accessory.catalogKey)))
      .run();
    db.delete(momoAccessory).where(eq(momoAccessory.id, id)).run();
  }
}

/**
 * Der Fachbefehl für die lokale Befehls-Registry. Erzeugen darf ihn nur der Spieldienst (`dressMomo` oben).
 * Nennt die Ablehnung die Ausstattung kanonisch, übernimmt die Engine diesen Stand; hat der Server die Stelle
 * noch nie gesehen, verschwindet die vorgemerkte Zeile.
 */
export const dressMomoCommand: LocalCommand<DressMomo> = {
  type: 'dressMomo',
  payload: DressMomo,
  referencePaths: [],
  apply: onlyTheGameService('dressMomo'),
  reconcileRejected(tx, operation) {
    const { islandId, slot } = DressMomo.parse(operation.payload);
    sqliteOf(tx)
      .delete(momoOutfit)
      .where(and(eq(momoOutfit.id, momoOutfitId(islandId, slot)), isNull(momoOutfit.serverVersion)))
      .run();
  },
};

/** Die Fachbefehle des Schranks für die lokale Befehls-Registry. */
export const momoWardrobeCommands: readonly LocalCommand[] = [dressMomoCommand];

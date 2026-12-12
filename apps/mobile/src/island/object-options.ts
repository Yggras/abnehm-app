import type { EntityId } from '@abnehm/contracts/base';
import type { IslandRole } from '@abnehm/contracts/island';
import type { IslandObjectOrigin } from '@abnehm/contracts/island-records';
import { decideGift, decidePlacement, decideUpgrade, nextStage } from '@abnehm/game-rules/building';
import type { ArtKey, CatalogIndex } from '@abnehm/game-rules/catalog';
import type { IslandFieldOwner } from '@abnehm/game-rules/hatching';

import type { DecoGift } from './deco-gift';
import type { ObjectFacts, PlacedObject, StoredObject } from './hatched-island';

// Optionen für Objekt-Sheet, Lager und Umstellen (Spezifikation 4, Abschnitte 3 und 7; #194): was ein
// angetipptes Objekt anbietet, was das Lager zeigt und welche Felder beim Umstellen und Platzieren
// leuchten. Ob aufgewertet oder platziert werden darf und was fehlt, entscheiden dieselben Spielregeln wie
// die lokalen Befehle (`decideUpgrade`, `decidePlacement`, geprüft wie auf dem Gerät). Ob ein Feld frei
// ist, prüfen diese Optionen wie die Befehle selbst. Dazu Deko schenken (#198): Deko im Lager lässt sich
// verschenken (`decideGift`), ein vorgemerktes Stück zurückziehen statt platzieren, und Geschenke des Partners
// stehen zum Annehmen oder Ablehnen oben im Lager.

/** Was die Optionen aus der geschlüpften Insel brauchen (`HatchedIsland`). */
export type ObjectSituation = Readonly<{
  viewerPersonId: string;
  ownRole: IslandRole;
  partnerDisplayName: string;
  /** Angezeigte eigene Energie, mindestens 0. */
  energy: number;
  fields: readonly IslandFieldOwner[];
  objects: readonly PlacedObject[];
  storage: readonly StoredObject[];
  /** Offene Deko-Geschenke in beide Richtungen (#198). */
  gifts: readonly DecoGift[];
}>;

/** Was Aufwerten anbietet: möglich mit Preis, zu teuer mit „Noch ‹n› Energie“, oder gar nicht. */
export type UpgradeOption =
  | Readonly<{ type: 'moeglich'; toLevel: 2 | 3; price: number }>
  | Readonly<{ type: 'zu_teuer'; toLevel: 2 | 3; price: number; missing: number }>
  | Readonly<{ type: 'hoechste_stufe' }>
  | Readonly<{ type: 'keine_stufen' }>;

/** Inhalt des Objekt-Sheets: ein eigenes Objekt mit seinen Aktionen, eines des Partners nur mit Infos. */
export type ObjectSheetContent =
  | Readonly<{ type: 'eigen'; id: EntityId; name: string; art: ArtKey; level: number; origin: IslandObjectOrigin; upgrade: UpgradeOption; canMove: boolean }>
  | Readonly<{ type: 'partner'; id: EntityId; name: string; art: ArtKey; level: number; origin: IslandObjectOrigin; partnerName: string }>;

/** Art eines Stücks im Lager; Gebautes mit Stufe, ein Geschenk mit dem Namen des Partners. */
export type StorageKind =
  | Readonly<{ type: 'gebaut'; level: number }>
  | Readonly<{ type: 'geschenk'; from: string }>
  | Readonly<{ type: 'challenge' }>
  | Readonly<{ type: 'deko' }>;

/** Was ein Stück im Lager zum Verschenken bietet (#198): Verschenken, Zurückziehen eines vorgemerkten, oder nichts. */
export type GiftOption = Readonly<{ type: 'verschenkbar' }> | Readonly<{ type: 'vorgemerkt'; actionId: EntityId }> | Readonly<{ type: 'keins' }>;

/** `canPlace` gilt nur für ein nicht vorgemerktes Stück mit passendem freiem Feld. */
export type StorageItem = Readonly<{ id: EntityId; name: string; art: ArtKey; kind: StorageKind; canPlace: boolean; gift: GiftOption }>;

/** Ein offenes Geschenk des Partners; `accepted`: die eigene Annahme ist vorgemerkt. */
export type IncomingGift = Readonly<{ actionId: EntityId; name: string; art: ArtKey; from: string; accepted: boolean }>;

export type ObjectOptions = Readonly<{
  /** Das Objekt-Sheet für das Objekt auf dem Feld; `null` auf einem leeren Feld. */
  sheetAt(fieldKey: string): ObjectSheetContent | null;
  /** Freie eigene Felder, auf die das eigene Objekt darf; sie leuchten beim Umstellen und Platzieren. */
  placeFields(objectId: string): ReadonlySet<string>;
  /** Das eigene Lager in der Reihenfolge des Lesemodells. */
  storage: readonly StorageItem[];
  /** Geschenke des Partners, die auf Antwort warten oder deren Annahme vorgemerkt ist, älteste zuerst (#198). */
  incoming: readonly IncomingGift[];
}>;

export function objectOptions(catalog: CatalogIndex, situation: ObjectSituation): ObjectOptions {
  const { viewerPersonId, ownRole, partnerDisplayName, energy, fields, objects, storage, gifts } = situation;
  const occupied = new Set(objects.map((object) => object.fieldKey));
  const freeOwn = fields.filter((field) => field.ownerPersonId === viewerPersonId && !occupied.has(field.key));
  const person = { personId: viewerPersonId, role: ownRole };
  const own = new Map<string, ObjectFacts>([
    ...objects.filter((object) => object.ownerPersonId === viewerPersonId).map((object) => [object.id, object] as const),
    ...storage.map((object) => [object.id, object] as const),
  ]);

  const nameOf = (catalogKey: string) => {
    const blueprint = catalog.find('bauplan', catalogKey);
    if (blueprint.type === 'found') return blueprint.entry.name;
    const deko = catalog.find('deko', catalogKey);
    return deko.type === 'found' ? deko.entry.name : catalogKey;
  };
  // Vorgemerkt ist, wofür das Lesemodell ein eigenes offenes Geschenk nennt (`StoredObject.giftActionId`).
  const reserved = new Set<string>(storage.flatMap((object) => (object.giftActionId === null ? [] : [object.id])));
  const placeFields = (objectId: string): ReadonlySet<string> => {
    const object = own.get(objectId);
    if (object === undefined || reserved.has(objectId)) return new Set();
    return new Set(freeOwn.filter((field) => decidePlacement(catalog, { object, field, person }).type === 'erlaubt').map((field) => field.key));
  };
  const upgradeOf = (object: ObjectFacts): UpgradeOption => {
    if (object.origin !== 'gebaut') return { type: 'keine_stufen' };
    const toLevel = nextStage(object.level);
    if (toLevel === null) return { type: 'hoechste_stufe' };
    const decision = decideUpgrade(catalog, { object, toLevel, balance: energy, checkedBy: 'geraet' });
    if (decision.type === 'erlaubt') return { type: 'moeglich', toLevel, price: decision.price };
    if (decision.reason !== 'zu_wenig_energie') return { type: 'keine_stufen' };
    return { type: 'zu_teuer', toLevel, price: decision.price, missing: decision.missing };
  };
  const kindOf = (object: StoredObject): StorageKind => {
    if (object.giftFrom !== null) return { type: 'geschenk', from: object.giftFrom };
    if (object.origin === 'gebaut') return { type: 'gebaut', level: object.level };
    return object.origin === 'challenge' ? { type: 'challenge' } : { type: 'deko' };
  };
  const giftOf = (object: StoredObject): GiftOption => {
    if (object.giftActionId !== null) return { type: 'vorgemerkt', actionId: object.giftActionId };
    return decideGift(catalog, { object, inStorage: true }).type === 'erlaubt' ? { type: 'verschenkbar' } : { type: 'keins' };
  };

  return {
    sheetAt(fieldKey) {
      const object = objects.find((candidate) => candidate.fieldKey === fieldKey);
      if (object === undefined) return null;
      const base = { id: object.id, name: nameOf(object.catalogKey), art: object.art, level: object.level };
      if (object.ownerPersonId !== viewerPersonId) return { type: 'partner', ...base, origin: object.origin, partnerName: partnerDisplayName };
      return { type: 'eigen', ...base, origin: object.origin, upgrade: upgradeOf(object), canMove: placeFields(object.id).size > 0 };
    },
    placeFields,
    storage: storage.map((object) => ({
      id: object.id,
      name: nameOf(object.catalogKey),
      art: object.art,
      kind: kindOf(object),
      canPlace: placeFields(object.id).size > 0,
      gift: giftOf(object),
    })),
    incoming: gifts
      .filter((gift) => gift.by === 'partner' && gift.createdAt !== null)
      .map((gift) => ({ actionId: gift.actionId, name: nameOf(gift.decoKey), art: gift.art, from: partnerDisplayName, accepted: gift.accepted })),
  };
}

import { Instant } from '@abnehm/contracts/base';
import { MealFavoriteRecord, SaveMealFavorite } from '@abnehm/contracts/nutrition';
import type { EntityData } from '@abnehm/contracts/sync';

import type { LocalCommand, SyncEntityAdapter } from '../sync';
import { applyMealFavoriteRecord, removeUnconfirmedMealFavorite, tombstoneMealFavorite } from './meal-favorite-repository';

// Der Mahlzeitenfavorit im App-Sync (Spezifikation 2, Abschnitt 11; #159): Name und Bestandteile übernimmt der
// Adapter gemeinsam, weil der Favorit zusammengesetzt ist; `sqliteEntity` kennt nur eine Zeile. Geschrieben
// wird er nur über den Fachbefehl `saveMealFavorite`, gelöscht generisch (Tombstone). Er betrifft keinen Tag.

export const mealFavoriteEntity: SyncEntityAdapter<EntityData, MealFavoriteRecord> = {
  entityType: 'meal_favorite',
  ownerField: 'personId',
  upsert: null,
  deletable: true,
  record: MealFavoriteRecord,
  applyCanonical: (tx, { entityId, data, serverVersion }) => applyMealFavoriteRecord(tx, entityId, data, serverVersion),
  applyTombstone: (tx, { entityId, deletedAt, serverVersion }) => tombstoneMealFavorite(tx, entityId, deletedAt, serverVersion),
  // Abgelehnt werden kann hier nur ein Löschen; eine noch offene Löschung wirkt danach wie beim Erfassen.
  reconcileRejected(tx, { entityId, canonical, pending }) {
    if (canonical === null) removeUnconfirmedMealFavorite(tx, entityId);
    else if (canonical.type === 'record') applyMealFavoriteRecord(tx, entityId, canonical.data, canonical.serverVersion);
    else tombstoneMealFavorite(tx, entityId, canonical.deletedAt, canonical.serverVersion);
    const removal = pending.find((change) => change.type === 'delete_entity');
    if (removal !== undefined) tombstoneMealFavorite(tx, entityId, Instant.parse(removal.createdAt));
  },
};

/**
 * Der Fachbefehl `saveMealFavorite` für die lokale Befehls-Registry. Erzeugen darf ihn nur das Modul. Nennt
 * eine Ablehnung den kanonischen Zustand, übernimmt ihn die Engine; ohne ihn verschwindet ein Favorit, den
 * der Server nie bestätigt hat.
 */
export const saveMealFavoriteCommand: LocalCommand<SaveMealFavorite> = {
  type: 'saveMealFavorite',
  payload: SaveMealFavorite,
  referencePaths: [],
  apply() {
    throw new Error('saveMealFavorite erzeugt nur das Ernährungsmodul');
  },
  reconcileRejected(tx, operation, result) {
    if (result.canonical.type === 'absent') removeUnconfirmedMealFavorite(tx, SaveMealFavorite.parse(operation.payload).mealFavoriteId);
  },
};

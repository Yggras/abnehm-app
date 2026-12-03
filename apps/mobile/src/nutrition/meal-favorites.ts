import { EntityId, Instant, type LocalDate, type MealKey } from '@abnehm/contracts/base';
import {
  dailyIntakeKcal,
  entryAmount,
  entryTotals,
  foodValuesOf,
  SaveMealFavorite,
  saveMealFavoriteKey,
  sameSnapshot,
  type DisplayUnit,
  type EntryAmount,
  type EntryTotals,
  type FoodRef,
  type MealFavoriteItem,
  type NutritionEntryAddedValues,
  type NutritionSnapshot,
} from '@abnehm/contracts/nutrition';

import type { ReadContext, TransactionContext } from '../local-db';
import { readOwnPerson, requireOwnPerson } from '../local-db/person-header';
import { baseDisplayMilli } from './amount-input';
import { amountPrefill } from './amount-prefill';
import type { CurrentFoods } from './current-foods';
import { InvalidNutritionInputError, newEntryPayload, type EntryDependencies, type EntryUndo } from './entries';
import { nutritionEntryEntity } from './entry-entity';
import { readOwnLivingEntry, writeEntry } from './entry-repository';
import { mealFavoriteEntity } from './meal-favorite-entity';
import { livingMealFavorites, readMealFavorite, tombstoneMealFavorite, writeMealFavorite, type MealFavoriteContent } from './meal-favorite-repository';
import { livingOwnFood, ownFoodWithValues } from './own-food-repository';
import { saveOwnFood } from './own-foods';
import { resolveFood } from './quick-foods';
import { searchNames } from './search-text';

// Mahlzeitenfavoriten (Spezifikation 2, Abschnitt 7; #159): wiederkehrende Mahlzeiten mit einem Griff erfassen.
// „Als Mahlzeitenfavorit speichern“ speichert ausgewählte Einträge einer erfassten Mahlzeit als Favoriten, „Favorit
// aktualisieren“ ersetzt Bestandteile und Mengen aus einer erfassten Mahlzeit. Übernehmen erzeugt aus der
// geprüften Liste unabhängige Einträge; Mengen und Abwahl dort ändern den Favoriten nicht. Name und Bestandteile
// reisen immer gemeinsam als `saveMealFavorite`, Löschen ist ein Tombstone. Befehle laufen in der Transaktion
// des Aufrufers: Zeilen, Outbox-Operationen und Tagesmeldung entstehen gemeinsam.

/** Ein Bestandteil, wie ihn die Prüfliste zeigt: aufgelöst und mit der üblichen Menge vorbelegt. */
export type MealFavoriteComponent = Readonly<{
  /** Stelle im Favoriten; damit nennt `applyMealFavorite` die übernommenen Bestandteile. */
  position: number;
  /** Das Lebensmittel heute: ein überdeckendes eigenes Lebensmittel, sonst die gespeicherte Referenz. */
  ref: FoodRef;
  /** Aktuelle Werte; ohne verfügbare Referenz die letzte Fassung (Rückfall). */
  snapshot: NutritionSnapshot;
  available: boolean;
  /** Übliche Menge, passend zu `snapshot`. */
  displayUnit: DisplayUnit;
  displayAmountMilli: number;
  totals: EntryTotals;
}>;

/** Ein Mahlzeitenfavorit für den Hinzufügen-Bildschirm und die Prüfliste. */
export type MealFavoriteView = Readonly<{
  id: EntityId;
  name: string;
  components: readonly MealFavoriteComponent[];
  /** Ganze kcal aller Bestandteile in üblicher Menge. */
  kcal: number;
}>;

/** Ein Favorit, den „Favorit aktualisieren“ anbietet. */
export type MealFavoriteChoice = Readonly<{ id: EntityId; name: string }>;

/** Ziel von „Als Mahlzeitenfavorit speichern“: ein neuer Favorit mit Namen oder ein bestehender, dessen Bestandteile ersetzt werden. */
export type MealFavoriteTarget = Readonly<{ type: 'neu'; name: string }> | Readonly<{ type: 'aktualisieren'; mealFavoriteId: EntityId }>;

/** „Als Mahlzeitenfavorit speichern“: die ausgewählten Einträge einer Mahlzeit, in Protokollreihenfolge. */
export type MealFavoriteSave = Readonly<{ entryIds: readonly EntityId[]; target: MealFavoriteTarget }>;

/** Was beim Übernehmen entsteht: die ausgewählten Bestandteile mit der geprüften Menge, in ihrer Reihenfolge. */
export type MealFavoriteUse = Readonly<{
  mealFavoriteId: EntityId;
  /** Der im Protokoll gewählte Tag; künftige Tage sind nicht erreichbar. */
  localDate: LocalDate;
  meal: MealKey;
  components: readonly Readonly<{ position: number; displayUnit: DisplayUnit; displayAmountMilli: number }>[];
}>;

export type MealFavoriteApplied = Readonly<{ messageKey: 'ernaehrung.eintrag_hinzugefuegt'; values: NutritionEntryAddedValues; undo: EntryUndo }>;

type FavoriteDependencies = Pick<EntryDependencies, 'clock' | 'writer' | 'newId'>;

/**
 * Die übliche Menge zu einer neuen Fassung: dieselbe Anzeige, wenn sie passt; sonst dieselbe Basismenge in der
 * Basiseinheit, etwa wenn eine Portion wegfiel. Ändert sich die Basiseinheit, gilt die Vorbelegung ohne
 * eigene Menge (Portion, sonst 100 g bzw. 100 ml); die App schätzt keine Umrechnung.
 */
function usualAmount(snapshot: NutritionSnapshot, previous: Readonly<{ snapshot: NutritionSnapshot; amount: EntryAmount }>): EntryAmount {
  const kept = entryAmount(snapshot, previous.amount.displayUnit, previous.amount.displayAmountMilli);
  if (kept.type === 'menge') return kept.amount;
  if (snapshot.baseUnit === previous.snapshot.baseUnit) {
    const base = entryAmount(snapshot, snapshot.baseUnit, baseDisplayMilli(snapshot.baseUnit, previous.amount.baseAmount));
    if (base.type === 'menge') return base.amount;
  }
  const prefill = amountPrefill(snapshot, undefined);
  const fallback = entryAmount(snapshot, prefill.displayUnit, prefill.displayAmountMilli);
  if (fallback.type === 'problem') throw new Error(`Vorbelegung passt nicht: ${fallback.problem}`);
  return fallback.amount;
}

/** Ein Bestandteil mit Referenz, Fassung und üblicher Menge. */
function itemOf(ref: FoodRef, snapshot: NutritionSnapshot, previous: Readonly<{ snapshot: NutritionSnapshot; amount: EntryAmount }>): MealFavoriteItem {
  return { foodRef: ref, snapshot, amount: usualAmount(snapshot, previous) };
}

/** Ein nicht gelöschter Favorit der eigenen Person; sonst `InvalidNutritionInputError`. */
function requireOwnLiving(tx: ReadContext, id: EntityId) {
  const own = readOwnPerson(tx);
  const stored = readMealFavorite(tx, id);
  if (own === undefined || stored === undefined || stored.deletedAt !== null || stored.personId !== own.id) {
    throw new InvalidNutritionInputError(`Mahlzeitenfavorit ${id} ist unbekannt, gelöscht oder nicht der eigene`);
  }
  return stored;
}

/** Schreibt Name und alle Bestandteile samt genau einer Operation `saveMealFavorite`; prüft vor dem Schreiben. */
function persist(tx: TransactionContext, { clock, writer, newId }: FavoriteDependencies, id: EntityId, content: MealFavoriteContent): void {
  const parsed = SaveMealFavorite.safeParse({ saveId: newId(), mealFavoriteId: id, name: content.name.trim(), items: content.items });
  if (!parsed.success) throw new InvalidNutritionInputError(`Ungültiger Mahlzeitenfavorit: ${parsed.error.message}`);
  const payload = parsed.data;
  const personId = EntityId.parse(requireOwnPerson(tx).id);
  const knownServerVersion = readMealFavorite(tx, id)?.serverVersion ?? null;
  writeMealFavorite(tx, id, personId, payload, Instant.parse(clock.read().instant));
  writer.command(tx, {
    type: 'saveMealFavorite',
    businessKey: saveMealFavoriteKey(payload.saveId),
    payload,
    knownServerVersion,
    affectedRefs: [{ entityType: mealFavoriteEntity.entityType, entityId: id }],
    referencePaths: [],
  });
}

/**
 * „Als Mahlzeitenfavorit speichern“ bzw. „Favorit aktualisieren“ (Spezifikation 2, Abschnitt 7): Die Einträge
 * stammen aus derselben Mahlzeit desselben Tags. Jeder Bestandteil erhält eine Referenz: Eine KI-Schätzung
 * wird zuerst ein eigenes Lebensmittel aus ihrem Snapshot (hat ein früheres Speichern es schon angelegt, gilt
 * dieses); ein verfügbares eigenes Lebensmittel speichert seine aktuelle Fassung. Aktualisieren behält den
 * Namen. Liefert ID und Namen. Wirft `InvalidNutritionInputError`, ohne zu schreiben, für unbekannte, fremde
 * oder gelöschte Einträge, Einträge aus mehreren Mahlzeiten und einen ungültigen Namen.
 */
export function saveMealFavorite(tx: TransactionContext, dependencies: FavoriteDependencies, input: MealFavoriteSave): MealFavoriteChoice {
  const entries = input.entryIds.map((entryId) => {
    const entry = readOwnLivingEntry(tx, entryId);
    if (entry === undefined) throw new InvalidNutritionInputError(`Eintrag ${entryId} ist unbekannt, gelöscht oder nicht der eigene`);
    return entry.content;
  });
  const [first] = entries;
  if (first === undefined) throw new InvalidNutritionInputError('Ein Mahlzeitenfavorit braucht mindestens einen Eintrag');
  if (!entries.every((entry) => entry.meal === first.meal && entry.localDate === first.localDate)) {
    throw new InvalidNutritionInputError('Die Einträge stammen aus mehreren Mahlzeiten');
  }
  const target = input.target;
  const existing = target.type === 'aktualisieren' ? requireOwnLiving(tx, target.mealFavoriteId) : undefined;
  const name = existing?.content.name ?? (target.type === 'neu' ? target.name.trim() : '');
  // Vor dem ersten Schreibzugriff: Ein ungültiger Name hinterlässt kein eigenes Lebensmittel.
  if (!SaveMealFavorite.shape.name.safeParse(name).success) throw new InvalidNutritionInputError('Ungültiger Name des Mahlzeitenfavoriten');

  const items = entries.map((entry) => {
    if (entry.foodRef === null) {
      const values = foodValuesOf(entry.snapshot);
      const own = ownFoodWithValues(tx, values) ?? saveOwnFood(tx, dependencies, null, values);
      return itemOf(own.ref, own.snapshot, entry);
    }
    const own = entry.foodRef.type === 'eigen' ? livingOwnFood(tx, entry.foodRef.key) : undefined;
    return itemOf(entry.foodRef, own?.snapshot ?? entry.snapshot, entry);
  });
  const id = existing?.id ?? dependencies.newId();
  persist(tx, dependencies, id, { name, items });
  return { id, name };
}

/** Benennt einen Favoriten um; die Bestandteile bleiben. Wirft `InvalidNutritionInputError`, ohne zu schreiben. */
export function renameMealFavorite(tx: TransactionContext, dependencies: FavoriteDependencies, id: EntityId, name: string): void {
  const stored = requireOwnLiving(tx, id);
  if (stored.content.name === name.trim()) return;
  persist(tx, dependencies, id, { ...stored.content, name });
}

/**
 * Löscht einen Favoriten (Tombstone) und liefert seinen Inhalt für „Rückgängig“. Weil Tombstones für
 * Clientoperationen endgültig sind (Spezifikation 0, Abschnitt 10), legt `restoreMealFavorite` dafür einen neuen an.
 */
export function deleteMealFavorite(tx: TransactionContext, { clock, writer }: FavoriteDependencies, id: EntityId): MealFavoriteContent {
  const stored = requireOwnLiving(tx, id);
  tombstoneMealFavorite(tx, id, Instant.parse(clock.read().instant));
  writer.delete(tx, { entityType: mealFavoriteEntity.entityType, entityId: id, knownServerVersion: stored.serverVersion });
  return stored.content;
}

/** „Rückgängig“ nach dem Löschen: ein neuer Favorit mit neuer ID und identischem Inhalt. */
export function restoreMealFavorite(tx: TransactionContext, dependencies: FavoriteDependencies, content: MealFavoriteContent): void {
  persist(tx, dependencies, dependencies.newId(), content);
}

/** Ein Bestandteil aufgelöst: aktuelle Werte samt Überdeckung, sonst die letzte Fassung. */
function componentOf(tx: ReadContext, foods: CurrentFoods, item: MealFavoriteItem, position: number): MealFavoriteComponent {
  const { choice, available } = resolveFood(tx, foods, item.foodRef, item.snapshot);
  const amount = usualAmount(choice.snapshot, item);
  return {
    position,
    ref: choice.ref,
    snapshot: choice.snapshot,
    available,
    displayUnit: amount.displayUnit,
    displayAmountMilli: amount.displayAmountMilli,
    totals: entryTotals(choice.snapshot, amount),
  };
}

/** Die Favoriten der Person für den Hinzufügen-Bildschirm, aufgelöst und nach Namen geordnet. */
export function mealFavoritesOf(tx: ReadContext, foods: CurrentFoods, personId: EntityId): MealFavoriteView[] {
  return byName(livingMealFavorites(tx, personId)).map(({ id, content }) => {
    const components = content.items.map((item, position) => componentOf(tx, foods, item, position));
    return { id, name: content.name, components, kcal: dailyIntakeKcal(components.map((component) => component.totals.milliKcal)) };
  });
}

/** Die Favoriten der Person für „Favorit aktualisieren“, nach Namen geordnet; ohne Auflösung, also ohne Katalog. */
export function mealFavoriteChoices(tx: ReadContext, personId: EntityId): MealFavoriteChoice[] {
  return byName(livingMealFavorites(tx, personId)).map(({ id, content }) => ({ id, name: content.name }));
}

function byName<T extends Readonly<{ id: EntityId; content: MealFavoriteContent }>>(favorites: readonly T[]): T[] {
  const keyed = favorites.map((favorite) => ({ favorite, key: searchNames(favorite.content.name).searchName }));
  keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.favorite.id < b.favorite.id ? -1 : 1));
  return keyed.map(({ favorite }) => favorite);
}

/**
 * Übernehmen (Spezifikation 2, Abschnitt 7): unabhängige Einträge mit Erfassungsart `mahlzeitenfavorit` aus den
 * gewählten Bestandteilen, in einer Transaktion mit ihren Outbox-Operationen und einer Tagesmeldung. Jeder
 * Bestandteil löst seine Referenz auf wie in der Prüfliste. Ist eine Referenz verfügbar und hat sich ihre Fassung
 * geändert, folgt der Favorit (eine Operation `saveMealFavorite`); Mengen und Abwahl ändern ihn nie. Wirft
 * `InvalidNutritionInputError`, ohne zu schreiben, für einen unbekannten Favoriten, eine unbekannte oder doppelte
 * Stelle, eine leere Auswahl, eine ungültige Menge und einen künftigen Tag.
 */
export function applyMealFavorite(tx: TransactionContext, dependencies: EntryDependencies, foods: CurrentFoods, input: MealFavoriteUse): MealFavoriteApplied {
  const stored = requireOwnLiving(tx, input.mealFavoriteId);
  if (input.components.length === 0) throw new InvalidNutritionInputError('Kein Bestandteil ausgewählt');
  if (new Set(input.components.map((component) => component.position)).size !== input.components.length) {
    throw new InvalidNutritionInputError('Ein Bestandteil ist doppelt ausgewählt');
  }
  const reading = dependencies.clock.read();
  const entries = input.components.map(({ position, displayUnit, displayAmountMilli }) => {
    const item = stored.content.items[position];
    if (item === undefined) throw new InvalidNutritionInputError(`Unbekannter Bestandteil ${position}`);
    const { choice } = resolveFood(tx, foods, item.foodRef, item.snapshot);
    const payload = newEntryPayload(
      reading,
      { localDate: input.localDate, meal: input.meal, captureMethod: 'mahlzeitenfavorit', foodRef: choice.ref, snapshot: choice.snapshot, displayUnit, displayAmountMilli },
      null,
    );
    return { entryId: dependencies.newId(), payload };
  });

  const personId = EntityId.parse(requireOwnPerson(tx).id);
  const now = Instant.parse(reading.instant);
  for (const { entryId, payload } of entries) {
    writeEntry(tx, entryId, personId, payload, now);
    dependencies.writer.upsert(tx, { entityType: nutritionEntryEntity.entityType, entityId: entryId, payload, knownServerVersion: null });
  }
  dependencies.persistence.reevaluateDailyGoals(tx, personId, [input.localDate], 'eingabe');
  const refreshed = stored.content.items.map((item) => {
    const current = foods.exact(tx, item.foodRef);
    return current === null || sameSnapshot(current, item.snapshot) ? item : itemOf(item.foodRef, current, item);
  });
  if (refreshed.some((item, index) => item !== stored.content.items[index])) persist(tx, dependencies, stored.id, { ...stored.content, items: refreshed });
  return {
    messageKey: 'ernaehrung.eintrag_hinzugefuegt',
    values: { meal: input.meal, kcal: dailyIntakeKcal(entries.map(({ payload }) => payload.totals.milliKcal)) },
    undo: { type: 'entries_added', entryIds: entries.map(({ entryId }) => entryId) },
  };
}

/** Summen der gewählten Bestandteile in der geprüften Menge, wie sie als Einträge entstünden; ohne gültige Menge zählt ein Bestandteil 0. */
export function selectionTotals(components: readonly Readonly<{ snapshot: NutritionSnapshot; displayUnit: DisplayUnit; displayAmountMilli: number }>[]): EntryTotals {
  return components.reduce<EntryTotals>(
    (sum, component) => {
      const amount = entryAmount(component.snapshot, component.displayUnit, component.displayAmountMilli);
      if (amount.type === 'problem') return sum;
      const totals = entryTotals(component.snapshot, amount.amount);
      return { milliKcal: sum.milliKcal + totals.milliKcal, proteinMg: sum.proteinMg + totals.proteinMg, carbsMg: sum.carbsMg + totals.carbsMg, fatMg: sum.fatMg + totals.fatMg };
    },
    { milliKcal: 0, proteinMg: 0, carbsMg: 0, fatMg: 0 },
  );
}

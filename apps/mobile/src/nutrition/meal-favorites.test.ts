/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone, type MealKey } from '@abnehm/contracts/base';
import type { DailyGoalCause } from '@abnehm/contracts/daily-goals';
import { photoDraftSnapshot, SaveMealFavorite, type FoodRef, type FoodValues, type NutritionSnapshot } from '@abnehm/contracts/nutrition';

import { insertPersonForTest } from '../daily-goals/testing/persisted';
import type { LocalDatabase } from '../local-db';
import { createLocalDatabases } from '../local-db/local-databases';
import { mealFavorite, nutritionEntry, ownFood } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createSyncRegistry, createSyncWriter } from '../sync';
import { pendingOperations } from '../sync/outbox';
import {
  createNutrition,
  foodFavoriteEntity,
  InvalidNutritionInputError,
  mealFavoriteEntity,
  mealPhotoEntity,
  nutritionEntryEntity,
  ownFoodEntity,
  type MealFavoriteView,
} from '.';
import { openTestCatalog, testCatalogFoods } from './testing/test-catalog';
import { withoutNetwork } from './testing/without-network';

// Nachweis für #159: Mahlzeitenfavoriten im App-Modul „Ernährung“ (Spezifikation 2, Abschnitt 7) gegen eine
// echte SQLite-Datei mit denselben Migrationen wie die App, den BLS-Testkatalog und die Testuhr. Geprüft
// werden Speichern aus erfassten Einträgen (KI-Bestandteile werden eigene Lebensmittel), Aktualisieren,
// Umbenennen und Löschen samt „Rückgängig“, das Übernehmen über die Prüfliste mit geänderter Menge und Abwahl
// sowie Folgen und Rückfall je Bestandteil. Jede Änderung am Favoriten ist genau eine Operation `saveMealFavorite`.

const philipp = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const morning = Instant.parse('2026-10-14T06:30:00.000Z');
const today = LocalDate.parse('2026-10-14');
const yesterday = LocalDate.parse('2026-10-13');
const blsAttribution = 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0';

/** Ein BLS-Lebensmittel des Testkatalogs als Snapshot, wie ihn die Suche liefert. */
function bls(key: string): { ref: Extract<FoodRef, { type: 'bls' }>; snapshot: NutritionSnapshot } {
  const food = testCatalogFoods.find((candidate) => candidate.key === key);
  if (food === undefined) throw new Error(`${key} fehlt im Testkatalog`);
  return {
    ref: { type: 'bls', key },
    snapshot: {
      name: food.name, baseUnit: 'g', referenceAmount: 100_000, milliKcal: food.milliKcalPer100, proteinMg: food.proteinMgPer100,
      carbsMg: food.carbsMgPer100, fatMg: food.fatMgPer100, portions: [], source: 'bls', attribution: blsAttribution,
    },
  };
}

/** Hafer Flocken (348 kcal je 100 g) und Apfel roh aus dem Testkatalog. */
const oats = bls('C133000');
const apple = bls('F110100');

/** Ein Bircher-Müsli aus dem Glas: 100 g mit 150 kcal, ein Glas sind 250 g. */
const muesli: FoodValues = {
  name: 'Bircher-Müsli im Glas', baseUnit: 'g', referenceAmount: 100_000, milliKcal: 150_000, proteinMg: 4_500, carbsMg: 21_000, fatMg: 5_200,
  portions: [{ unit: 'portion', label: '1 Glas', baseAmount: 250_000 }],
};

/** KI-Schätzung eines Fotoentwurfs: 180 g Bratkartoffeln mit 270 kcal, ohne Lebensmittelreferenz. */
const aiPotatoes = photoDraftSnapshot({ name: 'Bratkartoffeln', baseUnit: 'g', baseAmount: 180_000, milliKcal: 270_000, proteinMg: 4_000, carbsMg: 32_000, fatMg: 13_000 });

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function setup({ catalogFoods = testCatalogFoods }: { catalogFoods?: typeof testCatalogFoods } = {}) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const catalog = openTestCatalog(catalogFoods);
  cleanups.push(() => {
    catalog.close();
    databases.lock();
    files.remove();
  });
  const database: LocalDatabase = await databases.open('konto_a');
  database.transaction((tx) => insertPersonForTest(tx, philipp));
  const clock = createTestClock({ instant: morning, timeZone: TimeZone.parse('Europe/Berlin') });
  const newId = () => EntityId.parse(randomUUID());
  const registry = createSyncRegistry([nutritionEntryEntity, ownFoodEntity, foodFavoriteEntity, mealPhotoEntity, mealFavoriteEntity]);
  const writer = createSyncWriter({ registry, clock, newId });
  const reported: { localDates: readonly LocalDate[]; cause: DailyGoalCause }[] = [];
  const nutrition = createNutrition({
    ...withoutNetwork, database, clock, writer, newId,
    persistence: { reevaluateDailyGoals: (_tx, _person, localDates, cause) => void reported.push({ localDates, cause }) },
  });

  const entryIds = () => new Set(database.read((tx) => sqliteOf(tx).select({ id: nutritionEntry.id }).from(nutritionEntry).all()).map((row) => row.id));
  /** Führt einen Erfassungsbefehl aus und liefert die ID des einen neuen Eintrags; die Uhr läuft danach eine Minute weiter. */
  const recorded = (command: () => unknown) => {
    const before = entryIds();
    command();
    clock.advanceBy(60_000);
    const created = [...entryIds()].filter((id) => !before.has(id));
    if (created.length !== 1) throw new Error(`Genau ein neuer Eintrag erwartet, nicht ${created.length}`);
    return EntityId.parse(created[0]);
  };

  /** Ein Eintrag in der Basiseinheit (g bzw. ml); liefert seine ID. */
  const add = (food: { ref: FoodRef; snapshot: NutritionSnapshot }, amount: number, { meal = 'fruehstueck', localDate = today }: { meal?: MealKey; localDate?: LocalDate } = {}) =>
    recorded(() => nutrition.addEntry({ localDate, meal, captureMethod: 'suche', foodRef: food.ref, snapshot: food.snapshot, displayUnit: food.snapshot.baseUnit, displayAmountMilli: amount * 1_000 }));

  /** Ein Glas des eigenen Bircher-Müslis zum Frühstück; liefert die ID des Eintrags. */
  const addGlass = (own: { ref: FoodRef; snapshot: NutritionSnapshot }) =>
    recorded(() => nutrition.addEntry({ localDate: today, meal: 'fruehstueck', captureMethod: 'eigenes_lebensmittel', foodRef: own.ref, snapshot: own.snapshot, displayUnit: 'portion', displayAmountMilli: 1_000 }));

  /** Ein KI-Bestandteil aus einem bestätigten Fotoentwurf; liefert die ID seines Eintrags. */
  const addFromPhoto = (meal: MealKey = 'mittagessen') =>
    recorded(() => nutrition.confirmPhotoDraft({ draftId: newId(), localDate: today, meal, components: [{ foodRef: null, snapshot: aiPotatoes, displayUnit: 'g', displayAmountMilli: 180_000 }] }));

  const favorites = (): readonly MealFavoriteView[] => {
    let value: readonly MealFavoriteView[] | null = null;
    nutrition.observeMealFavorites(catalog.database, (current) => (value = current))();
    if (value === null) throw new Error('Keine eigene Person');
    return value;
  };

  return {
    database,
    catalog: catalog.database,
    clock,
    nutrition,
    add,
    addGlass,
    addFromPhoto,
    favorites,
    reported,
    favorite: (id: EntityId) => favorites().find((candidate) => candidate.id === id),
    /** Die Bestandteile als „Name · Menge Einheit · kcal“. */
    components: (id: EntityId) =>
      favorites().find((candidate) => candidate.id === id)?.components.map((c) => `${c.snapshot.name} · ${c.displayAmountMilli / 1_000} ${c.displayUnit}${c.available ? '' : ' (letzte Fassung)'}`),
    entries: () => database.read((tx) => sqliteOf(tx).select().from(nutritionEntry).all()).filter((row) => row.deletedAt === null),
    ownFoods: () => database.read((tx) => sqliteOf(tx).select().from(ownFood).all()),
    favoriteRows: () => database.read((tx) => sqliteOf(tx).select().from(mealFavorite).all()),
    operations: () => database.read((tx) => pendingOperations(tx, 200)),
  };
}

/** Die geprüfte Nutzlast einer Operation `saveMealFavorite`. */
function savedPayload(operation: ReturnType<Awaited<ReturnType<typeof setup>>['operations']>[number] | undefined) {
  if (operation === undefined || !('payload' in operation)) throw new Error(`Fachbefehl erwartet: ${JSON.stringify(operation)}`);
  return SaveMealFavorite.parse(operation.payload);
}

/** Speichert die Einträge als neuen Favoriten und liefert seine ID. */
function saveNew(nutrition: Awaited<ReturnType<typeof setup>>['nutrition'], entryIds: EntityId[], name = 'Mein Frühstück') {
  return nutrition.saveMealFavorite({ entryIds, target: { type: 'neu', name } }).id;
}

describe('Als Mahlzeitenfavorit speichern', () => {
  it('speichert die gewählten Einträge geordnet mit Referenz, üblicher Menge und Fassung, als genau eine Operation', async () => {
    const { nutrition, add, components, operations, favoriteRows } = await setup();
    const first = add(oats, 60);
    add(apple, 150);
    const third = add(apple, 80);
    const before = operations().length;

    const saved = nutrition.saveMealFavorite({ entryIds: [first, third], target: { type: 'neu', name: '  Mein Frühstück ' } });

    expect(saved.name).toBe('Mein Frühstück');
    expect(components(saved.id)).toEqual(['Hafer Flocken · 60 g', 'Apfel roh · 80 g']);
    const added = operations().slice(before);
    expect(added.map((operation) => operation.type)).toEqual(['saveMealFavorite']);
    const payload = savedPayload(added[0]!);
    expect(payload).toMatchObject({ mealFavoriteId: saved.id, name: 'Mein Frühstück' });
    expect(payload.items.map((item) => item.foodRef)).toEqual([oats.ref, apple.ref]);
    expect(added[0]).toMatchObject({ businessKey: `mahlzeitenfavorit:${payload.saveId}`, knownServerVersion: null });
    expect(favoriteRows()).toEqual([expect.objectContaining({ id: saved.id, personId: philipp, deletedAt: null, serverVersion: null })]);
  });

  it('macht einen KI-Bestandteil zu einem eigenen Lebensmittel; ein zweites Speichern derselben Schätzung nutzt es wieder', async () => {
    const { nutrition, addFromPhoto, components, operations, ownFoods } = await setup();
    const fromPhoto = addFromPhoto();
    const before = operations().length;

    const id = saveNew(nutrition, [fromPhoto], 'Bratkartoffeln mittags');

    expect(ownFoods()).toEqual([expect.objectContaining({ name: 'Bratkartoffeln', referenceAmount: 180_000, milliKcal: 270_000, originType: null })]);
    expect(operations().slice(before).map(({ type }) => type)).toEqual(['upsert_entity', 'saveMealFavorite']);
    const [item] = savedPayload(operations().at(-1)).items;
    expect(item).toMatchObject({ foodRef: { type: 'eigen', key: ownFoods()[0]!.id }, snapshot: { source: 'eigen' }, amount: { baseAmount: 180_000, displayUnit: 'g' } });
    expect(components(id)).toEqual(['Bratkartoffeln · 180 g']);

    saveNew(nutrition, [fromPhoto], 'Noch einmal');
    expect(ownFoods()).toHaveLength(1);
  });

  it('speichert ein verfügbares eigenes Lebensmittel mit seiner aktuellen Fassung, auch in Portionen', async () => {
    const { nutrition, add, addGlass, favorite } = await setup();
    const own = nutrition.saveOwnFood(null, muesli);
    const glass = addGlass(own);
    const flakes = add(oats, 20);
    nutrition.saveOwnFood(own.ref, { ...muesli, milliKcal: 160_000 });

    const id = saveNew(nutrition, [glass, flakes]);

    // Ein Glas von 250 g zu 160 kcal je 100 g (400 kcal) und 20 g Hafer Flocken zu 348 kcal je 100 g (69,6 kcal).
    expect(favorite(id)).toMatchObject({
      kcal: 470,
      components: [{ ref: own.ref, snapshot: { milliKcal: 160_000 }, displayUnit: 'portion', displayAmountMilli: 1_000 }, { ref: oats.ref, displayUnit: 'g', displayAmountMilli: 20_000 }],
    });
  });

  it('lehnt Einträge aus mehreren Mahlzeiten, gelöschte Einträge und einen ungültigen Namen ab, ohne zu schreiben', async () => {
    const { nutrition, add, addFromPhoto, operations, ownFoods } = await setup();
    const breakfast = add(oats, 60);
    const lunch = add(apple, 100, { meal: 'mittagessen' });
    const otherDay = add(apple, 100, { localDate: yesterday });
    const fromPhoto = addFromPhoto('fruehstueck');
    const deleted = add(apple, 50);
    nutrition.deleteEntry(deleted);
    const before = operations().length;

    expect(() => saveNew(nutrition, [breakfast, lunch])).toThrow(InvalidNutritionInputError);
    expect(() => saveNew(nutrition, [breakfast, otherDay])).toThrow(InvalidNutritionInputError);
    expect(() => saveNew(nutrition, [breakfast, deleted])).toThrow(InvalidNutritionInputError);
    expect(() => saveNew(nutrition, [])).toThrow(InvalidNutritionInputError);
    expect(() => saveNew(nutrition, [breakfast, fromPhoto], '   ')).toThrow(InvalidNutritionInputError);
    expect(() => saveNew(nutrition, [breakfast, fromPhoto], 'x'.repeat(61))).toThrow(InvalidNutritionInputError);

    expect(operations()).toHaveLength(before);
    expect(ownFoods()).toEqual([]);
  });
});

describe('Favorit aktualisieren, umbenennen und löschen', () => {
  it('„Favorit aktualisieren“ ersetzt Bestandteile und Mengen aus einer anderen erfassten Mahlzeit und behält den Namen', async () => {
    const { nutrition, add, components, operations, favorites } = await setup();
    const id = saveNew(nutrition, [add(oats, 60)]);
    const lunchApple = add(apple, 120, { meal: 'mittagessen', localDate: yesterday });
    const lunchOats = add(oats, 40, { meal: 'mittagessen', localDate: yesterday });

    const updated = nutrition.saveMealFavorite({ entryIds: [lunchApple, lunchOats], target: { type: 'aktualisieren', mealFavoriteId: id } });

    expect(updated).toEqual({ id, name: 'Mein Frühstück' });
    expect(components(id)).toEqual(['Apfel roh · 120 g', 'Hafer Flocken · 40 g']);
    expect(favorites()).toHaveLength(1);
    expect(operations().filter(({ type }) => type === 'saveMealFavorite')).toHaveLength(2);
  });

  it('umbenennen schreibt Name und Bestandteile als eine Operation; ein unveränderter Name schreibt nichts', async () => {
    const { nutrition, add, components, operations, favorites } = await setup();
    const id = saveNew(nutrition, [add(oats, 60)]);
    const before = operations().length;

    nutrition.renameMealFavorite(id, ' Haferfrühstück ');
    nutrition.renameMealFavorite(id, 'Haferfrühstück');

    expect(favorites().map(({ name }) => name)).toEqual(['Haferfrühstück']);
    expect(components(id)).toEqual(['Hafer Flocken · 60 g']);
    const added = operations().slice(before);
    expect(added.map(({ type }) => type)).toEqual(['saveMealFavorite']);
    expect(savedPayload(added[0]!).name).toBe('Haferfrühstück');
    expect(() => nutrition.renameMealFavorite(id, '')).toThrow(InvalidNutritionInputError);
  });

  it('löschen ist ein Tombstone mit generischer Operation; „Rückgängig“ legt einen neuen Favoriten mit gleichem Inhalt an', async () => {
    const { nutrition, add, favorites, favoriteRows, operations } = await setup();
    const id = saveNew(nutrition, [add(oats, 60), add(apple, 100)]);
    const content = favorites()[0]!;
    const before = operations().length;

    const deleted = nutrition.deleteMealFavorite(id);

    expect(deleted).toMatchObject({ messageKey: 'ernaehrung.mahlzeitenfavorit_geloescht', values: {} });
    expect(favorites()).toEqual([]);
    expect(favoriteRows()).toEqual([expect.objectContaining({ id, deletedAt: expect.any(String) })]);
    expect(operations().slice(before)).toEqual([expect.objectContaining({ type: 'delete_entity', entityType: 'meal_favorite', entityId: id })]);
    expect(() => nutrition.deleteMealFavorite(id)).toThrow(InvalidNutritionInputError);
    expect(() => nutrition.saveMealFavorite({ entryIds: [add(oats, 10)], target: { type: 'aktualisieren', mealFavoriteId: id } })).toThrow(InvalidNutritionInputError);

    expect(nutrition.undo(deleted.undoToken)).toEqual({ type: 'undone' });

    const [restored] = favorites();
    expect(restored?.id).not.toBe(id);
    expect({ ...restored, id }).toEqual(content);
    expect(operations().at(-1)).toMatchObject({ type: 'saveMealFavorite' });
  });
});

describe('Mahlzeitenfavorit übernehmen', () => {
  it('erzeugt unabhängige Einträge mit geprüfter Menge und ohne abgewählte Bestandteile; der Favorit bleibt unverändert', async () => {
    const { nutrition, add, catalog, components, entries, operations, reported } = await setup();
    const id = saveNew(nutrition, [add(oats, 60), add(apple, 150)]);
    const before = operations().length;
    reported.length = 0;

    const outcome = nutrition.applyMealFavorite(catalog, {
      mealFavoriteId: id,
      localDate: yesterday,
      meal: 'abendessen',
      components: [{ position: 0, displayUnit: 'g', displayAmountMilli: 80_000 }],
    });

    // 80 g Hafer Flocken zu 348 kcal je 100 g.
    expect(outcome).toMatchObject({ messageKey: 'ernaehrung.eintrag_hinzugefuegt', values: { meal: 'abendessen', kcal: 278 } });
    const created = entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit');
    expect(created).toEqual([expect.objectContaining({ localDate: yesterday, meal: 'abendessen', foodRefType: 'bls', foodRefKey: 'C133000', baseAmount: 80_000 })]);
    expect(operations().slice(before).map((operation) => `${operation.type}:${'entityType' in operation ? operation.entityType : ''}`)).toEqual(['upsert_entity:nutrition_entry']);
    expect(reported).toEqual([{ localDates: [yesterday], cause: 'eingabe' }]);
    expect(components(id)).toEqual(['Hafer Flocken · 60 g', 'Apfel roh · 150 g']);
  });

  it('übernimmt alle Bestandteile in einer Transaktion; „Rückgängig“ entfernt sie wieder', async () => {
    const { nutrition, add, catalog, entries } = await setup();
    const id = saveNew(nutrition, [add(oats, 60), add(apple, 150)]);

    const outcome = nutrition.applyMealFavorite(catalog, {
      mealFavoriteId: id, localDate: today, meal: 'fruehstueck',
      components: [{ position: 1, displayUnit: 'g', displayAmountMilli: 150_000 }, { position: 0, displayUnit: 'g', displayAmountMilli: 60_000 }],
    });

    const created = entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit');
    expect(created.map((entry) => entry.snapshotName)).toEqual(['Apfel roh', 'Hafer Flocken']);
    expect(nutrition.undo(outcome.undoToken)).toEqual({ type: 'undone' });
    expect(entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit')).toEqual([]);
  });

  it('lehnt eine leere Auswahl, unbekannte oder doppelte Bestandteile, ungültige Mengen und künftige Tage ab, ohne zu schreiben', async () => {
    const { nutrition, add, catalog, operations } = await setup();
    const id = saveNew(nutrition, [add(oats, 60)]);
    const before = operations().length;
    const use = (components: { position: number; displayUnit: 'g' | 'stueck'; displayAmountMilli: number }[], localDate = today) =>
      () => nutrition.applyMealFavorite(catalog, { mealFavoriteId: id, localDate, meal: 'fruehstueck', components });

    expect(use([])).toThrow(InvalidNutritionInputError);
    expect(use([{ position: 1, displayUnit: 'g', displayAmountMilli: 60_000 }])).toThrow(InvalidNutritionInputError);
    expect(use([{ position: 0, displayUnit: 'g', displayAmountMilli: 60_000 }, { position: 0, displayUnit: 'g', displayAmountMilli: 10_000 }])).toThrow(InvalidNutritionInputError);
    expect(use([{ position: 0, displayUnit: 'stueck', displayAmountMilli: 1_000 }])).toThrow(InvalidNutritionInputError);
    expect(use([{ position: 0, displayUnit: 'g', displayAmountMilli: 6_000_000 }])).toThrow(InvalidNutritionInputError);
    expect(use([{ position: 0, displayUnit: 'g', displayAmountMilli: 60_000 }], LocalDate.parse('2026-10-15'))).toThrow(InvalidNutritionInputError);
    expect(() => nutrition.applyMealFavorite(catalog, { mealFavoriteId: philipp, localDate: today, meal: 'fruehstueck', components: [{ position: 0, displayUnit: 'g', displayAmountMilli: 1_000 }] })).toThrow(InvalidNutritionInputError);

    expect(operations()).toHaveLength(before);
  });
});

describe('Folgen und Rückfall je Bestandteil', () => {
  it('folgt einer Korrektur am eigenen Lebensmittel: aktuelle Werte in Liste und Eintrag, die Fassung des Favoriten zieht nach', async () => {
    const { nutrition, addGlass, catalog, favorite, entries, operations } = await setup();
    const own = nutrition.saveOwnFood(null, muesli);
    const id = saveNew(nutrition, [addGlass(own)]);
    nutrition.saveOwnFood(own.ref, { ...muesli, milliKcal: 160_000 });

    // Ein Glas von 250 g zu 160 kcal je 100 g.
    expect(favorite(id)).toMatchObject({ kcal: 400, components: [{ available: true, displayUnit: 'portion', displayAmountMilli: 1_000 }] });
    const before = operations().length;

    nutrition.applyMealFavorite(catalog, { mealFavoriteId: id, localDate: today, meal: 'snacks', components: [{ position: 0, displayUnit: 'portion', displayAmountMilli: 500 }] });

    const created = entries().find((entry) => entry.captureMethod === 'mahlzeitenfavorit');
    expect(created).toMatchObject({ snapshotMilliKcal: 160_000, displayUnit: 'portion', displayAmountMilli: 500, totalMilliKcal: 200_000 });
    const added = operations().slice(before);
    expect(added.map(({ type }) => type)).toEqual(['upsert_entity', 'saveMealFavorite']);
    const [item] = savedPayload(added[1]!).items;
    // Die Fassung folgt, die übliche Menge bleibt ein Glas statt der halben Portion vom Übernehmen.
    expect(item).toMatchObject({ snapshot: { milliKcal: 160_000 }, amount: { displayUnit: 'portion', displayAmountMilli: 1_000 } });
  });

  it('fällt auf die letzte Fassung zurück, wenn das eigene Lebensmittel gelöscht oder der BLS-Schlüssel nicht mehr im Katalog ist', async () => {
    const withoutOats = await setup({ catalogFoods: testCatalogFoods.filter((food) => food.key !== 'C133000') });
    const { nutrition, add, addGlass, catalog, favorite, entries, operations } = withoutOats;
    const own = nutrition.saveOwnFood(null, muesli);
    const id = saveNew(nutrition, [addGlass(own), add(oats, 60)]);
    nutrition.deleteOwnFood(own.ref.key);

    expect(withoutOats.components(id)).toEqual(['Bircher-Müsli im Glas · 1 portion (letzte Fassung)', 'Hafer Flocken · 60 g (letzte Fassung)']);
    expect(favorite(id)?.kcal).toBe(584);
    const before = operations().length;

    nutrition.applyMealFavorite(catalog, {
      mealFavoriteId: id, localDate: today, meal: 'fruehstueck',
      components: [{ position: 0, displayUnit: 'portion', displayAmountMilli: 1_000 }, { position: 1, displayUnit: 'g', displayAmountMilli: 60_000 }],
    });

    expect(entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit').map((entry) => [entry.foodRefType, entry.snapshotName])).toEqual([
      ['eigen', 'Bircher-Müsli im Glas'],
      ['bls', 'Hafer Flocken'],
    ]);
    expect(operations().slice(before).map(({ type }) => type)).toEqual(['upsert_entity', 'upsert_entity']);
  });

  it('zeigt eine überdeckte Quelle als eigenes Lebensmittel und erfasst sie so', async () => {
    const { nutrition, add, catalog, components, entries } = await setup();
    const id = saveNew(nutrition, [add(apple, 150)]);
    const corrected = nutrition.saveOwnFood(apple.ref, { ...muesli, name: 'Apfel roh', portions: [{ unit: 'stueck', label: null, baseAmount: 180_000 }] });

    expect(components(id)).toEqual(['Apfel roh · 150 g']);
    nutrition.applyMealFavorite(catalog, { mealFavoriteId: id, localDate: today, meal: 'snacks', components: [{ position: 0, displayUnit: 'stueck', displayAmountMilli: 1_000 }] });

    expect(entries().find((entry) => entry.captureMethod === 'mahlzeitenfavorit')).toMatchObject({ foodRefType: 'eigen', foodRefKey: corrected.ref.key, baseAmount: 180_000 });
  });
});

describe('Liste der Mahlzeitenfavoriten', () => {
  it('ordnet nach Namen und bietet dieselben Favoriten für „Favorit aktualisieren“ an', async () => {
    const { nutrition, add, favorites } = await setup();
    saveNew(nutrition, [add(oats, 60)], 'Zwischenmahlzeit');
    saveNew(nutrition, [add(apple, 100)], 'Äpfel am Abend');
    saveNew(nutrition, [add(oats, 40)], 'Frühstück');

    expect(favorites().map(({ name }) => name)).toEqual(['Äpfel am Abend', 'Frühstück', 'Zwischenmahlzeit']);
    let choices: readonly { name: string }[] | null = null;
    nutrition.observeMealFavoriteChoices((value) => (choices = value))();
    expect(choices!.map(({ name }) => name)).toEqual(['Äpfel am Abend', 'Frühstück', 'Zwischenmahlzeit']);
  });
});

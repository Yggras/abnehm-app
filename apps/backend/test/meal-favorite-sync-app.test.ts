import { randomUUID } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone, type MealKey } from '@abnehm/contracts/base';
import { photoDraftSnapshot, type FoodRef, type NutritionSnapshot } from '@abnehm/contracts/nutrition';

import { createLocalDatabases } from '../../mobile/src/local-db/local-databases.ts';
import { mealFavorite as localMealFavorite, nutritionEntry as localNutritionEntry } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { createBetterSqliteFiles } from '../../mobile/src/local-db/testing/better-sqlite.ts';
import {
  confirmPhotoDraftCommand,
  createNutrition,
  mealFavoriteEntity,
  mealPhotoEntity,
  nutritionEntryEntity,
  ownFoodEntity,
  saveMealFavoriteCommand,
  type MealFavoriteView,
} from '../../mobile/src/nutrition/index.ts';
import { openTestCatalog } from '../../mobile/src/nutrition/testing/test-catalog.ts';
import { withoutNetwork } from '../../mobile/src/nutrition/testing/without-network.ts';
import {
  createHttpSyncTransport,
  createLocalCommandRegistry,
  createSyncEngine,
  createSyncRegistry,
  createSyncWriter,
  foundationLocalCommands,
  foundationSyncEntities,
} from '../../mobile/src/sync/index.ts';
import { mealFavorite, mealFavoriteItem, ownFood } from '../src/db/schema/index.ts';
import { createTestBackend, testBaseUrl, type TestBackend } from './support/app.ts';
import { defaultPassword, newDevice, signIn, type Device } from './support/auth-client.ts';
import { personWithSession } from './support/authorization.ts';

// Nachweis für #159 über die App-Engine: Mahlzeitenfavoriten aus dem App-Modul „Ernährung“ gehen als Fachbefehl
// `saveMealFavorite` über die echte Hono-App nach Postgres und kommen per Pull auf der zweiten Installation
// derselben Person an. Ein KI-Bestandteil reist vorher als eigenes Lebensmittel. Löscht die eine Installation den
// Favoriten, während die andere ihn offline umbenennt, gewinnt das Löschen; die andere übernimmt den Tombstone.
// App-Code läuft auf echtem SQLite (better-sqlite3).

const start = { instant: Instant.parse('2026-10-14T06:30:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') };
const today = LocalDate.parse('2026-10-14');
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Hafer Flocken aus dem BLS 4.0 (C133000), wie der Testkatalog sie liefert. */
const oats: { ref: FoodRef; snapshot: NutritionSnapshot } = {
  ref: { type: 'bls', key: 'C133000' },
  snapshot: {
    name: 'Hafer Flocken', baseUnit: 'g', referenceAmount: 100_000, milliKcal: 348_000, proteinMg: 13_220, carbsMg: 53_300, fatMg: 6_650, portions: [],
    source: 'bls', attribution: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0',
  },
};

/** KI-Schätzung: 180 g Bratkartoffeln mit 270 kcal. */
const aiPotatoes = photoDraftSnapshot({ name: 'Bratkartoffeln', baseUnit: 'g', baseAmount: 180_000, milliKcal: 270_000, proteinMg: 4_000, carbsMg: 32_000, fatMg: 13_000 });

async function phone(backend: TestBackend, accountId: string, device: Device) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const catalog = openTestCatalog();
  cleanups.push(() => {
    catalog.close();
    databases.lock();
    files.remove();
  });
  const database = await databases.open(accountId);
  const clock = createTestClock(start);
  const newId = () => EntityId.parse(randomUUID());
  const registry = createSyncRegistry([...foundationSyncEntities, nutritionEntryEntity, ownFoodEntity, mealPhotoEntity, mealFavoriteEntity]);
  const writer = createSyncWriter({ registry, clock, newId });
  const persistence = { reevaluateDailyGoals: () => {} };
  const transport = createHttpSyncTransport({
    baseUrl: testBaseUrl,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${device.token ?? ''}`);
      headers.set('x-forwarded-for', device.ip);
      return backend.app.request(String(input), { ...init, headers });
    },
  });
  const commands = createLocalCommandRegistry({ database, writer, commands: [...foundationLocalCommands, confirmPhotoDraftCommand({ persistence }), saveMealFavoriteCommand] });
  const engine = createSyncEngine({ database, registry, transport, clock, installationId: newId(), onCanonicalChanges: () => {}, commands });
  const nutrition = createNutrition({ ...withoutNetwork, database, clock, writer, newId, persistence });
  const entryIds = () => new Set(database.read((tx) => sqliteOf(tx).select({ id: localNutritionEntry.id }).from(localNutritionEntry).all()).map((row) => row.id));
  /** Führt einen Erfassungsbefehl aus und liefert die neuen Eintrags-IDs. */
  const recorded = (command: () => unknown) => {
    const before = entryIds();
    command();
    clock.advanceBy(60_000);
    return [...entryIds()].filter((id) => !before.has(id)).map((id) => EntityId.parse(id));
  };
  return {
    nutrition,
    sync: () => engine.sync(),
    addOats: (grams: number, meal: MealKey = 'fruehstueck') =>
      recorded(() => nutrition.addEntry({ localDate: today, meal, captureMethod: 'suche', foodRef: oats.ref, snapshot: oats.snapshot, displayUnit: 'g', displayAmountMilli: grams * 1_000 })),
    addFromPhoto: (meal: MealKey = 'fruehstueck') =>
      recorded(() => nutrition.confirmPhotoDraft({ draftId: newId(), localDate: today, meal, components: [{ foodRef: null, snapshot: aiPotatoes, displayUnit: 'g', displayAmountMilli: 180_000 }] })),
    favorites(): readonly MealFavoriteView[] {
      let value: readonly MealFavoriteView[] | null = null;
      nutrition.observeMealFavorites(catalog.database, (current) => (value = current))();
      return value ?? [];
    },
    apply: (input: Parameters<typeof nutrition.applyMealFavorite>[1]) => nutrition.applyMealFavorite(catalog.database, input),
    favoriteRows: () => database.read((tx) => sqliteOf(tx).select().from(localMealFavorite).all()),
    entries: () => database.read((tx) => sqliteOf(tx).select().from(localNutritionEntry).all()),
  };
}

async function setup() {
  const backend = await createTestBackend({ clock: createTestClock(start) });
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  const second = (await signIn(backend, 'anna@example.test', defaultPassword, newDevice())).device;
  const a = await phone(backend, anna.accountId, anna.device);
  const b = await phone(backend, anna.accountId, second);
  await a.sync();
  await b.sync();
  return { backend, anna, a, b };
}

describe('Mahlzeitenfavorit im Sync zweier Installationen', () => {
  it('kommt samt KI-Bestandteil als eigenem Lebensmittel auf der zweiten Installation an; dort übernommen und umbenannt, folgt die erste', async () => {
    const { backend, anna, a, b } = await setup();
    const entries = [...a.addOats(60), ...a.addFromPhoto()];
    const saved = a.nutrition.saveMealFavorite({ entryIds: entries, target: { type: 'neu', name: 'Mein Frühstück' } });

    expect(await a.sync()).toEqual({ push: 'done', pull: 'done' });
    const db = backend.database.db;
    const [row] = await db.select().from(mealFavorite).where(eq(mealFavorite.id, saved.id));
    expect(row).toMatchObject({ personId: anna.personId, name: 'Mein Frühstück', deletedAt: null });
    const items = await db.select().from(mealFavoriteItem).where(eq(mealFavoriteItem.mealFavoriteId, saved.id)).orderBy(asc(mealFavoriteItem.position));
    const [potatoes] = await db.select().from(ownFood).where(eq(ownFood.name, 'Bratkartoffeln'));
    expect(items.map((item) => [item.foodRefType, item.foodRefKey])).toEqual([['bls', 'C133000'], ['eigen', potatoes!.id]]);
    expect(a.favoriteRows()).toEqual([expect.objectContaining({ id: saved.id, serverVersion: row!.serverVersion.toString() })]);

    expect(await b.sync()).toEqual({ push: 'nothing_to_do', pull: 'done' });
    const [onB] = b.favorites();
    expect(onB).toMatchObject({ id: saved.id, name: 'Mein Frühstück', kcal: 479 });
    expect(onB!.components.map(({ snapshot, available }) => [snapshot.name, available])).toEqual([['Hafer Flocken', true], ['Bratkartoffeln', true]]);

    b.apply({ mealFavoriteId: saved.id, localDate: today, meal: 'abendessen', components: [{ position: 1, displayUnit: 'g', displayAmountMilli: 200_000 }] });
    b.nutrition.renameMealFavorite(saved.id, 'Kartoffelfrühstück');
    expect(await b.sync()).toEqual({ push: 'done', pull: 'done' });
    expect(await a.sync()).toEqual({ push: 'nothing_to_do', pull: 'done' });

    expect(a.favorites().map(({ name, components }) => [name, components.length])).toEqual([['Kartoffelfrühstück', 2]]);
    expect(a.entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit')).toEqual([
      expect.objectContaining({ meal: 'abendessen', foodRefType: 'eigen', foodRefKey: potatoes!.id, baseAmount: 200_000, totalMilliKcal: 300_000 }),
    ]);
  });

  it('Löschen gewinnt: Die offline umbenannte Fassung lehnt der Server ab, die Installation übernimmt den Tombstone', async () => {
    const { backend, a, b } = await setup();
    const saved = a.nutrition.saveMealFavorite({ entryIds: a.addOats(60), target: { type: 'neu', name: 'Mein Frühstück' } });
    await a.sync();
    await b.sync();

    // Offline: A benennt um, B löscht. B erreicht den Server zuerst.
    a.nutrition.renameMealFavorite(saved.id, 'Haferfrühstück');
    b.nutrition.deleteMealFavorite(saved.id);
    expect(await b.sync()).toEqual({ push: 'done', pull: 'done' });
    expect(await a.sync()).toEqual({ push: 'done', pull: 'done' });

    const [row] = await backend.database.db.select().from(mealFavorite).where(eq(mealFavorite.id, saved.id));
    expect(row).toMatchObject({ name: 'Mein Frühstück', deletedAt: expect.any(Date) });
    expect(a.favorites()).toEqual([]);
    expect(a.favoriteRows()).toEqual([expect.objectContaining({ id: saved.id, deletedAt: expect.any(String), serverVersion: row!.serverVersion.toString() })]);
  });
});

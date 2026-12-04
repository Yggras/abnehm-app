/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, screen, userEvent, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import type * as React from 'react';

import { EntityId, Instant, TimeZone } from '@abnehm/contracts/base';
import { seedClock, seedIds, seedManifests } from '@abnehm/contracts/seeds';

import { testCapabilities } from '../build-capabilities';
import { insertPersonForTest } from '../daily-goals/testing/persisted';
import { createLocalDatabases } from '../local-db/local-databases';
import { mealFavorite, mealFavoriteItem, nutritionEntry } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createSyncRegistry, createSyncWriter } from '../sync';
import { pendingOperations } from '../sync/outbox';
import { seedLocalDatabase } from '../test-capabilities/seed/local-seed';
import { appNutrition, createNutrition, foodFavoriteEntity, mealFavoriteEntity, nutritionEntryEntity, ownFoodEntity, type MealFavoriteChoice } from '.';
import type * as TestCatalogModule from './testing/test-catalog';
import { withoutNetwork } from './testing/without-network';

// Nachweis für #159 am gerenderten Bildschirm: Mahlzeitenfavoriten mit dem echten Verzeichnis `src/app`, dem echten
// Ernährungsmodul über einer mit `solo` geseedeten SQLite-Datei und dem BLS-Testkatalog. `solo` hat den
// Mahlzeitenfavoriten „Bircher mit Apfel“: ein Glas Bircher-Müsli (375 kcal) und einen mittelgroßen Apfel aus der
// BLS-Korrektur (180 g, 104,4 kcal). Heute stehen 60 g Hafer Flocken und 150 g Apfel roh im Frühstück.

jest.setTimeout(30_000);
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));
jest.mock('../session/use-session-gate', () => jest.requireActual('../session/testing/test-gate'));
// Der BLS-Katalog kommt als Testkatalog; wie die App ihn öffnet, belegt `BlsCatalogProvider.test.tsx`.
jest.mock('expo-sqlite', () => {
  const { createContext, createElement, useContext } = jest.requireActual<typeof React>('react');
  const { openTestCatalog } = jest.requireActual<typeof TestCatalogModule>('./testing/test-catalog');
  const catalog = openTestCatalog();
  const context = createContext<unknown>(null);
  return {
    openDatabaseSync: () => ({ getAllSync: () => [{ version: 'test-1' }], closeSync: () => {} }),
    SQLiteProvider: ({ children }: { children: React.ReactNode }) => createElement(context.Provider, { value: { getAllSync: catalog.database.all } }, children),
    useSQLiteContext: () => useContext(context),
  };
});

const appDir = 'src/app';
const user = userEvent.setup();
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

let ids = 0;

/** Öffnet eine Kontodatenbank wie die App-Sitzung: `solo` geseedet oder nur mit der Person, Uhr des Manifests. */
async function openAccount({ seeded = true }: { seeded?: boolean } = {}) {
  const clock = testCapabilities!.clock;
  clock.fix({ instant: Instant.parse(seedClock.instant), timeZone: TimeZone.parse(seedClock.timeZone) });
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const database = await databases.open('konto_a');
  if (seeded) seedLocalDatabase(database, seedManifests.solo, 'philipp-iphone');
  else database.transaction((tx) => insertPersonForTest(tx, seedIds.person.philipp));
  const newId = () => EntityId.parse(`20000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`);
  const nutrition = createNutrition({ ...withoutNetwork,
    database, clock, newId,
    writer: createSyncWriter({ registry: createSyncRegistry([nutritionEntryEntity, ownFoodEntity, foodFavoriteEntity, mealFavoriteEntity]), clock, newId }),
    persistence: { reevaluateDailyGoals() {} },
  });
  const release = appNutrition.opened(nutrition);
  cleanups.push(() => {
    release();
    databases.lock();
    files.remove();
    clock.release();
  });
  return {
    nutrition,
    entries: () => database.read((tx) => sqliteOf(tx).select().from(nutritionEntry).all()).filter((row) => row.deletedAt === null),
    favorites: () => database.read((tx) => sqliteOf(tx).select().from(mealFavorite).all()).filter((row) => row.deletedAt === null),
    items: (id: string) => database.read((tx) => sqliteOf(tx).select().from(mealFavoriteItem).all()).filter((row) => row.mealFavoriteId === id),
    choices() {
      let value: readonly MealFavoriteChoice[] | null = null;
      nutrition.observeMealFavoriteChoices((current) => (value = current))();
      return (value as readonly MealFavoriteChoice[] | null)?.map(({ name }) => name) ?? [];
    },
    operations: () => database.read((tx) => pendingOperations(tx, 100)).map(({ type }) => type),
  };
}

const meal = (name: string) => screen.getByTestId(`mahlzeit-${name}`);
const slot = () => screen.getByTestId('platz-mahlzeitenfavoriten');
const review = () => screen.getByTestId('mahlzeitenfavorit-pruefliste');
const sheet = () => screen.getByTestId('sheet');

/** Öffnet den Hinzufügen-Bildschirm des Abendessens, das in `solo` leer ist. */
async function openDinner(options?: { seeded?: boolean }) {
  const account = await openAccount(options);
  await renderRouter(appDir, { initialUrl: '/log' });
  await user.press(await screen.findByRole('button', { name: 'Abendessen hinzufügen' }));
  await screen.findByLabelText('Lebensmittel suchen');
  return account;
}

describe('Mahlzeitenfavoriten auf dem Hinzufügen-Bildschirm', () => {
  it('zeigt den Favoriten an seinem Platz und übernimmt ihn mit geänderter Menge und Abwahl; der Favorit bleibt, „Rückgängig“ nimmt alles zurück', async () => {
    const { entries, items, operations } = await openDinner();

    expect(within(slot()).getByRole('header', { name: 'Mahlzeitenfavoriten' })).toBeOnTheScreen();
    expect(within(slot()).getByText('2 Bestandteile · 479 kcal')).toBeOnTheScreen();
    await user.press(within(slot()).getByRole('button', { name: 'Bircher mit Apfel, 2 Bestandteile, 479 kcal' }));

    expect(within(review()).getByRole('header', { name: 'Bircher mit Apfel' })).toBeOnTheScreen();
    expect(within(screen.getByTestId('mahlzeitenfavorit-summe')).getByText('479 kcal')).toBeOnTheScreen();
    expect(within(review()).getByText('Mengen und Auswahl gelten nur für diesmal; der Favorit bleibt, wie er ist.')).toBeOnTheScreen();

    // Zwei Äpfel statt einem: 2 × 180 g zu 58 kcal je 100 g sind 208,8 kcal.
    await user.press(within(review()).getByRole('button', { name: 'Abendessen: Apfel roh, 1 Stück, 104 kcal' }));
    expect(within(sheet()).getByText('Menge für diesmal')).toBeOnTheScreen();
    await user.clear(within(sheet()).getByLabelText('Menge'));
    await user.type(within(sheet()).getByLabelText('Menge'), '2');
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));
    expect(within(review()).getByRole('button', { name: 'Abendessen: Apfel roh, 2 Stück, 209 kcal' })).toBeOnTheScreen();
    expect(within(screen.getByTestId('mahlzeitenfavorit-summe')).getByText('584 kcal')).toBeOnTheScreen();

    // Ohne das Müsli: nur noch die Äpfel.
    await user.press(within(review()).getByRole('switch', { name: 'Bircher-Müsli, selbst gemacht übernehmen' }));
    expect(within(review()).getByText('1 Portion · Nicht dabei')).toBeOnTheScreen();
    expect(within(screen.getByTestId('mahlzeitenfavorit-summe')).getByText('209 kcal')).toBeOnTheScreen();
    await user.press(within(review()).getByRole('button', { name: '1 Eintrag hinzufügen' }));

    expect(screen).toHavePathname('/log');
    expect(screen.getByText('209 kcal zum Abendessen hinzugefügt')).toBeOnTheScreen();
    expect(await within(meal('abendessen')).findByLabelText('Abendessen: Apfel roh, 2 Stück, 209 kcal')).toBeOnTheScreen();
    expect(entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit')).toEqual([
      expect.objectContaining({ meal: 'abendessen', foodRefType: 'eigen', foodRefKey: seedIds.ownFood.philippApfel, displayUnit: 'stueck', displayAmountMilli: 2_000 }),
    ]);
    expect(operations()).toEqual(['upsert_entity']);
    expect(items(seedIds.mealFavorite.philippBircherMitApfel).map((item) => item.displayAmountMilli)).toEqual([1_000, 1_000]);

    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await act(async () => {});
    expect(entries().filter((entry) => entry.captureMethod === 'mahlzeitenfavorit')).toEqual([]);
    expect(within(meal('abendessen')).getByText('Noch nichts eingetragen.')).toBeOnTheScreen();
  });

  it('bietet „Hinzufügen“ ohne gewählten Bestandteil nicht an und nennt den Grund', async () => {
    await openDinner();
    await user.press(within(slot()).getByRole('button', { name: 'Bircher mit Apfel, 2 Bestandteile, 479 kcal' }));

    await user.press(within(review()).getByRole('switch', { name: 'Bircher-Müsli, selbst gemacht übernehmen' }));
    await user.press(within(review()).getByRole('switch', { name: 'Apfel roh übernehmen' }));

    expect(within(review()).getByText('Wähle mindestens einen Bestandteil aus.')).toBeOnTheScreen();
    expect(within(review()).getByRole('button', { name: '0 Einträge hinzufügen' })).toBeDisabled();
    await user.press(within(review()).getByRole('button', { name: 'Zurück zum Hinzufügen' }));
    expect(slot()).toBeOnTheScreen();
  });

  it('zeigt ohne Favoriten einen Hinweis und mehr als fünf erst hinter „Alle anzeigen“', async () => {
    await openDinner({ seeded: false });
    expect(within(slot()).getByText('Speichere im Protokoll eine Mahlzeit als Favorit, dann übernimmst du sie hier mit einem Griff.')).toBeOnTheScreen();
  });

  it('zeigt höchstens fünf Favoriten, danach „Alle anzeigen“', async () => {
    const { nutrition } = await openAccount();
    for (const name of ['Brotzeit', 'Café', 'Dinkel', 'Eintopf', 'Frühstück']) {
      nutrition.saveMealFavorite({ entryIds: [EntityId.parse(seedIds.nutritionEntry.philippFruehstueck[0])], target: { type: 'neu', name } });
    }
    await renderRouter(appDir, { initialUrl: '/capture/food?meal=abendessen&localDate=2026-10-14' });

    await within(await screen.findByTestId('platz-mahlzeitenfavoriten')).findByText('Bircher mit Apfel');
    expect(within(slot()).queryByText('Frühstück')).not.toBeOnTheScreen();
    await user.press(within(slot()).getByRole('button', { name: 'Alle 6 anzeigen' }));
    expect(within(slot()).getByText('Frühstück')).toBeOnTheScreen();
  });

  it('benennt in der Prüfliste um und löscht ohne Dialog; „Rückgängig“ legt den Favoriten wieder an', async () => {
    const { favorites, operations } = await openDinner();
    await user.press(within(slot()).getByRole('button', { name: 'Bircher mit Apfel, 2 Bestandteile, 479 kcal' }));

    await user.press(within(review()).getByRole('button', { name: 'Umbenennen' }));
    await user.clear(within(sheet()).getByLabelText('Name'));
    await user.press(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(within(sheet()).getByText('Gib dem Favoriten einen Namen.', { includeHiddenElements: true })).toBeOnTheScreen();
    await user.type(within(sheet()).getByLabelText('Name'), 'Bircher-Frühstück');
    await user.press(within(sheet()).getByRole('button', { name: 'Speichern' }));

    expect(await within(review()).findByRole('header', { name: 'Bircher-Frühstück' })).toBeOnTheScreen();
    expect(operations()).toEqual(['saveMealFavorite']);

    await user.press(within(review()).getByRole('button', { name: 'Mahlzeitenfavorit löschen' }));
    expect(screen.getByText('Mahlzeitenfavorit gelöscht')).toBeOnTheScreen();
    expect(within(await screen.findByTestId('platz-mahlzeitenfavoriten')).getByText(/Speichere im Protokoll/)).toBeOnTheScreen();
    expect(operations()).toEqual(['saveMealFavorite', 'delete_entity']);

    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await act(async () => {});
    expect(favorites().map(({ name }) => name)).toEqual(['Bircher-Frühstück']);
    expect(await within(slot()).findByText('Bircher-Frühstück')).toBeOnTheScreen();
  });
});

describe('Als Mahlzeitenfavorit speichern im Protokoll', () => {
  it('speichert die ausgewählten Einträge unter einem Namen und aktualisiert danach einen bestehenden Favoriten', async () => {
    const { favorites, items, choices, operations } = await openAccount();
    await renderRouter(appDir, { initialUrl: '/log' });

    // Ohne Einträge gibt es nichts zu speichern.
    expect(within(meal('abendessen')).queryByRole('button', { name: 'Abendessen als Mahlzeitenfavorit speichern' })).not.toBeOnTheScreen();
    await user.press(within(await screen.findByTestId('mahlzeit-fruehstueck')).getByRole('button', { name: 'Frühstück als Mahlzeitenfavorit speichern' }));

    expect(within(sheet()).getByRole('header', { name: 'Als Mahlzeitenfavorit speichern' })).toBeOnTheScreen();
    expect(within(sheet()).getByText('Frühstück · Heute')).toBeOnTheScreen();
    expect(within(sheet()).getByLabelText('Name')).toHaveDisplayValue('Frühstück');
    await user.press(within(sheet()).getByRole('switch', { name: 'Apfel roh übernehmen' }));
    await user.clear(within(sheet()).getByLabelText('Name'));
    await user.type(within(sheet()).getByLabelText('Name'), 'Haferfrühstück');
    await user.press(within(sheet()).getByRole('button', { name: 'Als neuen Favoriten speichern' }));

    expect(screen.getByText('Mahlzeitenfavorit gespeichert')).toBeOnTheScreen();
    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(choices()).toEqual(['Bircher mit Apfel', 'Haferfrühstück']);
    const created = favorites().find((row) => row.name === 'Haferfrühstück')!;
    expect(items(created.id).map((item) => [item.foodRefKey, item.displayAmountMilli])).toEqual([['C133000', 60_000]]);
    expect(operations()).toEqual(['saveMealFavorite']);

    // „Favorit aktualisieren“: beide Einträge ersetzen die Bestandteile, der Name bleibt.
    await user.press(within(meal('fruehstueck')).getByRole('button', { name: 'Frühstück als Mahlzeitenfavorit speichern' }));
    const update = within(sheet()).getByTestId('mahlzeitenfavorit-aktualisieren');
    expect(within(update).getAllByRole('button').map((button) => button.props.accessibilityLabel ?? '')).toHaveLength(2);
    await user.press(within(update).getByText('„Haferfrühstück“ aktualisieren'));

    expect(screen.getByText('Mahlzeitenfavorit aktualisiert')).toBeOnTheScreen();
    expect(choices()).toEqual(['Bircher mit Apfel', 'Haferfrühstück']);
    expect(items(created.id).map((item) => item.foodRefKey)).toEqual(['C133000', 'F110100']);
    expect(operations()).toEqual(['saveMealFavorite', 'saveMealFavorite']);
  });

  it('speichert ohne Namen nicht und nennt den Lösungsweg', async () => {
    const { operations } = await openAccount();
    await renderRouter(appDir, { initialUrl: '/log' });
    await user.press(within(await screen.findByTestId('mahlzeit-fruehstueck')).getByRole('button', { name: 'Frühstück als Mahlzeitenfavorit speichern' }));

    await user.clear(within(sheet()).getByLabelText('Name'));
    await user.press(within(sheet()).getByRole('button', { name: 'Als neuen Favoriten speichern' }));

    expect(within(sheet()).getByText('Gib dem Favoriten einen Namen.', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(operations()).toEqual([]);
  });
});

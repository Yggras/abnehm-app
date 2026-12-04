import { randomUUID } from 'node:crypto';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { SaveMealFavorite, saveMealFavoriteKey, type MealFavoriteItem, type NutritionSnapshot, type OwnFoodUpsert } from '@abnehm/contracts/nutrition';
import { currentSyncSchemaVersion, type OutboxOperation } from '@abnehm/contracts/sync';

import { policies } from '../../src/authorization/authorization.ts';
import { createTestBackend, type TestBackend } from './app.ts';
import type { Device } from './auth-client.ts';
import { personWithSession, type AuthorizationScenario } from './authorization.ts';
import { deleteOp, pushOutcome, upsertOp } from './sync.ts';

// Mahlzeitenfavoriten auf dem Server (#159): Bausteine für `saveMealFavorite` und das Negativtest-Szenario
// für `registeredCommandCases`.

/** Hafer Flocken aus dem BLS 4.0 (C133000), Werte je 100 g. */
export const oats: NutritionSnapshot = {
  name: 'Hafer Flocken',
  baseUnit: 'g',
  referenceAmount: 100_000,
  milliKcal: 348_000,
  proteinMg: 13_220,
  carbsMg: 53_300,
  fatMg: 6_650,
  portions: [],
  source: 'bls',
  attribution: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0',
};

/** Ein eigenes Lebensmittel mit Stückumrechnung; die Werte sind erfunden. */
export const gardenApple: OwnFoodUpsert = {
  name: 'Apfel aus dem Garten',
  baseUnit: 'g',
  referenceAmount: 100_000,
  milliKcal: 52_000,
  proteinMg: 300,
  carbsMg: 11_400,
  fatMg: 200,
  portions: [{ unit: 'stueck', label: null, baseAmount: 125_000 }],
  origin: null,
};

/** Bestandteil: so viel Gramm Hafer Flocken. */
export function oatsItem(grams = 60): MealFavoriteItem {
  return { foodRef: { type: 'bls', key: 'C133000' }, amount: { baseAmount: grams * 1_000, displayUnit: 'g', displayAmountMilli: grams * 1_000 }, snapshot: oats };
}

/** Bestandteil: ein ganzer Apfel aus dem Garten, ein eigenes Lebensmittel mit dieser ID. */
export function appleItem(ownFoodId: string): MealFavoriteItem {
  const { origin, ...values } = gardenApple;
  void origin;
  return {
    foodRef: { type: 'eigen', key: EntityId.parse(ownFoodId) },
    amount: { baseAmount: 125_000, displayUnit: 'stueck', displayAmountMilli: 1_000 },
    snapshot: { ...values, source: 'eigen', attribution: null },
  };
}

/** Ein Speichern mit neuer `saveId`; ohne Favoriten-ID ein neuer Favorit. */
export function saving(options: { mealFavoriteId?: string; name?: string; items?: MealFavoriteItem[] } = {}): SaveMealFavorite {
  return SaveMealFavorite.parse({
    saveId: randomUUID(),
    mealFavoriteId: options.mealFavoriteId ?? randomUUID(),
    name: options.name ?? 'Mein Frühstück',
    items: options.items ?? [oatsItem()],
  });
}

/** Die Operation `saveMealFavorite`; ohne `operationId` mit frischer ID. */
export function saveOp(payload: SaveMealFavorite, options: { operationId?: string; businessKey?: string } = {}): Extract<OutboxOperation, { businessKey: string }> {
  return {
    type: 'saveMealFavorite',
    operationId: EntityId.parse(options.operationId ?? randomUUID()),
    businessKey: options.businessKey ?? saveMealFavoriteKey(payload.saveId),
    payload,
    knownServerVersion: null,
    schemaVersion: currentSyncSchemaVersion,
    createdAt: Instant.parse('2026-10-14T06:30:00.000Z'),
  };
}

/** Das generische Upsert eines eigenen Lebensmittels, wie es die App vor dem Befehl in die Outbox legt. */
export function ownFoodOp(ownFoodId: string): OutboxOperation {
  return upsertOp(ownFoodId, gardenApple as never, { entityType: 'own_food' });
}

/** Das generische Löschen eines Favoriten. */
export function deleteFavoriteOp(mealFavoriteId: string): OutboxOperation {
  return deleteOp(mealFavoriteId, { entityType: 'meal_favorite' });
}

type World = { backend: TestBackend; actor: Device; payload: SaveMealFavorite; foreignFavoriteId: string };

/**
 * `saveMealFavorite` im Negativtest-Gerüst. Ziel ist der Favorit: Die Gegenprobe legt einen neuen an; eine
 * fremde Person mit derselben ID und eine manipulierte ID (der Favorit einer anderen Person) sind
 * generisch verweigert.
 */
export const saveMealFavoriteScenario = {
  policy: policies.resource('meal_favorite', 'befehl'),
  arrange: async () => {
    const backend = await createTestBackend();
    const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
    const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
    const philippsFavorite = saving({ name: 'Philipps Frühstück' });
    if ((await pushOutcome(backend, philipp.device, saveOp(philippsFavorite))) !== 'erlaubt') throw new Error('Philipps Favorit fehlt');
    return { backend, actor: anna.device, payload: saving(), foreignFavoriteId: philippsFavorite.mealFavoriteId };
  },
  attempt: (world, device) => pushOutcome(world.backend, device, saveOp(world.payload)),
  manipulierte_id: (world) => pushOutcome(world.backend, world.actor, saveOp(saving({ mealFavoriteId: world.foreignFavoriteId, name: 'Übernommen' }))),
} satisfies AuthorizationScenario<World, 'ohne_sitzung' | 'fremde_person' | 'manipulierte_id'>;

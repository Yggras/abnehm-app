import { randomUUID } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { MealFavoriteRecord } from '@abnehm/contracts/nutrition';
import type { PushResult } from '@abnehm/contracts/sync';

import { changeLog, mealFavorite, mealFavoriteItem } from '../src/db/schema/index.ts';
import { createTestBackend, type TestBackend } from './support/app.ts';
import { authorizationCases, personWithSession } from './support/authorization.ts';
import { appleItem, deleteFavoriteOp, oatsItem, ownFoodOp, saveMealFavoriteScenario, saveOp, saving } from './support/meal-favorites.ts';
import { installationB, pullAll, push, pushOutcome } from './support/sync.ts';

// Nachweis für #159 auf dem Server: der Fachbefehl `saveMealFavorite` über HTTP gegen die echte Hono-App mit
// isoliertem Postgres (Spezifikation 2, Abschnitte 7 und 11). Name und Bestandteile entstehen als eine
// Operation; eine Ablehnung rollt alle Zeilen zurück. Gelöscht wird generisch.

function applied(result: PushResult | undefined) {
  if (result?.type !== 'applied' && result?.type !== 'already_applied') throw new Error(`Bestätigung erwartet: ${JSON.stringify(result)}`);
  return result;
}

/** Name und Bestandteile eines Favoriten in Postgres. */
async function stored(backend: TestBackend, id: string) {
  const db = backend.database.db;
  const [row] = await db.select().from(mealFavorite).where(eq(mealFavorite.id, id));
  const items = await db.select().from(mealFavoriteItem).where(eq(mealFavoriteItem.mealFavoriteId, id)).orderBy(asc(mealFavoriteItem.position));
  return { row, items };
}

async function world() {
  const backend = await createTestBackend();
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  return { backend, anna };
}

describe('saveMealFavorite: Speichern', () => {
  it('legt Favorit und Bestandteile in einer Operation an, geordnet und mit einer Position im Änderungsprotokoll', async () => {
    const { backend, anna } = await world();
    const appleId = randomUUID();
    const payload = saving({ items: [oatsItem(60), appleItem(appleId)] });

    const results = await push(backend, anna.device, [ownFoodOp(appleId), saveOp(payload)]);

    const { changes } = applied(results[1]);
    expect(changes).toHaveLength(1);
    const [change] = changes!;
    if (change?.type !== 'record') throw new Error('Datensatz erwartet');
    expect(change.entityType).toBe('meal_favorite');
    expect(MealFavoriteRecord.parse(change.data)).toMatchObject({ name: 'Mein Frühstück', items: payload.items, personId: anna.personId });
    const { row, items } = await stored(backend, payload.mealFavoriteId);
    expect(row).toMatchObject({ personId: anna.personId, name: 'Mein Frühstück', deletedAt: null });
    expect(items.map((item) => [item.position, item.foodRefType, item.displayUnit])).toEqual([[0, 'bls', 'g'], [1, 'eigen', 'stueck']]);
    expect(await backend.database.db.select().from(changeLog).where(eq(changeLog.entityId, payload.mealFavoriteId))).toHaveLength(1);
  });

  it('„Favorit aktualisieren“ und Umbenennen ersetzen Name und alle Bestandteile (Last-Write-Wins)', async () => {
    const { backend, anna } = await world();
    const first = saving({ items: [oatsItem(60), oatsItem(30)] });
    const firstVersion = applied((await push(backend, anna.device, [saveOp(first)]))[0]).changes![0]!.serverVersion;

    const update = saving({ mealFavoriteId: first.mealFavoriteId, name: 'Haferfrühstück', items: [oatsItem(80)] });
    const { changes } = applied((await push(backend, anna.device, [saveOp(update)]))[0]);

    expect(BigInt(changes![0]!.serverVersion)).toBeGreaterThan(BigInt(firstVersion));
    const { row, items } = await stored(backend, first.mealFavoriteId);
    expect(row?.name).toBe('Haferfrühstück');
    expect(items.map((item) => [item.position, item.baseAmount])).toEqual([[0, 80_000]]);
  });

  it('ein zweites Gerät derselben Person erhält den Favoriten per Pull, der Partner nichts davon', async () => {
    const { backend, anna } = await world();
    const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
    const payload = saving();
    applied((await push(backend, anna.device, [saveOp(payload)]))[0]);

    const pulled = (await pullAll(backend, anna.device)).changes.filter((change) => change.entityType === 'meal_favorite');
    expect(pulled).toEqual([expect.objectContaining({ type: 'record', entityId: payload.mealFavoriteId })]);
    expect((await pullAll(backend, philipp.device)).changes.filter((change) => change.entityType === 'meal_favorite')).toEqual([]);
  });

  it('zwei Installationen speichern offline denselben Favoriten: Es gilt die zuletzt angekommene Fassung, ganz', async () => {
    const { backend, anna } = await world();
    const created = saving({ items: [oatsItem(60)] });
    applied((await push(backend, anna.device, [saveOp(created)]))[0]);
    // Beide Installationen kennen den Favoriten; offline benennt die eine ihn um, die andere ersetzt die Bestandteile.
    const renamed = saving({ mealFavoriteId: created.mealFavoriteId, name: 'Sonntagsfrühstück', items: [oatsItem(60)] });
    const replaced = saving({ mealFavoriteId: created.mealFavoriteId, name: 'Mein Frühstück', items: [oatsItem(40), oatsItem(20)] });

    applied((await push(backend, anna.device, [saveOp(renamed)]))[0]);
    applied((await push(backend, anna.device, [saveOp(replaced)], installationB))[0]);

    const { row, items } = await stored(backend, created.mealFavoriteId);
    expect(row?.name).toBe('Mein Frühstück');
    expect(items.map((item) => item.baseAmount)).toEqual([40_000, 20_000]);
    const record = (await pullAll(backend, anna.device)).changes.find((change) => change.entityId === created.mealFavoriteId);
    expect(record?.type === 'record' && MealFavoriteRecord.parse(record.data).items).toEqual(replaced.items);
  });
});

describe('saveMealFavorite: Idempotenz und Ablehnung', () => {
  it('verlorene Antwort: derselbe Retry erhält dasselbe Ergebnis, auch mit neuer Operations-ID, nichts doppelt', async () => {
    const { backend, anna } = await world();
    const operation = saveOp(saving({ items: [oatsItem(60), oatsItem(30)] }));
    const first = applied((await push(backend, anna.device, [operation]))[0]);

    const [retry] = await push(backend, anna.device, [operation]);
    const [again] = await push(backend, anna.device, [{ ...operation, operationId: randomUUID() as never }]);

    expect(retry).toEqual({ ...first, type: 'already_applied' });
    expect(again?.type).toBe('already_applied');
    expect(applied(again).changes).toEqual(first.changes);
    expect((await stored(backend, operation.payload.mealFavoriteId as string)).items).toHaveLength(2);
    expect(await backend.database.db.select().from(changeLog).where(eq(changeLog.entityId, operation.payload.mealFavoriteId as string))).toHaveLength(1);
  });

  it('derselbe fachliche Schlüssel mit anderem Inhalt ist ein operation_conflict und ändert nichts', async () => {
    const { backend, anna } = await world();
    const payload = saving();
    applied((await push(backend, anna.device, [saveOp(payload)]))[0]);

    const [conflict] = await push(backend, anna.device, [saveOp({ ...payload, name: 'Anderer Name' })]);

    expect(conflict).toMatchObject({ type: 'permanently_rejected', error: { code: 'operation_conflict' } });
    expect((await stored(backend, payload.mealFavoriteId)).row?.name).toBe('Mein Frühstück');
  });

  it('eine Ablehnung rollt alle Zeilen zurück und nennt den kanonischen Stand davor', async () => {
    const { backend, anna } = await world();
    const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
    const philippsApple = randomUUID();
    applied((await push(backend, philipp.device, [ownFoodOp(philippsApple)]))[0]);
    const before = saving({ items: [oatsItem(60)] });
    const kept = applied((await push(backend, anna.device, [saveOp(before)]))[0]).changes![0]!;

    // Name und Haferflocken sind schon geschrieben, wenn der zweite Bestandteil auf Philipps eigenes Lebensmittel zeigt.
    const [rejected] = await push(backend, anna.device, [
      saveOp(saving({ mealFavoriteId: before.mealFavoriteId, name: 'Mit fremdem Apfel', items: [oatsItem(90), appleItem(philippsApple)] })),
    ]);

    expect(rejected).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' }, canonical: kept });
    const { row, items } = await stored(backend, before.mealFavoriteId);
    expect(row?.name).toBe('Mein Frühstück');
    expect(items.map((item) => item.baseAmount)).toEqual([60_000]);
    expect(await backend.database.db.select().from(changeLog).where(eq(changeLog.entityId, before.mealFavoriteId))).toHaveLength(1);

    // Ein neuer Favorit mit fremdem Bestandteil hinterlässt keine Zeile.
    const fresh = saving({ items: [oatsItem(60), appleItem(philippsApple)] });
    const [none] = await push(backend, anna.device, [saveOp(fresh)]);
    expect(none).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' }, canonical: { type: 'absent' } });
    expect(await stored(backend, fresh.mealFavoriteId)).toEqual({ row: undefined, items: [] });
  });

  it('lehnt einen Schlüssel ab, der nicht zum Speichern passt', async () => {
    const { backend, anna } = await world();
    const payload = saving();

    const [wrongKey] = await push(backend, anna.device, [saveOp(payload, { businessKey: `mahlzeitenfavorit:${randomUUID()}` })]);

    expect(wrongKey).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' } });
    expect((await stored(backend, payload.mealFavoriteId)).row).toBeUndefined();
  });
});

describe('Mahlzeitenfavorit löschen', () => {
  it('ist ein Tombstone; ein späteres Speichern derselben ID ist ein conflict mit der Löschmarkierung', async () => {
    const { backend, anna } = await world();
    const payload = saving();
    applied((await push(backend, anna.device, [saveOp(payload)]))[0]);

    const [removed] = await push(backend, anna.device, [deleteFavoriteOp(payload.mealFavoriteId)]);
    expect(removed).toMatchObject({ type: 'applied', canonical: { type: 'tombstone', entityId: payload.mealFavoriteId } });

    const [late] = await push(backend, anna.device, [saveOp(saving({ mealFavoriteId: payload.mealFavoriteId, name: 'Zu spät' }))]);
    expect(late).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' }, canonical: { type: 'tombstone' } });
    expect((await stored(backend, payload.mealFavoriteId)).row).toMatchObject({ name: 'Mein Frühstück', deletedAt: expect.any(Date) });
    const pulled = (await pullAll(backend, anna.device)).changes.find((change) => change.entityId === payload.mealFavoriteId);
    expect(pulled?.type).toBe('tombstone');
  });

  it('kennt kein generisches Upsert', async () => {
    const { backend, anna } = await world();
    const payload = saving();
    applied((await push(backend, anna.device, [saveOp(payload)]))[0]);
    const { name, items } = payload;
    const [upsert] = await push(backend, anna.device, [{ ...deleteFavoriteOp(payload.mealFavoriteId), type: 'upsert_entity', payload: { name, items } } as never]);
    expect(upsert).toMatchObject({ type: 'permanently_rejected', error: { code: 'forbidden' } });
  });

  it('ein fremder Favorit ist für Löschen generisch verweigert', async () => {
    const { backend, anna } = await world();
    const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
    const payload = saving();
    applied((await push(backend, philipp.device, [saveOp(payload)]))[0]);

    expect(await pushOutcome(backend, anna.device, deleteFavoriteOp(payload.mealFavoriteId))).toBe('verweigert');
    expect((await stored(backend, payload.mealFavoriteId)).row?.deletedAt).toBeNull();
  });
});

describe('saveMealFavorite: Autorisierung', () => {
  for (const testCase of authorizationCases({ ...saveMealFavoriteScenario, command: 'saveMealFavorite' })) it(testCase.name, testCase.run, 30_000);
});

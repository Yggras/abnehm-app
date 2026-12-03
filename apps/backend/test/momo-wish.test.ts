import { randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { Instant } from '@abnehm/contracts/base';
import { eventRewardId, islandEventId, momoOutfitId } from '@abnehm/contracts/island-records';
import { gameCatalog } from '@abnehm/game-rules/content';

import { islandEvent, momoAccessory, momoOutfit } from '../src/db/schema/index.ts';
import { authorizationCases } from './support/authorization.ts';
import { buildAs, buildOp, builtWorld, earnEnergy, fieldKeys, onField, otherHatchedPair, placeOp } from './support/building.ts';
import { claimOp } from './support/island-events.ts';
import { claimWish, dayMs, dressAs, dressMomoScenario, dressOp, momoWishesOf, onlyWish, wardrobeOf, wardrobeWorld } from './support/momo-wish.ts';
import { pullAll, push } from './support/sync.ts';

// Nachweis für #206 am Server: Momos Wunsch im Ereignisgenerator, seine Bedingung in `buildObject` und
// `placeObject`, das Abholen des Accessoires und `dressMomo` mit echter Hono-App, isoliertem Postgres und
// Testuhr (Spezifikation 4, Testnaht 2). Anna schlägt Natur vor, Philipp nimmt an und hat Bauen; seine Ecke
// beginnt bei `grundinsel:0:0`, Annas bei `grundinsel:12:0`. Der ausgelieferte Katalog hat zwei Accessoires.

const accessoryKeys = gameCatalog.accessories.map((accessory) => accessory.key).sort();
const rejection = (result: unknown) => result as { type: string; error?: { code: string }; canonical?: { type: string; entityType?: string; data?: Record<string, unknown> } };

describe('Momos Wunsch im Ereignisgenerator', { timeout: 90_000 }, () => {
  it('über mehrere simulierte Wochen: alle 14 Tage abwechselnd, beginnend mit Philipp; nach dem letzten Accessoire setzt er aus', async () => {
    const world = await builtWorld();
    const pullOnDay = async (day: number) => {
      world.clock.set(Instant.parse(new Date(Date.parse('2026-10-14T12:00:00.000Z') + day * dayMs).toISOString()));
      await pullAll(world.backend, world.actor);
      return momoWishesOf(world);
    };

    // Tag 0: Philipp hat die Rollenwahl angenommen und bekommt den ersten Wunsch.
    const [first] = await pullOnDay(0);
    expect(first).toMatchObject({ occasionKey: 'momowunsch:1', responsiblePersonId: world.philipp.personId, status: 'offen', details: { wish: { type: 'objekt_in_ecke' } } });
    expect(accessoryKeys).toContain(first!.details.reward.key);
    // Tag 13: noch keine 14 Tage.
    expect(await pullOnDay(13)).toHaveLength(1);
    // Tag 14: Anna, mit dem anderen Accessoire, weil das erste dem offenen Wunsch versprochen ist.
    const wishes = await pullOnDay(14);
    expect(wishes.map((wish) => [wish.occasionKey, wish.responsiblePersonId])).toEqual([
      ['momowunsch:1', world.philipp.personId],
      ['momowunsch:2', world.anna.personId],
    ]);
    expect(wishes.map((wish) => wish.details.reward.key).sort()).toEqual(accessoryKeys);
    // Tag 28: Beide Stücke sind versprochen; Momos Wunsch setzt aus.
    expect(await pullOnDay(28)).toHaveLength(2);

    // Beide holen ab; der Insel gehören danach alle Stücke des Katalogs, auch nach weiteren 14 Tagen kein Wunsch.
    await earnEnergy(world.backend, world.anna, ['2026-11-11']);
    await earnEnergy(world.backend, world.philipp, ['2026-11-11']);
    await claimWish(world, world.philipp, wishes[0]!);
    await claimWish(world, world.anna, wishes[1]!, fieldKeys.annasEcke);
    expect(await wardrobeOf(world)).toEqual(accessoryKeys);
    expect(await pullOnDay(42)).toHaveLength(2);
  });

  it('zählt zum Tagesdeckel und zur Grenze je Person: Am ersten Tag bekommt Philipp keinen Besucher, Anna einen', async () => {
    const world = await builtWorld();

    await pullAll(world.backend, world.actor);

    const events = await world.backend.database.db.select().from(islandEvent).where(eq(islandEvent.islandId, world.islandId));
    const personal = events.filter((event) => event.type === 'besuch' || event.type === 'momos_wunsch');
    expect(personal.map((event) => [event.type, event.responsiblePersonId]).sort()).toEqual(
      [
        ['besuch', world.anna.personId],
        ['momos_wunsch', world.philipp.personId],
      ].sort(),
    );
  });
});

describe('Bedingung: ein Objekt neu in die eigene Ecke', { timeout: 60_000 }, () => {
  async function wishWorld() {
    const world = await builtWorld();
    await earnEnergy(world.backend, world.philipp, ['2026-10-13', '2026-10-12']);
    return world;
  }
  const statusOf = async (world: Awaited<ReturnType<typeof wishWorld>>) => (await onlyWish(world)).status;

  it('Bau in die eigene Ecke erfüllt im selben Befehl; Bau im Rollenbereich nicht', async () => {
    const world = await wishWorld();
    await pullAll(world.backend, world.actor);
    world.clock.advanceBy(60_000);

    await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsRollenbereich), blueprintKey: 'holzweg' });
    expect(await statusOf(world)).toBe('offen');

    const [built] = await push(world.backend, world.actor, [
      buildOp({ fieldId: world.fieldId(fieldKeys.philippsEcke), blueprintKey: 'holzweg' }),
    ]);
    expect(built?.type === 'applied' && built.changes!.filter((change) => change.entityType === 'island_event')).toMatchObject([
      { data: { type: 'momos_wunsch', status: 'erfuellbar' } },
    ]);
    expect(await statusOf(world)).toBe('erfuellbar');
  });

  it('Umstellen innerhalb der Ecke zählt nicht; aus dem Rollenbereich in die Ecke schon', async () => {
    const world = await wishWorld();
    const inCorner = await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsEcke), blueprintKey: 'holzweg' });
    const inRole = await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsRollenbereich), blueprintKey: 'holzweg' });
    await pullAll(world.backend, world.actor);
    world.clock.advanceBy(60_000);

    await push(world.backend, world.actor, [placeOp(inCorner, onField(world.fieldId(fieldKeys.philippsEcke2)))]);
    expect(await statusOf(world)).toBe('offen');

    await push(world.backend, world.actor, [placeOp(inRole, onField(world.fieldId(fieldKeys.philippsEcke)))]);
    expect(await statusOf(world)).toBe('erfuellbar');
  });

  it('aus dem Lager in die Ecke erfüllt', async () => {
    const world = await wishWorld();
    const laterne = await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsRollenbereich), blueprintKey: 'laterne' });
    await push(world.backend, world.actor, [placeOp(laterne, { type: 'lager' })]);
    await pullAll(world.backend, world.actor);
    world.clock.advanceBy(60_000);

    await push(world.backend, world.actor, [placeOp(laterne, onField(world.fieldId(fieldKeys.philippsEcke)))]);

    expect(await statusOf(world)).toBe('erfuellbar');
  });

  it('es zählen nur Handlungen nach dem Erzeugen, und nur eigene', async () => {
    const world = await wishWorld();
    // Vor dem Wunsch steht schon ein Holzweg in der Ecke; ins Lager und zurück zählt dagegen danach.
    await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsEcke), blueprintKey: 'holzweg' });
    await pullAll(world.backend, world.actor);
    world.clock.advanceBy(60_000);
    expect(await statusOf(world)).toBe('offen');
    const [refused] = await push(world.backend, world.actor, [claimOp((await onlyWish(world)).stateId)]);
    expect(rejection(refused)).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' }, canonical: { entityType: 'island_event_state' } });

    // Anna baut in ihre Ecke: Philipps Wunsch bleibt offen.
    await earnEnergy(world.backend, world.anna, ['2026-10-14']);
    await buildAs(world, world.anna.device, { fieldId: world.fieldId(fieldKeys.annasEcke), blueprintKey: 'blumenwiese' });
    expect(await statusOf(world)).toBe('offen');
  });
});

describe('Accessoire abholen', { timeout: 60_000 }, () => {
  it('Tracer: Philipp holt das Accessoire in den gemeinsamen Schrank; beide sehen „neues Accessoire im Schrank“', async () => {
    const world = await builtWorld();
    await pullAll(world.backend, world.actor);
    world.clock.advanceBy(60_000);
    const wish = await onlyWish(world);
    await buildAs(world, world.actor, { fieldId: world.fieldId(fieldKeys.philippsEcke), blueprintKey: 'laterne' });

    const operation = claimOp(wish.stateId);
    const [claimed] = await push(world.backend, world.actor, [operation]);

    expect(claimed).toMatchObject({ type: 'applied' });
    if (claimed?.type !== 'applied') return;
    expect(claimed.changes!.map((change) => change.entityType)).toEqual(['island_event', 'island_event_state', 'momo_accessory', 'island_event']);
    const key = wish.details.reward.key;
    const [accessory] = await world.backend.database.db.select().from(momoAccessory).where(eq(momoAccessory.id, eventRewardId(wish.stateId)));
    expect(accessory).toMatchObject({ islandId: world.islandId, couplingId: world.couplingId, catalogKey: key, sourceEventId: wish.eventId });
    expect((await onlyWish(world)).status).toBe('abgeschlossen');

    // Anna sieht Accessoire und gemeinsames Ereignis im Pull, aber nicht Philipps Ereignisstand.
    const { changes } = await pullAll(world.backend, world.anna.device);
    expect(changes.find((change) => change.entityType === 'momo_accessory')).toMatchObject({ entityId: eventRewardId(wish.stateId), data: { catalogKey: key } });
    expect(changes.find((change) => change.entityType === 'island_event' && change.entityId === islandEventId(world.islandId, `accessoire:${key}`))).toMatchObject({
      data: { type: 'accessoire', templateKey: key, status: 'abgeschlossen', responsiblePersonId: null },
    });
    expect(changes.some((change) => change.entityId === wish.stateId)).toBe(false);

    // Retry und zweites Gerät: dieselbe Antwort, genau ein Accessoire.
    const [retry] = await push(world.backend, world.actor, [{ ...operation }]);
    const [second] = await push(world.backend, world.actor, [claimOp(wish.stateId)]);
    expect(retry).toMatchObject({ type: 'already_applied', changes: claimed.changes });
    expect(second).toMatchObject({ type: 'already_applied', changes: claimed.changes });
    expect(await wardrobeOf(world)).toEqual([key]);
  });

  it('Anna kann Philipps Wunsch nicht abholen', async () => {
    const world = await builtWorld();
    await pullAll(world.backend, world.actor);
    const wish = await onlyWish(world);

    const [result] = await push(world.backend, world.anna.device, [claimOp(wish.stateId)]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'forbidden' } });
  });
});

describe('dressMomo', { timeout: 60_000 }, () => {
  it('Tracer: Philipp legt das Accessoire an; die Ausstattung je Stelle kommt bei beiden an und lässt sich wieder ablegen', async () => {
    const world = await wardrobeWorld();
    const slot = gameCatalog.accessories.find((accessory) => accessory.key === world.accessory)!.slot;

    const dressed = await dressAs(world, world.actor, slot, world.accessory);

    const outfitId = momoOutfitId(world.islandId, slot);
    expect(dressed.changes).toMatchObject([{ entityType: 'momo_outfit', entityId: outfitId, data: { slot, accessoryKey: world.accessory, islandId: world.islandId } }]);
    const { changes } = await pullAll(world.backend, world.anna.device);
    expect(changes.find((change) => change.entityType === 'momo_outfit')).toMatchObject({ entityId: outfitId, data: { accessoryKey: world.accessory } });

    await dressAs(world, world.anna.device, slot, null);
    const [row] = await world.backend.database.db.select().from(momoOutfit).where(eq(momoOutfit.id, outfitId));
    expect(row?.accessoryKey).toBeNull();
  });

  it('Last-Write-Wins in Server-Eingangsreihenfolge, nicht nach der Zeit auf dem Gerät', async () => {
    const world = await wardrobeWorld();
    const slot = gameCatalog.accessories.find((accessory) => accessory.key === world.accessory)!.slot;
    const outfitId = momoOutfitId(world.islandId, slot);
    // Anna legt offline früher ab, Philipp legt später an; Annas Änderung kommt zuletzt beim Server an.
    const annas = dressOp({ islandId: world.islandId, slot, accessoryKey: null }, { createdAt: '2026-10-14T08:00:00.000Z' });
    const philipps = dressOp({ islandId: world.islandId, slot, accessoryKey: world.accessory }, { createdAt: '2026-10-14T11:00:00.000Z' });

    expect(await push(world.backend, world.actor, [philipps])).toMatchObject([{ type: 'applied' }]);
    expect(await push(world.backend, world.anna.device, [annas])).toMatchObject([{ type: 'applied' }]);

    const [row] = await world.backend.database.db.select().from(momoOutfit).where(eq(momoOutfit.id, outfitId));
    expect(row?.accessoryKey).toBeNull();
    // Je Insel und Stelle genau eine Zeile.
    expect(await world.backend.database.db.select().from(momoOutfit).where(and(eq(momoOutfit.islandId, world.islandId), eq(momoOutfit.slot, slot)))).toHaveLength(1);
  });

  it('prüft, dass das Accessoire der Insel gehört und zur Stelle passt', async () => {
    const world = await wardrobeWorld();
    const own = gameCatalog.accessories.find((accessory) => accessory.key === world.accessory)!;
    const missing = gameCatalog.accessories.find((accessory) => accessory.key !== world.accessory)!;
    const wrongSlot = own.slot === 'kopf' ? 'hals' : 'kopf';
    // Das andere Paar besitzt das Stück, das Philipps Insel fehlt.
    const other = await otherHatchedPair(world);
    await pullAll(world.backend, other.philipp.device);
    const [otherWish] = await momoWishesOf({ backend: world.backend, islandId: other.islandId });
    const at = new Date(Date.parse(world.clock.read().instant));
    await world.backend.database.db.insert(momoAccessory).values({
      id: randomUUID(), islandId: other.islandId, couplingId: other.couplingId, catalogKey: missing.key, sourceEventId: otherWish!.eventId, receivedAt: at, createdAt: at, serverVersion: 1n,
    });

    const attempts = [
      ['fremdes Accessoire', dressOp({ islandId: world.islandId, slot: missing.slot, accessoryKey: missing.key }), 'conflict'],
      ['falsche Stelle', dressOp({ islandId: world.islandId, slot: wrongSlot, accessoryKey: own.key }), 'conflict'],
      ['unbekannter Schlüssel', dressOp({ islandId: world.islandId, slot: 'kopf', accessoryKey: 'goldkrone' }), 'unknown_catalog_key'],
    ] as const;
    for (const [name, operation, code] of attempts) {
      const [result] = await push(world.backend, world.actor, [operation]);
      expect(rejection(result), name).toMatchObject({ type: 'permanently_rejected', error: { code } });
    }
    expect(await world.backend.database.db.select().from(momoOutfit)).toEqual([]);
  });

  it('nennt bei einer Ablehnung die kanonische Ausstattung', async () => {
    const world = await wardrobeWorld();
    const own = gameCatalog.accessories.find((accessory) => accessory.key === world.accessory)!;
    await dressAs(world, world.actor, own.slot, own.key);

    const [result] = await push(world.backend, world.anna.device, [dressOp({ islandId: world.islandId, slot: own.slot, accessoryKey: 'goldkrone' })]);

    expect(rejection(result)).toMatchObject({ canonical: { type: 'record', entityType: 'momo_outfit', data: { accessoryKey: own.key } } });
  });

  it('lehnt auf einer nicht aktiven Insel ab', async () => {
    const world = await wardrobeWorld();
    await world.backend.database.db.execute(sql`update island set state = 'archiviert' where id = ${world.islandId}`);

    const [result] = await push(world.backend, world.actor, [dressOp({ islandId: world.islandId, slot: 'kopf', accessoryKey: null })]);

    expect(rejection(result)).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
  });
});

describe('Autorisierung', () => {
  describe('dressMomo', () => {
    for (const testCase of authorizationCases({ ...dressMomoScenario, command: 'dressMomo' })) it(testCase.name, testCase.run, 60_000);
  });
});


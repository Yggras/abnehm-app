import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { EntityId } from '@abnehm/contracts/base';
import { eventRewardId, momoOutfitId } from '@abnehm/contracts/island-records';

import type { MomoWish } from '../../mobile/src/island/island-events.ts';
import { momoAccessory as localAccessory, momoOutfit as localOutfit } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { earnEnergy } from './support/building.ts';
import { worldToday } from './support/coupled-world.ts';
import { fieldOn, hatchedPhones, islandOf, type GamePhone } from './support/game-phones.ts';
import { uncoupleAs } from './support/shared-actions.ts';

// Nachweis für #206 auf echten Geräten: Momos Wunsch ansehen, offline erfüllen und das Accessoire vorläufig
// abholen, Momo im gemeinsamen Schrank ankleiden, im Spieldienst der App (Engine, Outbox und Adapter auf echtem
// SQLite) gegen die echte Hono-App mit Postgres (Spezifikation 4, Testnaht 3). Anna schlägt Natur vor, Philipp
// nimmt an; er bekommt Momos ersten Wunsch, Anna 14 Tage später den zweiten. Annas Ecke beginnt bei
// `grundinsel:12:0`.

type World = Awaited<ReturnType<typeof hatchedPhones>>;

const dayMs = 24 * 60 * 60 * 1000;
const annasEcke = 'grundinsel:12:0';
const annasEcke2 = 'grundinsel:13:0';

/** Server und Geräte gemeinsam weiter. */
function advance(world: World, ms: number) {
  for (const clock of [world.clock, world.philippsPhone.clock, world.annasPhone.clock]) clock.advanceBy(ms);
}

function momoWishOn(phone: GamePhone): MomoWish {
  const wishes = islandOf(phone).events.open.filter((event): event is MomoWish => event.kind === 'momos_wunsch');
  if (wishes.length !== 1) throw new Error(`Genau ein Wunsch Momos erwartet: ${JSON.stringify(wishes)}`);
  return wishes[0]!;
}

/** Anna verdient auf dem Server Energie; ihr Gerät kennt die Tagesziele und holt die Gutschriften. */
async function energizeAnna(world: World, localDates: readonly string[]) {
  const goals = await earnEnergy(world.backend, world.anna, localDates);
  world.annasPhone.materialize(goals);
  await world.annasPhone.sync();
}

/**
 * Anna baut eine Laterne in ihre Ecke und lagert sie ein (ohne `store` bleibt sie stehen); 14 Tage später
 * bringt der Pull ihr Momos zweiten Wunsch. Liefert die Laterne.
 */
async function annaWithWish(world: World, { store = true }: { store?: boolean } = {}): Promise<EntityId> {
  await energizeAnna(world, [worldToday]);
  const built = world.annasPhone.game.build({ fieldId: fieldOn(world.annasPhone, annasEcke), blueprintKey: 'laterne' });
  if (built.type !== 'gebaut') throw new Error(`Bau fehlgeschlagen: ${JSON.stringify(built)}`);
  if (store) expect(world.annasPhone.game.place(built.islandObjectId, { type: 'lager' })).toEqual({ type: 'platziert' });
  await world.annasPhone.sync();
  advance(world, 14 * dayMs);
  await world.annasPhone.sync();
  return built.islandObjectId;
}

/** Anna stellt die Laterne offline aus dem Lager in ihre Ecke und holt das Accessoire vorläufig ab. */
function claimOffline(world: World, laterne: EntityId) {
  const { annasPhone } = world;
  annasPhone.offline();
  expect(annasPhone.game.place(laterne, { type: 'feld', fieldId: fieldOn(annasPhone, annasEcke) })).toEqual({ type: 'platziert' });
  const wish = momoWishOn(annasPhone);
  expect(wish.claimable).toBe(true);
  const claimed = annasPhone.game.claimEventReward(wish.stateId);
  expect(claimed).toEqual({ type: 'abgeholt', rewards: [expect.objectContaining({ type: 'accessoire', key: wish.reward.key, slot: wish.reward.slot })] });
  return wish;
}

const localRows = (phone: GamePhone, accessoryId: string, outfitId: string) =>
  phone.database.read((tx) => ({
    accessory: sqliteOf(tx).select().from(localAccessory).where(eq(localAccessory.id, accessoryId)).get(),
    outfit: sqliteOf(tx).select().from(localOutfit).where(eq(localOutfit.id, outfitId)).get(),
  }));

describe('Momos Wunsch und Schrank App ↔ Backend', { timeout: 90_000 }, () => {
  it('Tracer Bullet: Anna bekommt Momos Wunsch, stellt eine Laterne aus dem Lager in ihre Ecke und holt das Accessoire ab; Philipp legt es Momo an, beide sehen Momo damit', async () => {
    const world = await hatchedPhones();
    const { philippsPhone, annasPhone } = world;
    // Philipp hat die Rollenwahl angenommen: Der erste Wunsch ist seiner.
    expect(momoWishOn(philippsPhone)).toMatchObject({ kind: 'momos_wunsch', seen: false, claimable: false });
    const laterne = await annaWithWish(world);

    const wish = momoWishOn(annasPhone);
    expect(wish).toMatchObject({ seen: false, claimable: false, reward: { type: 'accessoire' } });
    expect(annasPhone.game.claimEventReward(wish.stateId)).toEqual({ type: 'verboten', reason: 'nicht_erfuellt' });
    claimOffline(world, laterne);
    // Vorläufig: Der Wunsch ist weg, das Stück im Schrank, alles offline.
    expect(islandOf(annasPhone).events.open.some((event) => event.kind === 'momos_wunsch')).toBe(false);
    expect(islandOf(annasPhone).wardrobe.items).toEqual([expect.objectContaining({ key: wish.reward.key, worn: false })]);
    expect(annasPhone.outbox().map((operation) => operation.type)).toEqual(['placeObject', 'claimEventReward']);

    annasPhone.online();
    await annasPhone.sync();
    expect(annasPhone.outbox()).toEqual([]);
    const { key, slot } = wish.reward;
    const outfitId = momoOutfitId(islandOf(annasPhone).islandId, slot);
    expect(localRows(annasPhone, eventRewardId(wish.stateId), outfitId).accessory).toMatchObject({ catalogKey: key, serverVersion: expect.any(String) });

    // Philipp sieht das Stück im Schrank und legt es Momo an; sofort, noch vor dem Sync.
    await philippsPhone.sync();
    expect(islandOf(philippsPhone).wardrobe.items).toEqual([expect.objectContaining({ key, worn: false })]);
    expect(philippsPhone.game.dress(slot, key)).toEqual({ type: 'angezogen' });
    expect(islandOf(philippsPhone).appearance.accessories[slot]).toBe(key);
    expect(islandOf(philippsPhone).wardrobe.items).toEqual([expect.objectContaining({ key, worn: true })]);
    await philippsPhone.sync();
    await annasPhone.sync();

    // Beide sehen Momo mit dem Accessoire, auf der Insel und auf „Heute“; „Wir“ meldet das neue Stück.
    for (const phone of [philippsPhone, annasPhone]) {
      expect(islandOf(phone).appearance.accessories).toEqual({ kopf: null, hals: null, [slot]: key });
      expect(phone.character()).toMatchObject({ type: 'ready', data: { appearance: { accessories: { [slot]: key } } } });
      const wir = phone.wir();
      expect(wir.type === 'ready' && wir.data.filter((contribution) => contribution.type === 'shared_event' && contribution.eventType === 'accessoire')).toHaveLength(1);
    }
  });

  it('Umstellen innerhalb der Ecke erfüllt den Wunsch nicht, weder auf dem Gerät noch auf dem Server', async () => {
    const world = await hatchedPhones();
    const laterne = await annaWithWish(world, { store: false });
    const { annasPhone } = world;

    expect(annasPhone.game.place(laterne, { type: 'feld', fieldId: fieldOn(annasPhone, annasEcke2) })).toEqual({ type: 'platziert' });
    expect(momoWishOn(annasPhone).claimable).toBe(false);
    await annasPhone.sync();

    expect(momoWishOn(annasPhone).claimable).toBe(false);
  });

  it('Last-Write-Wins: Zwei offline vorgemerkte Änderungen, die zuletzt beim Server eingehende gilt auf beiden Geräten', async () => {
    const world = await hatchedPhones();
    const laterne = await annaWithWish(world);
    const wish = claimOffline(world, laterne);
    const { philippsPhone, annasPhone } = world;
    annasPhone.online();
    await annasPhone.sync();
    await philippsPhone.sync();
    const { key, slot } = wish.reward;

    // Anna legt offline an, Philipp offline ab; Philipp sendet zuerst, Anna danach.
    annasPhone.offline();
    philippsPhone.offline();
    expect(annasPhone.game.dress(slot, key)).toEqual({ type: 'angezogen' });
    expect(philippsPhone.game.dress(slot, null)).toEqual({ type: 'angezogen' });
    philippsPhone.online();
    annasPhone.online();
    await philippsPhone.sync();
    await annasPhone.sync();
    await philippsPhone.sync();

    for (const phone of [philippsPhone, annasPhone]) expect(islandOf(phone).appearance.accessories[slot]).toBe(key);
  });

  it('Lehnt der Server das Abholen ab, etwa nach dem Entkoppeln, verschwinden Accessoire und Ausstattung', async () => {
    const world = await hatchedPhones();
    const laterne = await annaWithWish(world);
    const wish = claimOffline(world, laterne);
    const { annasPhone, backend, anna } = world;
    const { key, slot } = wish.reward;
    expect(annasPhone.game.dress(slot, key)).toEqual({ type: 'angezogen' });
    const outfitId = momoOutfitId(islandOf(annasPhone).islandId, slot);
    expect(localRows(annasPhone, eventRewardId(wish.stateId), outfitId)).toMatchObject({ accessory: { catalogKey: key }, outfit: { accessoryKey: key } });

    await uncoupleAs(backend, { couplingId: islandOf(annasPhone).progress.couplingId, requesterPersonId: anna.personId });
    annasPhone.online();
    await annasPhone.sync();

    expect(annasPhone.outbox()).toEqual([]);
    expect(localRows(annasPhone, eventRewardId(wish.stateId), outfitId)).toEqual({ accessory: undefined, outfit: undefined });
  });
});


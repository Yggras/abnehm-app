import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';
import type { WirContribution } from '@abnehm/contracts/wir';

import { island } from '../src/db/schema/index.ts';
import { worldStart } from './support/coupled-world.ts';
import { storeDeko } from './support/deko-gift.ts';
import { fieldOn, hatchedPhones, islandOf, type GamePhone } from './support/game-phones.ts';

// Nachweis für #198 auf zwei Geräten: Deko schenken im Spieldienst der App mit Engine, Outbox und Adaptern auf echtem
// SQLite (better-sqlite3) gegen die echte Hono-App mit Postgres. Philipp hat Bauen und eine Muschel im Lager. Gemeinsame
// Aktionen sind offline nur vorgemerkt; den Besitzwechsel nach der Annahme bringt der Pull.

/** Philipps Muschel auf dem Server; beide Geräte holen sie. */
async function withMuschel() {
  const world = await hatchedPhones();
  const [row] = await world.backend.database.db.select().from(island);
  const muschel = await storeDeko({ ...world, couplingId: EntityId.parse(row!.couplingId), islandId: EntityId.parse(row!.id) }, world.philipp);
  await world.philippsPhone.sync();
  await world.annasPhone.sync();
  return { ...world, muschel, islandId: EntityId.parse(row!.id) };
}

const storageOn = (phone: GamePhone) => islandOf(phone).storage.map(({ catalogKey, giftFrom, giftActionId }) => ({ catalogKey, giftFrom, reserved: giftActionId !== null }));
const giftsOn = (phone: GamePhone) => islandOf(phone).gifts;

/** Antwortbedürftige Karten und Ereignisse auf „Wir“. */
function wirOn(phone: GamePhone) {
  const state = phone.wir();
  const data: WirContribution[] = state.type === 'ready' ? state.data : [];
  return {
    pending: data.filter((contribution) => contribution.type === 'pending_shared_action'),
    events: data.flatMap((contribution) => (contribution.type === 'shared_event' ? [contribution.eventType] : [])),
  };
}

describe('Deko schenken App ↔ Backend', { timeout: 60_000 }, () => {
  it('Tracer Bullet: Philipp verschenkt offline, Anna sieht die Karte auf „Wir“ und nimmt an; danach liegt die Muschel in Annas Lager', async () => {
    const { philippsPhone, annasPhone, muschel } = await withMuschel();
    expect(storageOn(philippsPhone)).toEqual([{ catalogKey: 'muschel', giftFrom: null, reserved: false }]);

    // Offline nur vorgemerkt: Die Muschel ist markiert und lässt sich weder platzieren noch ein zweites Mal verschenken.
    philippsPhone.offline();
    expect(philippsPhone.game.giftDeco(muschel)).toBe('vorgemerkt');
    expect(storageOn(philippsPhone)).toEqual([{ catalogKey: 'muschel', giftFrom: null, reserved: true }]);
    expect(philippsPhone.game.giftDeco(muschel)).toBe('nicht_moeglich');
    expect(philippsPhone.game.place(muschel, { type: 'feld', fieldId: fieldOn(philippsPhone, 'grundinsel:0:0') })).toEqual({ type: 'verboten', reason: 'vorgemerkt' });
    expect(philippsPhone.outbox()).toHaveLength(1);

    philippsPhone.online();
    await philippsPhone.sync();
    await annasPhone.sync();
    const [gift] = giftsOn(annasPhone);
    expect(gift).toMatchObject({ islandObjectId: muschel, decoKey: 'muschel', by: 'partner', createdAt: worldStart.instant, accepted: false });
    // Nur die beschenkte Person bekommt die Karte; sie führt ins Lager.
    expect(wirOn(annasPhone).pending).toEqual([
      {
        type: 'pending_shared_action',
        id: gift!.actionId,
        dataAsOf: worldStart.instant,
        action: { actionId: 'wir.answer_deco_gift', target: { type: 'momo', view: 'lager' } },
        actionId: gift!.actionId,
        kind: 'deko_schenken',
        requesterDisplayName: 'Philipp',
      },
    ]);
    expect(wirOn(philippsPhone).pending).toEqual([]);

    expect(philippsPhone.game.acceptDecoGift(gift!.actionId)).toBe('nicht_moeglich');
    expect(annasPhone.game.withdrawDecoGift(gift!.actionId)).toBe('nicht_moeglich');
    expect(annasPhone.game.acceptDecoGift(gift!.actionId)).toBe('vorgemerkt');
    expect(giftsOn(annasPhone)).toEqual([expect.objectContaining({ accepted: true })]);
    expect(wirOn(annasPhone).pending).toEqual([]);
    expect(annasPhone.game.declineDecoGift(gift!.actionId)).toBe('nicht_moeglich');
    await annasPhone.sync();
    await philippsPhone.sync();

    expect(storageOn(annasPhone)).toEqual([{ catalogKey: 'muschel', giftFrom: 'Philipp', reserved: false }]);
    expect(storageOn(philippsPhone)).toEqual([]);
    expect(giftsOn(annasPhone)).toEqual([]);
    expect(giftsOn(philippsPhone)).toEqual([]);
    // „Deko geschenkt“ erscheint bei beiden unter „Neu bei euch“.
    for (const phone of [philippsPhone, annasPhone]) expect(wirOn(phone).events).toContain('deko_geschenkt');
    // Anna stellt das Geschenk auf ihr Feld.
    expect(annasPhone.game.place(muschel, { type: 'feld', fieldId: fieldOn(annasPhone, 'grundinsel:12:0') })).toEqual({ type: 'platziert' });
    await annasPhone.sync();
    expect(annasPhone.outbox()).toEqual([]);
  });

  it.each([
    ['Anna lehnt ab', 'anna'],
    ['Philipp zieht zurück', 'philipp'],
  ] as const)('%s: die Muschel bleibt bei Philipp und ist wieder platzierbar', async (_, who) => {
    const world = await withMuschel();
    const { philippsPhone, annasPhone, muschel } = world;
    philippsPhone.game.giftDeco(muschel);
    await philippsPhone.sync();
    await annasPhone.sync();
    const [gift] = giftsOn(annasPhone);

    const outcome = who === 'anna' ? annasPhone.game.declineDecoGift(gift!.actionId) : philippsPhone.game.withdrawDecoGift(gift!.actionId);

    expect(outcome).toBe('vorgemerkt');
    // Sofort weg auf dem entscheidenden Gerät, beim anderen nach dem Sync.
    expect(giftsOn(who === 'anna' ? annasPhone : philippsPhone)).toEqual([]);
    await world[who === 'anna' ? 'annasPhone' : 'philippsPhone'].sync();
    await philippsPhone.sync();
    await annasPhone.sync();
    expect(giftsOn(philippsPhone)).toEqual([]);
    expect(giftsOn(annasPhone)).toEqual([]);
    expect(storageOn(philippsPhone)).toEqual([{ catalogKey: 'muschel', giftFrom: null, reserved: false }]);
    expect(philippsPhone.game.place(muschel, { type: 'feld', fieldId: fieldOn(philippsPhone, 'grundinsel:0:0') })).toEqual({ type: 'platziert' });
    await philippsPhone.sync();
    expect(philippsPhone.outbox()).toEqual([]);
  });

  it('Gebautes lässt sich auf dem Gerät nicht verschenken', async () => {
    const world = await withMuschel();
    const [row] = await world.backend.database.db.select().from(island).where(eq(island.id, world.islandId));
    const laterne = await storeDeko({ ...world, couplingId: EntityId.parse(row!.couplingId), islandId: world.islandId }, world.philipp, { catalogKey: 'laterne', origin: 'gebaut' });
    await world.philippsPhone.sync();

    expect(world.philippsPhone.game.giftDeco(laterne)).toBe('nicht_moeglich');
    expect(world.philippsPhone.outbox()).toEqual([]);
  });
});

import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';
import { notificationTexts } from '@abnehm/contracts/notification-texts';
import { NotificationIntent } from '@abnehm/contracts/notifications';
import { islandEventId } from '@abnehm/contracts/island-records';
import { giftOccasionKey } from '@abnehm/game-rules/building';

import { islandObject, notificationIntent, sharedAction } from '../src/db/schema/index.ts';
import type { TestBackend } from './support/app.ts';
import { personWithSession } from './support/authorization.ts';
import { buildAs, fieldKeys, onField, otherHatchedPair, placeOp } from './support/building.ts';
import { worldStart } from './support/coupled-world.ts';
import { giftOp, giftRequested, giftWorld, storeDeko, type GiftWorld } from './support/deco-gift.ts';
import { actionIdOf, decideOp, recordsOf, uncoupleAs } from './support/shared-actions.ts';
import { pullAll, push, pushOutcome } from './support/sync.ts';

// Nachweis für #198: die Art `deko_schenken` (Spezifikation 4, Abschnitt 7, „Lager“) über Push und Pull der echten
// Hono-App mit isoliertem Postgres und Testuhr. Philipp hat eine Muschel im Lager (`giftWorld`), Anna ist beschenkt.

async function giftIntents(backend: TestBackend) {
  const rows = await backend.database.db.select().from(notificationIntent).where(eq(notificationIntent.type, 'deko_geschenk'));
  return rows.map(({ intentId, sourceEventId, recipientPersonId, type, messageKey, createdAt, payload }) =>
    NotificationIntent.parse({ intentId, sourceEventId, recipientPersonId, type, messageKey, createdAt: createdAt.toISOString(), payload }),
  );
}

/** Besitzer und Feld des Stücks in Postgres. */
async function decoInDb(world: GiftWorld) {
  const [row] = await world.backend.database.db.select().from(islandObject).where(eq(islandObject.id, world.decoId));
  return { ownerPersonId: row?.ownerPersonId, fieldId: row?.fieldId };
}

const rejected = (code: string) => [{ type: 'permanently_rejected', error: { code } }];

describe('Deko schenken', { timeout: 20_000 }, () => {
  it('Tracer Bullet: Philipp verschenkt seine Muschel, Anna erfährt es per Push und nimmt an; das Stück liegt in ihrem Lager, beide sehen „Deko geschenkt“', async () => {
    const world = await giftWorld();
    const before = await pullAll(world.backend, world.anna.device);
    const operation = giftOp(world.decoId);
    const actionId = actionIdOf(operation);

    const [request] = await push(world.backend, world.philipp.device, [operation]);

    expect(request).toMatchObject({
      type: 'applied',
      changes: [{ entityType: 'shared_action', data: { type: 'deko_schenken', status: 'offen', payload: { islandObjectId: world.decoId, decoKey: 'muschel' } } }],
    });
    const [intent] = await giftIntents(world.backend);
    expect(intent).toEqual({
      intentId: `${actionId}:${world.anna.personId}:deko_geschenk`,
      sourceEventId: actionId,
      recipientPersonId: world.anna.personId,
      type: 'deko_geschenk',
      messageKey: 'deko_geschenk',
      createdAt: worldStart.instant,
      payload: { actionId, decoKey: 'muschel', senderDisplayName: 'Philipp' },
    });
    expect(notificationTexts.renderStored(intent!.messageKey, intent!.payload)).toEqual({
      type: 'rendered',
      text: { title: 'Philipp schenkt dir Deko 🎁', body: 'Nimm sie in „Wir“ an.' },
    });

    const [decision] = await push(world.backend, world.anna.device, [decideOp(actionId, 'annehmen')]);

    expect(decision).toMatchObject({ type: 'applied', changes: [{ data: { status: 'angenommen', decidedAt: worldStart.instant } }] });
    const { changes } = await pullAll(world.backend, world.anna.device, before.cursor);
    expect(recordsOf(changes, 'island_object')[world.decoId]).toMatchObject({ ownerPersonId: world.anna.personId, fieldId: null, origin: 'besucher', catalogKey: 'muschel' });
    const eventId = islandEventId(world.islandId, giftOccasionKey(actionId));
    expect(recordsOf(changes, 'island_event')[eventId]).toMatchObject({ type: 'deko_geschenkt', templateKey: 'muschel', status: 'abgeschlossen', occurredAt: worldStart.instant });
    // Philipp sieht dasselbe: Das Stück gehört jetzt Anna, das gemeinsame Ereignis steht auf der Insel.
    const philipps = (await pullAll(world.backend, world.philipp.device)).changes;
    expect(recordsOf(philipps, 'island_object')[world.decoId]).toMatchObject({ ownerPersonId: world.anna.personId });
    expect(recordsOf(philipps, 'island_event')[eventId]).toMatchObject({ type: 'deko_geschenkt' });
    expect(await giftIntents(world.backend)).toHaveLength(1);
  });

  it('nach der Annahme platziert Anna das Stück auf ihr Feld; Philipp darf es nicht mehr bewegen', async () => {
    const world = await giftWorld();
    await push(world.backend, world.anna.device, [decideOp(await giftRequested(world), 'annehmen')]);

    expect(await pushOutcome(world.backend, world.philipp.device, placeOp(world.decoId, onField(world.fieldId(fieldKeys.philippsEcke))))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, placeOp(world.decoId, onField(world.fieldId(fieldKeys.annasEcke))))).toBe('erlaubt');
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.anna.personId, fieldId: world.fieldId(fieldKeys.annasEcke) });
  });

  it('vorgemerkt: Solange das Geschenk offen ist, lässt sich das Stück nicht platzieren und nicht ein zweites Mal verschenken', async () => {
    const world = await giftWorld();
    await giftRequested(world);

    const [placed] = await push(world.backend, world.philipp.device, [placeOp(world.decoId, onField(world.fieldId(fieldKeys.philippsEcke)))]);

    // Die Ablehnung nennt das Stück unverändert im Lager; das Gerät übernimmt diesen Stand.
    expect(placed).toMatchObject({ ...rejected('conflict')[0], canonical: { entityId: world.decoId, data: { fieldId: null, ownerPersonId: world.philipp.personId } } });
    expect(await push(world.backend, world.philipp.device, [giftOp(world.decoId)])).toMatchObject(rejected('conflict'));
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: null });
    expect(await giftIntents(world.backend)).toHaveLength(1);
  });

  it.each([
    ['ablehnen', 'abgelehnt', 'anna'],
    ['zurueckziehen', 'zurueckgezogen', 'philipp'],
  ] as const)('%s: das Stück bleibt bei Philipp und ist wieder platzierbar und verschenkbar', async (decision, status, who) => {
    const world = await giftWorld();
    const actionId = await giftRequested(world);

    const [decided] = await push(world.backend, world[who].device, [decideOp(actionId, decision)]);

    expect(decided).toMatchObject({ type: 'applied', changes: [{ data: { status } }] });
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: null });
    // Eine spätere Annahme ändert nichts mehr; nach Annas eigener Ablehnung ist sie ein Widerspruch zu ihr.
    expect(await push(world.backend, world.anna.device, [decideOp(actionId, 'annehmen')])).toMatchObject(rejected(decision === 'ablehnen' ? 'operation_conflict' : 'conflict'));
    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(world.decoId))).toBe('erlaubt');
  });

  it('ablehnen, dann platzieren: das Stück steht auf Philipps Feld', async () => {
    const world = await giftWorld();
    await push(world.backend, world.anna.device, [decideOp(await giftRequested(world), 'ablehnen')]);

    expect(await pushOutcome(world.backend, world.philipp.device, placeOp(world.decoId, onField(world.fieldId(fieldKeys.philippsEcke))))).toBe('erlaubt');
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: world.fieldId(fieldKeys.philippsEcke) });
  });

  it('mit Energie Gebautes ist nie verschenkbar, auch nicht aus dem Lager; ebenso keine Deko auf einem Feld und keine Challenge-Deko', async () => {
    const world = await giftWorld();
    const laterne = await buildAs(world, world.philipp.device, { fieldId: world.fieldId(fieldKeys.philippsEcke) });
    const onFieldDeko = await storeDeko(world, world.philipp, { catalogKey: 'treibholz' });
    await push(world.backend, world.philipp.device, [placeOp(onFieldDeko, onField(world.fieldId(fieldKeys.philippsEcke2)))]);

    expect(await push(world.backend, world.philipp.device, [giftOp(laterne, 'laterne')])).toMatchObject(rejected('conflict'));
    await push(world.backend, world.philipp.device, [placeOp(laterne, { type: 'lager' })]);
    expect(await push(world.backend, world.philipp.device, [giftOp(laterne, 'laterne')])).toMatchObject(rejected('conflict'));
    expect(await push(world.backend, world.philipp.device, [giftOp(onFieldDeko, 'treibholz')])).toMatchObject(rejected('conflict'));
    // Challenge-Deko ist ebenfalls nicht verschenkbar (Nutzerentscheidung in #198).
    const trinkbrunnen = await storeDeko(world, world.philipp, { catalogKey: 'trinkbrunnen', origin: 'challenge' });
    expect(await push(world.backend, world.philipp.device, [giftOp(trinkbrunnen, 'trinkbrunnen')])).toMatchObject(rejected('conflict'));
    const actions = Object.values(recordsOf((await pullAll(world.backend, world.anna.device)).changes, 'shared_action'));
    expect(actions.filter((action) => action.type === 'deko_schenken')).toEqual([]);
    expect(await giftIntents(world.backend)).toEqual([]);
  });

  it('die Nutzlast muss das Stück richtig nennen: ein anderer Dekoschlüssel ist ungültig', async () => {
    const world = await giftWorld();

    expect(await push(world.backend, world.philipp.device, [giftOp(world.decoId, 'treibholz')])).toMatchObject(rejected('invalid_payload'));
    expect(await giftIntents(world.backend)).toEqual([]);
  });

  it('beim Entkoppeln endet das offene Geschenk neutral; das Stück bleibt bei Philipp', async () => {
    const world = await giftWorld();
    const actionId = await giftRequested(world);

    await uncoupleAs(world.backend, { couplingId: world.couplingId, requesterPersonId: world.anna.personId });

    // Nach dem Entkoppeln liest niemand mehr Kopplungsinhalte per Pull; der Stand steht in Postgres.
    const [action] = await world.backend.database.db.select().from(sharedAction).where(eq(sharedAction.id, actionId));
    expect(action).toMatchObject({ status: 'zurueckgezogen' });
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: null });
  });
});

describe('Autorisierung von Deko schenken', { timeout: 20_000 }, () => {
  it('fremdes Lagerstück: weder Annas Deko noch die des anderen Paars; die Gegenprobe mit dem eigenen Stück gelingt', async () => {
    const world = await giftWorld();
    const annas = await storeDeko(world, world.anna, { catalogKey: 'seestern' });
    const other = await otherHatchedPair(world);
    const others = await storeDeko({ ...world, couplingId: other.couplingId, islandId: other.islandId }, other.philipp);
    const stranger = (await personWithSession(world.backend, 'fremd@example.test')).device;

    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(annas, 'seestern'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(others))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(EntityId.parse(randomUUID())))).toBe('verweigert');
    expect(await pushOutcome(world.backend, stranger, giftOp(world.decoId))).toBe('verweigert');
    expect(await giftIntents(world.backend)).toEqual([]);
    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(world.decoId))).toBe('erlaubt');
  });

  it('Antragsteller entscheidet selbst: verweigert, die Gegenprobe der Beschenkten gelingt; zurückziehen darf nur Philipp', async () => {
    const world = await giftWorld();
    const actionId = await giftRequested(world);

    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'ablehnen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: null });
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'annehmen'))).toBe('erlaubt');
  });

  it('archivierte Kopplung: weder verschenken noch über das vorher offene Geschenk entscheiden; das Stück bleibt bei Philipp', async () => {
    const world = await giftWorld();
    const actionId = await giftRequested(world);
    const second = await storeDeko(world, world.philipp, { catalogKey: 'treibholz' });
    await uncoupleAs(world.backend, { couplingId: world.couplingId, requesterPersonId: world.anna.personId });

    expect(await pushOutcome(world.backend, world.philipp.device, giftOp(second, 'treibholz'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await decoInDb(world)).toEqual({ ownerPersonId: world.philipp.personId, fieldId: null });
  });
});

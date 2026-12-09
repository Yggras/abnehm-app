import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId, Instant } from '@abnehm/contracts/base';

import { changeLog, encouragement, notificationIntent } from '../src/db/schema/index.ts';
import { authorizationCases } from './support/authorization.ts';
import { coupledWorld, insert, otherCouple, type CoupledWorld } from './support/coupled-world.ts';
import { sendOp, thankEncouragementsScenario, thankOp } from './support/encouragement.ts';
import { pullAll, push } from './support/sync.ts';

// Nachweis für #126: `thankEncouragements` und der Aufbewahrungsjob (Spezifikation 5, Abschnitt 4) über Push,
// Pull und Job-Registry der echten Hono-App mit isoliertem Postgres und Testuhr.

const DAY = 24 * 60 * 60_000;

const rowOf = async (world: CoupledWorld, id: string) =>
  (await world.backend.database.db.select().from(encouragement).where(eq(encouragement.id, id)))[0]!;

/**
 * Philipp feuert Anna über den echten Befehl an; liefert die IDs. `createdAt` ist der Zeitpunkt auf Philipps Gerät,
 * standardmäßig jetzt; ein früherer Wert bildet eine offline gesendete Anfeuerung nach, die erst jetzt ankommt.
 */
async function sent(world: CoupledWorld, count: number, createdAt = world.clock.read().instant): Promise<string[]> {
  const operations = Array.from({ length: count }, () => sendOp({ createdAt: Instant.parse(createdAt) }));
  const results = await push(world.backend, world.philipp.device, operations);
  if (results.some((result) => result.type !== 'applied')) throw new Error(`Anfeuern fehlgeschlagen: ${JSON.stringify(results)}`);
  return operations.map((operation) => operation.payload.encouragementId);
}

const intentsOf = (world: CoupledWorld) => world.backend.database.db.select().from(notificationIntent);

describe('Danke', () => {
  it('Tracer Bullet: Anna dankt für Philipps Anfeuerungen; der Server setzt thanked_at, beide sehen es, kein Intent', async () => {
    const world = await coupledWorld();
    const ids = await sent(world, 2);
    const intentsBefore = await intentsOf(world);
    world.clock.advanceBy(5 * 60_000);
    const thankedAt = world.clock.read().instant;

    const [result] = await push(world.backend, world.anna.device, [thankOp(ids)]);

    expect(result).toMatchObject({ type: 'applied' });
    const changed = result!.type === 'applied' ? result!.changes ?? [] : [];
    expect(changed.map((change) => change.entityId).sort()).toEqual([...ids].sort());
    expect(changed.every((change) => change.type === 'record' && change.data.thankedAt === thankedAt)).toBe(true);
    for (const id of ids) expect((await rowOf(world, id)).thankedAt?.toISOString()).toBe(thankedAt);
    // Beide aktiven Mitglieder erhalten den Danke-Zeitpunkt per Pull.
    for (const device of [world.anna.device, world.philipp.device]) {
      const pulled = (await pullAll(world.backend, device)).changes.filter((change) => change.entityType === 'encouragement');
      expect(pulled.map((change) => (change.type === 'record' ? change.data.thankedAt : null))).toEqual([thankedAt, thankedAt]);
    }
    // Kein `NotificationIntent`: Danke bleibt eine leise Rückmeldung.
    expect(await intentsOf(world)).toEqual(intentsBefore);
  });

  it('nur der Empfänger darf danken: Der Absender wird verweigert, thanked_at bleibt leer', async () => {
    const world = await coupledWorld();
    const [id] = await sent(world, 1);

    const [result] = await push(world.backend, world.philipp.device, [thankOp([id!])]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'forbidden' }, canonical: { type: 'absent' } });
    expect((await rowOf(world, id!)).thankedAt).toBeNull();
  });

  it('eine Wiederholung ist already_applied, auch von einem zweiten Gerät; thanked_at bleibt das erste', async () => {
    const world = await coupledWorld();
    const ids = await sent(world, 2);
    const operation = thankOp(ids);
    const [first] = await push(world.backend, world.anna.device, [operation]);
    const firstAt = (await rowOf(world, ids[0]!)).thankedAt;
    world.clock.advanceBy(60 * 60_000);

    const [retry] = await push(world.backend, world.anna.device, [operation]);
    // Ein zweites Gerät dankt für dieselben Anfeuerungen in anderer Reihenfolge.
    const [again] = await push(world.backend, world.anna.device, [thankOp([...ids].reverse())]);

    expect(retry).toEqual({ ...first, type: 'already_applied' });
    expect(again).toMatchObject({ type: 'already_applied' });
    for (const id of ids) expect((await rowOf(world, id)).thankedAt).toEqual(firstAt);
  });

  it('setzt thanked_at einmalig: Ein Danke mit teils schon bedankten Anfeuerungen ändert nur die übrigen', async () => {
    const world = await coupledWorld();
    const [early, late] = await sent(world, 2);
    await push(world.backend, world.anna.device, [thankOp([early!])]);
    const earlyAt = (await rowOf(world, early!)).thankedAt;
    world.clock.advanceBy(60 * 60_000);

    const [result] = await push(world.backend, world.anna.device, [thankOp([early!, late!])]);

    expect(result).toMatchObject({ type: 'applied' });
    expect((await rowOf(world, early!)).thankedAt).toEqual(earlyAt);
    expect((await rowOf(world, late!)).thankedAt?.toISOString()).toBe(world.clock.read().instant);
  });

  it('eine fremde ID in der Liste verweigert das ganze Danke; nichts wird bedankt', async () => {
    const world = await coupledWorld();
    const [own] = await sent(world, 1);
    const other = await otherCouple(world);
    const foreign = await insert.encouragement(other, other.philipp, other.anna);

    const [result] = await push(world.backend, world.anna.device, [thankOp([own!, foreign])]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'forbidden' } });
    expect((await rowOf(world, own!)).thankedAt).toBeNull();
    expect((await rowOf(other, foreign)).thankedAt).toBeNull();
  });

  it('ein fachlicher Schlüssel, der nicht zu den IDs passt, ist ungültig', async () => {
    const world = await coupledWorld();
    const [id] = await sent(world, 1);

    const [result] = await push(world.backend, world.anna.device, [thankOp([id!], { businessKey: `danke:${randomUUID()}` })]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' } });
    expect((await rowOf(world, id!)).thankedAt).toBeNull();
  });

  it('eine Nutzlast mit Danke-Zeitpunkt ist ungültig: Den setzt der Server', async () => {
    const world = await coupledWorld();
    const [id] = await sent(world, 1);

    const [result] = await push(world.backend, world.anna.device, [thankOp([id!], { payload: { thankedAt: '2026-01-01T00:00:00.000Z' } })]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' } });
    expect((await rowOf(world, id!)).thankedAt).toBeNull();
  });
});

describe('Autorisierung von thankEncouragements', () => {
  for (const { name, run } of authorizationCases(thankEncouragementsScenario)) it(name, run, 20_000);
});

describe('Aufbewahrung', () => {
  it('setzt Anfeuerungen 30 Tage nach createdAt auf Tombstone; beide Geräte erhalten ihn beim Pull, jüngere bleiben', async () => {
    const world = await coupledWorld();
    const [old] = await sent(world, 1);
    world.clock.advanceBy(DAY);
    const [young] = await sent(world, 1);
    const annaCursor = (await pullAll(world.backend, world.anna.device)).cursor;
    const philippCursor = (await pullAll(world.backend, world.philipp.device)).cursor;

    world.clock.advanceBy(29 * DAY - 1);
    await world.backend.jobs.runDue();
    expect((await rowOf(world, old!)).deletedAt).toBeNull();

    world.clock.advanceBy(DAY + 1);
    await world.backend.jobs.runDue();

    const row = await rowOf(world, old!);
    expect(row.deletedAt?.toISOString()).toBe(world.clock.read().instant);
    expect((await rowOf(world, young!)).deletedAt).toBeNull();
    const [logged] = await world.backend.database.db
      .select()
      .from(changeLog)
      .where(and(eq(changeLog.entityId, old!), eq(changeLog.position, row.serverVersion)));
    expect(logged).toMatchObject({ entityType: 'encouragement', operation: 'delete', couplingId: world.couplingId });
    for (const [device, cursor] of [[world.anna.device, annaCursor], [world.philipp.device, philippCursor]] as const) {
      // Der Push-Zusteller läuft im selben Durchgang und schreibt den Zustellstatus zurück; hier zählt der Tombstone.
      const { changes } = await pullAll(world.backend, device, cursor);
      expect(changes.filter((change) => change.entityType === 'encouragement' && change.type === 'tombstone')).toEqual([
        expect.objectContaining({ type: 'tombstone', entityId: EntityId.parse(old!) }),
      ]);
    }
  });

  it('misst die 30 Tage am createdAt des Absenders, nicht am Eingang: Offline gesendet und 5 Tage später angekommen', async () => {
    const world = await coupledWorld();
    const sentOffline = world.clock.read().instant;
    world.clock.advanceBy(5 * DAY);
    const [late] = await sent(world, 1, sentOffline);

    world.clock.advanceBy(25 * DAY + 1);
    await world.backend.jobs.runDue();

    expect((await rowOf(world, late!)).deletedAt?.toISOString()).toBe(world.clock.read().instant);
  });

  it('ist idempotent: Ein weiterer Lauf ändert nichts mehr', async () => {
    const world = await coupledWorld();
    const [old] = await sent(world, 1);
    world.clock.advanceBy(31 * DAY);
    await world.backend.jobs.runDue();
    const first = await rowOf(world, old!);

    world.clock.advanceBy(DAY);
    await world.backend.jobs.runDue();

    expect(await rowOf(world, old!)).toEqual(first);
    const deletes = await world.backend.database.db
      .select()
      .from(changeLog)
      .where(and(eq(changeLog.entityId, old!), eq(changeLog.operation, 'delete')));
    expect(deletes).toHaveLength(1);
  });
});

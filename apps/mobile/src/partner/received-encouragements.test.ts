/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, ServerVersion, TimeZone } from '@abnehm/contracts/base';
import { thankEncouragementsKey, type EncouragementKey } from '@abnehm/contracts/partner';
import type { OutboxOperation, PushResult } from '@abnehm/contracts/sync';

import type { LocalDatabase } from '../local-db';
import { createLocalDatabases } from '../local-db/local-databases';
import { coupling, couplingMember, encouragement, person } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { personRow } from '../local-db/testing/rows';
import { createSyncRegistry, createSyncWriter, foundationSyncEntities } from '../sync';
import { hasPending, pendingOperations } from '../sync/outbox';
import { encouragementEntity } from './encouragement';
import {
  markPermissionHintDecided,
  readEncouragementEvents,
  readPermissionHintPending,
  readReceivedToday,
  thankEncouragements,
  thankEncouragementsCommand,
} from './received-encouragements';

// Nachweis für #126: erhaltene Anfeuerungen in der App (Spezifikation 5, Abschnitte 2 bis 4) gegen eine echte
// SQLite-Datei mit den Migrationen der App: die neueste unbedankte des lokalen Tags, „Danke“ samt Outbox-Operation,
// die Anfeuern-Ereignisse für „Neu bei euch“ und das Einmal-Flag des Hinweises auf Mitteilungen. Den Server prüft
// apps/backend/test/encouragement-thanks-app.test.ts.

const PHILIPP = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const ANNA = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b02');
const COUPLING = EntityId.parse('5d1c7e3a-2b4f-4a8e-b6c1-3e9f0a7d5c01');
// 14.10. 14:00 Uhr in Berlin.
const start = { instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function setup({ coupled = true }: { coupled?: boolean } = {}) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  cleanups.push(() => {
    databases.lock();
    files.remove();
  });
  const database: LocalDatabase = await databases.open('konto_philipp');
  database.transaction((tx) => {
    const db = sqliteOf(tx);
    db.insert(person).values(personRow(PHILIPP, 'konto_philipp')).run();
    const stamp = { createdAt: start.instant, updatedAt: start.instant, serverVersion: ServerVersion.parse('1') };
    db.insert(coupling).values({ id: COUPLING, personLowId: PHILIPP, personHighId: ANNA, status: coupled ? 'aktiv' : 'archiviert', startedAt: start.instant, endedAt: coupled ? null : start.instant, reactivatedAt: null, ...stamp }).run();
    for (const [personId, displayName] of [[PHILIPP, 'Philipp'], [ANNA, 'Anna']] as const) {
      db.insert(couplingMember).values({ id: randomUUID(), couplingId: COUPLING, couplingStatus: coupled ? 'aktiv' : 'archiviert', personId, role: null, displayName, ...stamp }).run();
    }
  });
  const clock = createTestClock(start);
  const registry = createSyncRegistry([...foundationSyncEntities, encouragementEntity]);
  const writer = createSyncWriter({ registry, clock, newId: () => EntityId.parse(randomUUID()) });
  /** Eine Anfeuerung, wie sie der Pull bringt. */
  const arrive = (from: EntityId, to: EntityId, sentAt: string, messageKey: EncouragementKey = 'stark_heute', thankedAt: string | null = null) => {
    const id = EntityId.parse(randomUUID());
    database.transaction((tx) => {
      sqliteOf(tx).insert(encouragement).values({
        id, couplingId: COUPLING, senderPersonId: from, recipientPersonId: to, messageKey, sentAt: Instant.parse(sentAt),
        localDate: sentAt.slice(0, 10), timeZone: start.timeZone, utcOffsetMinutes: 120, pushStatus: 'zugestellt',
        thankedAt: thankedAt === null ? null : Instant.parse(thankedAt), createdAt: Instant.parse(sentAt), updatedAt: Instant.parse(sentAt),
        deletedAt: null, serverVersion: ServerVersion.parse('2'),
      }).run();
    });
    return id;
  };
  return {
    database,
    clock,
    arrive,
    received: () => database.read((tx) => readReceivedToday(tx, clock.read())),
    thank: () => database.transaction((tx) => thankEncouragements(tx, { writer, clock })),
    events: () => database.read((tx) => readEncouragementEvents(tx)),
    hintPending: () => database.read((tx) => readPermissionHintPending(tx)),
    decideHint: () => database.transaction((tx) => markPermissionHintDecided(tx, clock.read().instant)),
  };
}

const thankedAtOf = (database: LocalDatabase, id: EntityId) =>
  database.read((tx) => sqliteOf(tx).select().from(encouragement).all()).find((row) => row.id === id)?.thankedAt ?? null;
const outbox = (database: LocalDatabase) => database.read((tx) => pendingOperations(tx, 100));

describe('erhaltene Anfeuerung des lokalen Tags', () => {
  it('ist die neueste erhaltene von heute samt Absendername; ohne erhaltene keine', async () => {
    const { arrive, received } = await setup();
    expect(received()).toBeNull();
    const early = arrive(ANNA, PHILIPP, '2026-10-14T06:00:00.000Z', 'du_schaffst_das');
    const late = arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z', 'gemeinsam_fuer_momo');
    // Eigene Anfeuerungen an Anna zählen nicht.
    arrive(PHILIPP, ANNA, '2026-10-14T11:00:00.000Z', 'stolz_auf_dich');

    expect(received()).toEqual({ senderDisplayName: 'Anna', messageKey: 'gemeinsam_fuer_momo', unthankedIds: [early, late].sort() });
  });

  it('zählt nach dem lokalen Tag der empfangenden Person, nicht nach dem des Absenders', async () => {
    const { arrive, received, clock } = await setup();
    // 13.10. 23:30 Uhr in Berlin: gestern.
    arrive(ANNA, PHILIPP, '2026-10-13T21:30:00.000Z');
    expect(received()).toBeNull();
    // Mit dem Wechsel des lokalen Tags verschwindet auch die von heute.
    arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');
    expect(received()).not.toBeNull();
    clock.set(Instant.parse('2026-10-14T22:00:00.000Z'));
    expect(received()).toBeNull();
  });

  it('gilt nur, solange heute eine unbedankte liegt, und nur bei aktiver Kopplung', async () => {
    const thanked = await setup();
    thanked.arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z', 'stark_heute', '2026-10-14T10:00:00.000Z');
    expect(thanked.received()).toBeNull();

    const solo = await setup({ coupled: false });
    solo.arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');
    expect(solo.received()).toBeNull();
  });
});

describe('Danke', () => {
  it('bedankt alle unbedankten erhaltenen Anfeuerungen von heute lokal und merkt thankEncouragements vor', async () => {
    const { database, arrive, thank, received, clock } = await setup();
    const yesterday = arrive(ANNA, PHILIPP, '2026-10-13T09:00:00.000Z');
    const first = arrive(ANNA, PHILIPP, '2026-10-14T06:00:00.000Z');
    const second = arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');
    clock.advanceBy(60_000);

    expect(thank()).toEqual({ type: 'bedankt' });

    const ids = [first, second].sort();
    for (const id of ids) expect(thankedAtOf(database, id)).toBe(clock.read().instant);
    expect(thankedAtOf(database, yesterday)).toBeNull();
    expect(received()).toBeNull();
    expect(outbox(database)).toEqual([
      expect.objectContaining({
        type: 'thankEncouragements',
        businessKey: thankEncouragementsKey(ids),
        payload: { encouragementIds: ids },
      }),
    ]);
    // Bis zur Bestätigung überschreibt ein Pull den lokalen Danke-Zeitpunkt nicht.
    for (const id of ids) expect(database.read((tx) => hasPending(tx, 'encouragement', id))).toBe(true);
  });

  it('ohne unbedankte Anfeuerung von heute bleibt alles, wie es ist', async () => {
    const { database, thank } = await setup();

    expect(thank()).toEqual({ type: 'nichts_offen' });
    expect(outbox(database)).toEqual([]);
  });

  it('lehnt der Server dauerhaft ab, ist die Anfeuerung wieder unbedankt', async () => {
    const { database, arrive, thank } = await setup();
    const id = arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');
    thank();
    const [operation] = outbox(database) as Extract<OutboxOperation, { businessKey: string }>[];
    const rejected: Extract<PushResult, { type: 'permanently_rejected' }> = {
      type: 'permanently_rejected', operationId: operation!.operationId, error: { code: 'forbidden', retryable: false },
      canonical: { type: 'absent', entityType: 'command_result', entityId: operation!.operationId },
    };

    database.transaction((tx) => thankEncouragementsCommand.reconcileRejected(tx, operation!, rejected));

    expect(thankedAtOf(database, id)).toBeNull();
  });
});

describe('Anfeuern-Ereignisse für „Neu bei euch“', () => {
  it('erhaltene und gesendete Anfeuerungen je mit Botschaft, Danke des Partners einmal je Danke-Befehl', async () => {
    const { arrive, events } = await setup();
    const received = arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z', 'gemeinsam_fuer_momo');
    // Zwei Anfeuerungen, für die Anna mit einem Befehl dankte, eine mit einem späteren.
    const sentA = arrive(PHILIPP, ANNA, '2026-10-13T06:00:00.000Z', 'du_schaffst_das', '2026-10-13T08:00:00.000Z');
    const sentB = arrive(PHILIPP, ANNA, '2026-10-13T07:00:00.000Z', 'stark_heute', '2026-10-13T08:00:00.000Z');
    arrive(PHILIPP, ANNA, '2026-10-14T07:00:00.000Z', 'stolz_auf_dich', '2026-10-14T08:00:00.000Z');

    const shown = events();

    expect(shown.partnerDisplayName).toBe('Anna');
    expect(shown.events).toEqual(expect.arrayContaining([
      { type: 'erhalten', id: received, at: '2026-10-14T09:30:00.000Z', messageKey: 'gemeinsam_fuer_momo' },
      { type: 'gesendet', id: sentA, at: '2026-10-13T06:00:00.000Z', messageKey: 'du_schaffst_das' },
      { type: 'gesendet', id: sentB, at: '2026-10-13T07:00:00.000Z', messageKey: 'stark_heute' },
      { type: 'danke', id: 'danke:2026-10-13T08:00:00.000Z', at: '2026-10-13T08:00:00.000Z' },
      { type: 'danke', id: 'danke:2026-10-14T08:00:00.000Z', at: '2026-10-14T08:00:00.000Z' },
    ]));
    expect(shown.events).toHaveLength(6);
  });

  it('ohne aktive Kopplung gibt es keine Ereignisse', async () => {
    const { arrive, events } = await setup({ coupled: false });
    arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');

    expect(events()).toEqual({ partnerDisplayName: null, events: [] });
  });
});

describe('Hinweis auf Mitteilungen', () => {
  it('steht an, sobald eine Anfeuerung lokal erhalten ist, und nach der Entscheidung nie wieder', async () => {
    const { arrive, hintPending, decideHint } = await setup();
    // Eine gesendete ist kein Erhalt.
    arrive(PHILIPP, ANNA, '2026-10-14T07:00:00.000Z');
    expect(hintPending()).toBe(false);
    arrive(ANNA, PHILIPP, '2026-10-14T09:30:00.000Z');
    expect(hintPending()).toBe(true);

    decideHint();

    expect(hintPending()).toBe(false);
    arrive(ANNA, PHILIPP, '2026-10-14T10:30:00.000Z');
    expect(hintPending()).toBe(false);
  });
});

/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, ServerVersion, TimeZone } from '@abnehm/contracts/base';
import { requestUncouplingKey } from '@abnehm/contracts/partner';
import type { PushRequest, PushResult } from '@abnehm/contracts/sync';

import { wirContributionsOf } from '../island/game-service';
import { readIslandStage } from '../island/role-choice';
import type { LocalDatabase } from '../local-db';
import { createLocalDatabases } from '../local-db/local-databases';
import { coupling, couplingMember, outbox, person, sharedAction } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { personRow } from '../local-db/testing/rows';
import { createLocalCommandRegistry, createSyncEngine, createSyncRegistry, createSyncWriter, foundationSyncEntities, type SyncTransport } from '../sync';
import { readCouplingState } from './coupling-state';
import { readPendingUncoupling, requestUncoupling, requestUncouplingCommand, withdrawUncoupling } from './uncoupling';

// Nachweis für #130: Entkoppeln in der App (Spezifikation 5, Abschnitt 5) gegen eine echte SQLite-Datei mit den
// Migrationen der App. `requestUncoupling` legt Aktion `offen` und Outbox-Operation in einer Transaktion an, „Zurückziehen“
// entfernt beide, solange nicht gesendet wird, und das Serverergebnis macht das Gerät solo. Den Server prüft
// apps/backend/test/uncoupling-request-app.test.ts, beide zusammen uncoupling-request-sync-app.test.ts.

const PHILIPP = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const ANNA = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b02');
const COUPLING = EntityId.parse('5d1c7e3a-2b4f-4a8e-b6c1-3e9f0a7d5c01');
const ACTION = EntityId.parse('5d1c7e3a-2b4f-4a8e-b6c1-3e9f0a7d5c02');
const start = { instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

type Push = (request: PushRequest) => Promise<Awaited<ReturnType<SyncTransport['push']>>>;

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
    const status = coupled ? 'aktiv' : 'archiviert';
    db.insert(coupling).values({ id: COUPLING, personLowId: PHILIPP, personHighId: ANNA, status, startedAt: start.instant, endedAt: coupled ? null : start.instant, reactivatedAt: null, ...stamp }).run();
    for (const [personId, displayName] of [[PHILIPP, 'Philipp'], [ANNA, 'Anna']] as const) {
      db.insert(couplingMember).values({ id: randomUUID(), couplingId: COUPLING, couplingStatus: status, personId, role: null, displayName, ...stamp }).run();
    }
  });
  const clock = createTestClock(start);
  const registry = createSyncRegistry(foundationSyncEntities);
  let ids = 0;
  const newId = () => (ids++ === 0 ? ACTION : EntityId.parse(randomUUID()));
  const writer = createSyncWriter({ registry, clock, newId: () => EntityId.parse(randomUUID()) });
  let push: Push = async () => ({ type: 'unavailable' });
  const engine = createSyncEngine({
    database, registry, clock, installationId: EntityId.parse(randomUUID()),
    commands: createLocalCommandRegistry({ database, writer, commands: [requestUncouplingCommand] }),
    transport: {
      push: (request) => push(request),
      async pull() { return { type: 'unavailable' as const }; },
    },
  });
  return {
    database,
    engine,
    request: () => database.transaction((tx) => requestUncoupling(tx, { writer, newId, clock })),
    withdraw: () => database.transaction((tx) => withdrawUncoupling(tx)),
    pending: () => database.read((tx) => readPendingUncoupling(tx)),
    respond: (next: Push) => { push = next; },
    rows: () => database.read((tx) => ({
      actions: sqliteOf(tx).select({ id: sharedAction.id, kind: sharedAction.kind, status: sharedAction.status, serverVersion: sharedAction.serverVersion }).from(sharedAction).all(),
      outbox: sqliteOf(tx).select({ type: outbox.type, businessKey: outbox.businessKey, payload: outbox.payload }).from(outbox).all(),
      coupling: readCouplingState(tx).type,
    })),
  };
}

const record = (entityType: string, entityId: EntityId, serverVersion: string, data: Record<string, unknown>) =>
  ({ type: 'record' as const, entityType, entityId, serverVersion: ServerVersion.parse(serverVersion), data });

/** Was der Server bei Annahme zurückgibt: Aktion und archivierte Kopplung (#107). */
const accepted = (status: 'angenommen' | 'abgelehnt'): Push => async (request) => ({
  type: 'ok',
  body: {
    results: request.operations.map((operation): PushResult => ({
      type: 'applied',
      operationId: operation.operationId,
      canonical: { type: 'absent', entityType: 'command_result', entityId: operation.operationId },
      idMappings: [],
      changes: [
        record('shared_action', ACTION, '10', {
          id: ACTION, couplingId: COUPLING, requesterPersonId: PHILIPP, type: 'entkoppeln', payload: {}, status,
          createdAt: start.instant, decidedAt: start.instant,
        }),
        record('coupling', COUPLING, '11', {
          personLowId: PHILIPP, personHighId: ANNA, status: 'archiviert', startedAt: start.instant, endedAt: start.instant,
          reactivatedAt: null, createdAt: start.instant, updatedAt: start.instant,
        }),
      ],
    })),
  },
});

describe('requestUncoupling in der App', () => {
  it('legt die Aktion `offen` und die Outbox-Operation mit nur der Aktions-ID in einer Transaktion an', async () => {
    const phone = await setup();
    expect(phone.request()).toBe('vorgemerkt');

    expect(phone.rows()).toEqual({
      actions: [{ id: ACTION, kind: 'entkoppeln', status: 'offen', serverVersion: null }],
      outbox: [{ type: 'requestUncoupling', businessKey: requestUncouplingKey(ACTION), payload: { actionId: ACTION } }],
      // Bis der Server annimmt, bleibt die Kopplung: Anna sieht die Daten noch.
      coupling: 'coupled',
    });
    expect(phone.pending()).toEqual({ actionId: ACTION, withdrawable: true });
    expect(phone.request()).toBe('schon_vorgemerkt');
  });

  it('solo gibt es nichts zu beenden', async () => {
    const phone = await setup({ coupled: false });
    expect(phone.request()).toBe('nicht_gekoppelt');
    expect(phone.rows()).toMatchObject({ actions: [], outbox: [] });
  });

  it('erscheint nie als antwortbedürftiger Vorgang in „Wir“', async () => {
    const phone = await setup();
    const before = phone.database.read((tx) => wirContributionsOf(readIslandStage(tx)));
    phone.request();
    expect(phone.database.read((tx) => wirContributionsOf(readIslandStage(tx)))).toEqual(before);
  });

  it('„Zurückziehen“ entfernt Outbox-Operation und lokale Aktion zusammen', async () => {
    const phone = await setup();
    phone.request();

    expect(phone.withdraw()).toBe('zurueckgezogen');
    expect(phone.rows()).toEqual({ actions: [], outbox: [], coupling: 'coupled' });
    expect(phone.pending()).toBeNull();
    expect(phone.withdraw()).toBe('nichts_vorgemerkt');
  });

  it('ohne Netz bleibt die Entkopplung vorgemerkt und zurückziehbar', async () => {
    const phone = await setup();
    phone.request();
    await phone.engine.sync();

    expect(phone.pending()).toEqual({ actionId: ACTION, withdrawable: true });
    expect(phone.withdraw()).toBe('zurueckgezogen');
    expect(phone.rows()).toEqual({ actions: [], outbox: [], coupling: 'coupled' });
  });

  it('läuft die Operation bereits, bleibt sie; es gilt das Serverergebnis, danach ist das Gerät solo', async () => {
    const phone = await setup();
    phone.request();
    let release: () => void = () => {};
    phone.respond((request) => new Promise((resolve) => { release = () => void accepted('angenommen')(request).then(resolve); }));
    const running = phone.engine.sync();
    await new Promise((resolve) => setImmediate(resolve));

    expect(phone.pending()).toEqual({ actionId: ACTION, withdrawable: false });
    expect(phone.withdraw()).toBe('wird_gesendet');
    expect(phone.rows().outbox).toHaveLength(1);

    release();
    await running;
    expect(phone.rows()).toEqual({
      actions: [{ id: ACTION, kind: 'entkoppeln', status: 'angenommen', serverVersion: '10' }],
      outbox: [],
      coupling: 'solo',
    });
    expect(phone.pending()).toBeNull();
  });

  it('hat der Partner schon entkoppelt, übernimmt das Gerät `abgelehnt` und ist ebenfalls solo', async () => {
    const phone = await setup();
    phone.request();
    phone.respond(accepted('abgelehnt'));
    await phone.engine.sync();

    expect(phone.rows()).toEqual({ actions: [{ id: ACTION, kind: 'entkoppeln', status: 'abgelehnt', serverVersion: '10' }], outbox: [], coupling: 'solo' });
  });

  it('eine dauerhafte Ablehnung entfernt die lokale Aktion; die Kopplung bleibt, wie der Server sie kennt', async () => {
    const phone = await setup();
    phone.request();
    phone.respond(async (request) => ({
      type: 'ok',
      body: { results: request.operations.map((operation): PushResult => ({
        type: 'permanently_rejected', operationId: operation.operationId, error: { code: 'forbidden', retryable: false },
        canonical: { type: 'absent', entityType: 'command_result', entityId: operation.operationId },
      })) },
    }));
    await phone.engine.sync();

    expect(phone.rows()).toEqual({ actions: [], outbox: [], coupling: 'coupled' });
  });
});

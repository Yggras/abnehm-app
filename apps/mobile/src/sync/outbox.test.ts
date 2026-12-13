/** @jest-environment node */
import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, TimeZone } from '@abnehm/contracts/base';

import { createLocalDatabases } from '../local-db/local-databases';
import { outbox } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createSyncEngine, type SyncTransport } from './engine';
import { createSyncWriter, pendingCommandState, withdrawCommand } from './outbox';
import { createSyncRegistry } from './registry';

// Zurückziehen eines vorgemerkten Fachbefehls (#130, Spezifikation 5, Abschnitt 5): möglich, solange er nicht gesendet
// wird. Läuft er gerade, gilt das Ergebnis des Servers.

const actionId = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const businessKey = `entkoppeln:${actionId}`;
const clock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });

async function setup() {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const database = await databases.open('konto_a');
  let ids = 0;
  const writer = createSyncWriter({ registry: createSyncRegistry([]), clock, newId: () => EntityId.parse(`0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2c${String(++ids).padStart(2, '0')}`) });
  database.transaction((tx) => writer.command(tx, { type: 'requestUncoupling', businessKey, payload: { actionId }, knownServerVersion: null, affectedRefs: [], referencePaths: [] }));
  let release: (reply: Awaited<ReturnType<SyncTransport['push']>>) => void = () => {};
  const transport: SyncTransport = {
    push: () => new Promise((resolve) => { release = resolve; }),
    async pull() { return { type: 'unavailable' as const }; },
  };
  const engine = createSyncEngine({ database, registry: createSyncRegistry([]), clock, transport, installationId: actionId });
  const cleanup = () => { databases.lock(); files.remove(); };
  return { database, engine, release: (reply: Awaited<ReturnType<SyncTransport['push']>>) => release(reply), cleanup };
}

const operations = (database: Awaited<ReturnType<typeof setup>>['database']) => database.read((tx) => sqliteOf(tx).select().from(outbox).all());

it('zieht einen wartenden Fachbefehl zurück und entfernt seine Operation', async () => {
  const { database, cleanup } = await setup();
  try {
    expect(database.read((tx) => pendingCommandState(tx, 'requestUncoupling', businessKey))).toBe('vorgemerkt');
    expect(database.transaction((tx) => withdrawCommand(tx, 'requestUncoupling', businessKey))).toBe('vorgemerkt');
    expect(operations(database)).toEqual([]);
    expect(database.read((tx) => pendingCommandState(tx, 'requestUncoupling', businessKey))).toBeNull();
    expect(database.transaction((tx) => withdrawCommand(tx, 'requestUncoupling', businessKey))).toBeNull();
  } finally {
    cleanup();
  }
});

it('lässt einen Fachbefehl stehen, solange er gesendet wird; nach gescheitertem Versuch ist er wieder zurückziehbar', async () => {
  const { database, engine, release, cleanup } = await setup();
  try {
    const running = engine.sync();
    await new Promise((resolve) => setImmediate(resolve));

    expect(database.read((tx) => pendingCommandState(tx, 'requestUncoupling', businessKey))).toBe('wird_gesendet');
    expect(database.transaction((tx) => withdrawCommand(tx, 'requestUncoupling', businessKey))).toBe('wird_gesendet');
    expect(operations(database)).toHaveLength(1);

    // Ohne Netz scheitert der Versuch; die Operation wartet wieder auf den nächsten Push.
    release({ type: 'unavailable' });
    await running;
    expect(database.read((tx) => pendingCommandState(tx, 'requestUncoupling', businessKey))).toBe('vorgemerkt');
    expect(database.transaction((tx) => withdrawCommand(tx, 'requestUncoupling', businessKey))).toBe('vorgemerkt');
    expect(operations(database)).toEqual([]);
  } finally {
    cleanup();
  }
});

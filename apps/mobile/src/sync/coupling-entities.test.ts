/**
 * @jest-environment node
 */
import { randomUUID } from 'node:crypto';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, ServerVersion, TimeZone, type SyncCursor } from '@abnehm/contracts/base';
import type { IslandRole } from '@abnehm/contracts/island';
import type { CanonicalChange } from '@abnehm/contracts/sync';

import { createLocalDatabases } from '../local-db/local-databases';
import { couplingMember, person } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { personRow } from '../local-db/testing/rows';
import { createSyncEngine, createSyncRegistry, foundationSyncEntities, type SyncTransport } from '.';

// Mitglieder einer Kopplung im Pull (#196) über die echte Sync-Engine auf echtem SQLite; der Test gibt die
// Pull-Seiten vor. Je Kopplung ist eine Rolle eindeutig, lokal wie in Postgres (`coupling_member_role_uq`). Ein
// Rollentausch kommt als zwei Mitglieder, jedes an der Stelle seiner letzten Änderung, womöglich auf zwei Seiten.
// Den Tausch zwischen zwei Geräten und dem Server prüft apps/backend/test/role-swap-app.test.ts.

const PHILIPP = EntityId.parse('00000000-0000-4000-8000-0000000000b1');
const ANNA = EntityId.parse('00000000-0000-4000-8000-0000000000a1');
const COUPLING = EntityId.parse('00000000-0000-4000-8000-0000000000c1');
const PHILIPP_MEMBER = '00000000-0000-4000-8000-0000000000f1';
const ANNA_MEMBER = '00000000-0000-4000-8000-0000000000f2';
const at = Instant.parse('2026-10-14T12:00:00.000Z');

let version = 0;
const next = () => ServerVersion.parse(String(++version));

function record(entityType: string, entityId: string, data: object, serverVersion = next()): CanonicalChange {
  return { type: 'record', entityType, entityId: EntityId.parse(entityId), serverVersion, data: data as Record<string, unknown> };
}

const couplingRecord = () =>
  record('coupling', COUPLING, { personLowId: ANNA, personHighId: PHILIPP, status: 'aktiv', startedAt: at, endedAt: null, reactivatedAt: null, createdAt: at, updatedAt: at });

const philippAs = (role: IslandRole | null, serverVersion?: ServerVersion) =>
  record('coupling_member', PHILIPP_MEMBER, { couplingId: COUPLING, personId: PHILIPP, role, displayName: 'Philipp', createdAt: at, updatedAt: at }, serverVersion);
const annaAs = (role: IslandRole | null, serverVersion?: ServerVersion) =>
  record('coupling_member', ANNA_MEMBER, { couplingId: COUPLING, personId: ANNA, role, displayName: 'Anna', createdAt: at, updatedAt: at }, serverVersion);

async function setup() {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const database = await databases.open('konto_philipp');
  database.transaction((tx) => sqliteOf(tx).insert(person).values(personRow(PHILIPP, 'konto_philipp')).run());
  const pages: CanonicalChange[][] = [];
  const transport: SyncTransport = {
    push: async () => ({ type: 'unavailable' }),
    pull: async () => ({ type: 'ok', body: { changes: pages.shift() ?? [], next: { type: 'complete', cursor: String(version) as SyncCursor } } }),
  };
  const engine = createSyncEngine({ database, registry: createSyncRegistry(foundationSyncEntities), transport,
    clock: createTestClock({ instant: at, timeZone: TimeZone.parse('Europe/Berlin') }), installationId: EntityId.parse(randomUUID()) });
  return {
    async pull(changes: CanonicalChange[]) {
      pages.push(changes);
      expect(await engine.sync()).toMatchObject({ pull: 'done' });
    },
    roles: () =>
      Object.fromEntries(
        database.read((tx) => sqliteOf(tx).select({ personId: couplingMember.personId, role: couplingMember.role }).from(couplingMember).all()).map((row) => [row.personId, row.role]),
      ),
    cleanup() {
      databases.lock();
      files.remove();
    },
  };
}

let context: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  version = 0;
  context = await setup();
  // Geschlüpft: Philipp hat Bauen, Anna Natur.
  await context.pull([couplingRecord(), philippAs('bauen'), annaAs('natur')]);
});
afterEach(() => context.cleanup());

describe('Mitglieder einer Kopplung im Pull', () => {
  it('Rollentausch auf zwei Seiten: Das erste Mitglied übernimmt die Rolle, das andere vorläufig die frei gewordene', async () => {
    await context.pull([annaAs('bauen')]);
    expect(context.roles()).toEqual({ [PHILIPP]: 'natur', [ANNA]: 'bauen' });

    await context.pull([philippAs('natur')]);
    expect(context.roles()).toEqual({ [PHILIPP]: 'natur', [ANNA]: 'bauen' });
  });

  it('Rollentausch auf einer Seite', async () => {
    await context.pull([annaAs('bauen'), philippAs('natur')]);

    expect(context.roles()).toEqual({ [PHILIPP]: 'natur', [ANNA]: 'bauen' });
  });

  it('ein veralteter Stand eines Mitglieds ändert keine Rolle, auch nicht die des anderen', async () => {
    await context.pull([annaAs('bauen'), philippAs('natur')]);

    await context.pull([annaAs('natur', ServerVersion.parse('2'))]);

    expect(context.roles()).toEqual({ [PHILIPP]: 'natur', [ANNA]: 'bauen' });
  });
});

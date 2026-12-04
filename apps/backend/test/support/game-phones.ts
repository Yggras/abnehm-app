import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterEach, expect } from 'vitest';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, LocalDate } from '@abnehm/contracts/base';
import type { ContributionState } from '@abnehm/contracts/contribution';
import { MomoCharacterState } from '@abnehm/contracts/today';
import type { PlanReader } from '@abnehm/contracts/ports';
import { WirContributionsState, type WirContribution } from '@abnehm/contracts/wir';

import { createDailyGoalPersistence, createDailyGoalRegistry, dailyGoalCommands, dailyGoalCompletionEntity } from '../../../mobile/src/daily-goals/index.ts';
import { insertDailyGoalForTest } from '../../../mobile/src/daily-goals/testing/persisted.ts';
import { createTestFactsStore, testBausteinEvaluators, testCheckInEvaluators } from '../../../mobile/src/daily-goals/testing/test-evaluators.ts';
import { energyBookingEntity } from '../../../mobile/src/energy/index.ts';
import { challengeLocalCommands, challengeSyncEntities } from '../../../mobile/src/island/challenges.ts';
import { islandEventCommands } from '../../../mobile/src/island/island-events.ts';
import { momoWardrobeCommands } from '../../../mobile/src/island/momo-wardrobe.ts';
import { communityProjectCommands } from '../../../mobile/src/island/community-project.ts';
import { islandObjectCommands } from '../../../mobile/src/island/object-commands.ts';
import { createGameService, type GameService } from '../../../mobile/src/island/game-service.ts';
import { islandSyncEntities } from '../../../mobile/src/island/island-entities.ts';
import type { IslandStage } from '../../../mobile/src/island/role-choice.ts';
import type { ChallengeResult, ChallengeStage } from '../../../mobile/src/island/challenges.ts';
import { sharedActionCommands } from '../../../mobile/src/island/shared-action-commands.ts';
import { quietGameDependencies } from '../../../mobile/src/island/testing/quiet-game.ts';
import { createLocalDatabases } from '../../../mobile/src/local-db/local-databases.ts';
import { islandField, sharedAction as localAction } from '../../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../../mobile/src/local-db/sqlite.ts';
import { createBetterSqliteFiles } from '../../../mobile/src/local-db/testing/better-sqlite.ts';
import type { TodayState } from '../../../mobile/src/shell/today-registry.ts';
import {
  createHttpSyncTransport,
  createLocalCommandRegistry,
  createSyncEngine,
  createSyncRegistry,
  createSyncWriter,
  foundationLocalCommands,
  foundationSyncEntities,
} from '../../../mobile/src/sync/index.ts';
import { pendingOperations } from '../../../mobile/src/sync/outbox.ts';
import type { ReaderPort } from '../../src/partner-projections/projector.ts';
import { createTestBackend, testBaseUrl, type TestBackend } from './app.ts';
import type { Device } from './auth-client.ts';
import { personWithSession } from './authorization.ts';
import { coupleByInvitation, worldStart } from './coupled-world.ts';
import { earnEnergy } from './building.ts';
import { everyDay, testWeeklyPlans } from './challenges.ts';
import { snapshotOf, type ServerDailyGoal } from './daily-goals.ts';

// Geräte mit dem Spieldienst der App (#180, #184, #191): Engine, Outbox und Adapter auf echtem SQLite
// (better-sqlite3) gegen die echte Hono-App mit Postgres, wie im Composition Root
// (`src/session/device-session.ts`) mit den Inselinhalten, Erfüllungen und Buchungen im Sync. „Heute“ und
// „Wir“ folgen den lokalen Daten.

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

export type GamePhone = Awaited<ReturnType<typeof gamePhone>>;

export async function gamePhone(backend: TestBackend, accountId: string, device: Device, { planReader = testWeeklyPlans(everyDay).reader }: { planReader?: PlanReader } = {}) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  cleanups.push(() => {
    databases.lock();
    files.remove();
  });
  const database = await databases.open(accountId);
  const clock = createTestClock(worldStart);
  const newId = () => EntityId.parse(randomUUID());
  // Erfüllungen und Buchungen bringen die Energie fürs Bauen (#191).
  const registry = createSyncRegistry([...foundationSyncEntities, ...islandSyncEntities, ...challengeSyncEntities, dailyGoalCompletionEntity, energyBookingEntity]);
  const writer = createSyncWriter({ registry, clock, newId });
  let online = true;
  let dropNextPushResponse = false;
  const engine = createSyncEngine({
    database,
    registry,
    transport: createHttpSyncTransport({
      baseUrl: testBaseUrl,
      fetch: async (input, init) => {
        if (!online) throw new TypeError('Netzwerk nicht erreichbar');
        const headers = new Headers(init?.headers);
        headers.set('authorization', `Bearer ${device.token ?? ''}`);
        headers.set('x-forwarded-for', device.ip);
        const response = await backend.app.request(String(input), { ...init, headers });
        // Der Server hat verarbeitet, die Antwort geht unterwegs verloren.
        if (dropNextPushResponse && String(input).endsWith('/v1/sync/push')) {
          dropNextPushResponse = false;
          throw new TypeError('Antwort verloren');
        }
        return response;
      },
    }),
    clock,
    installationId: newId(),
    commands: createLocalCommandRegistry({
      database,
      writer,
      commands: [...foundationLocalCommands, ...dailyGoalCommands, ...sharedActionCommands, ...challengeLocalCommands, ...islandObjectCommands, ...communityProjectCommands, ...islandEventCommands, ...momoWardrobeCommands],
    }),
  });
  const game: GameService = createGameService({ database, writer, clock, newId, ...quietGameDependencies, planReader });
  // Persistenzdienst (#105) mit den Test-Evaluatoren aus #104: Eine Eingabe auf dem Gerät erfüllt ein Tagesziel lokal (#211).
  const facts = createTestFactsStore();
  const persistence = createDailyGoalPersistence({
    registry: createDailyGoalRegistry({ bausteine: Object.values(testBausteinEvaluators(facts.read)), checkIns: Object.values(testCheckInEvaluators(facts.read)) }),
    clock,
    writer,
    dispatcher: { deliver: async () => {} },
  });
  const latest = <T,>(subscribe: (listener: (value: T) => void) => () => void) => {
    let value: T | undefined;
    cleanups.push(subscribe((next) => (value = next)));
    return () => value as T;
  };
  return {
    game,
    database,
    clock,
    stage: latest<IslandStage>((listener) => game.observeStage(listener)),
    challenges: latest<ChallengeStage>((listener) => game.observeChallenges(listener)),
    history: latest<readonly ChallengeResult[]>((listener) => game.observeChallengeHistory(listener)),
    character: latest<TodayState<'momo.character'>>((listener) => game.momoCharacter.subscribe((state) => listener(MomoCharacterState.parse(state)))),
    wir: latest<ContributionState<WirContribution[]>>((listener) => game.wirContributions.subscribe((state) => listener(WirContributionsState.parse(state)))),
    offline: () => (online = false),
    online: () => (online = true),
    /**
     * Dieselben Tagesziele wie auf dem Server, wie sie `materializeDailyGoals` (Spezifikation 1) brächte;
     * ihre Erfüllungen und Gutschriften kommen dann per Pull.
     */
    materialize(goals: readonly ServerDailyGoal[]) {
      const dayEnd = (localDate: string) => new Date(Date.parse(`${localDate}T00:00:00.000Z`) + 22 * 3_600_000);
      database.transaction((tx) => goals.forEach((goal) => insertDailyGoalForTest(tx, goal.id, snapshotOf(goal, dayEnd(goal.localDate)))));
    },
    /**
     * Die Person trinkt an einem Tag genug: Das Gerät wertet den Tag aus und erfüllt ein materialisiertes
     * Wasserziel lokal, samt Gutschrift in der Outbox, wie nach einer Eingabe auf „Heute“.
     */
    drink(personId: string, localDate: string) {
      facts.set(EntityId.parse(personId), LocalDate.parse(localDate), { countedMl: 5_000 });
      database.transaction((tx) => persistence.reevaluateDailyGoals(tx, EntityId.parse(personId), [LocalDate.parse(localDate)], 'eingabe'));
    },
    /** Der nächste Push erreicht den Server, seine Antwort aber nicht das Gerät. */
    dropNextPushResponse: () => (dropNextPushResponse = true),
    /** Ein Sync, dessen Push vorübergehend scheitert. */
    async syncWithFailedPush() {
      expect(await engine.sync()).toMatchObject({ push: 'unavailable' });
    },
    async sync() {
      expect(await engine.sync()).toEqual({ push: expect.stringMatching(/^(done|nothing_to_do)$/), pull: 'done' });
    },
    outbox: () => database.read((tx) => pendingOperations(tx, 100)),
    openRoleChoices: () =>
      database.read((tx) => sqliteOf(tx).select().from(localAction).all().filter((row) => row.kind === 'rollenwahl' && row.status === 'offen')),
  };
}

/** Der offene Vorschlag, den ein Gerät gerade zeigt. */
export function proposalOn(phone: GamePhone) {
  const stage = phone.stage();
  if (stage.type !== 'rollenwahl' || stage.proposal === null) throw new Error(`Kein offener Vorschlag: ${JSON.stringify(stage)}`);
  return stage.proposal;
}

/**
 * Philipp und Anna mit je einem Gerät, noch ungekoppelt und auf dem Stand des Servers. Tests der
 * Challenge-Anteile (#210) geben dem Server einen `PlanReader`-Fake und den Geräten eigene Wochenpläne.
 */
export async function gamePhones({ planReader, phonePlanReader, syncPullPageSize }: { planReader?: ReaderPort<PlanReader>; phonePlanReader?: PlanReader; syncPullPageSize?: number } = {}) {
  const clock = createTestClock(worldStart);
  const backend = await createTestBackend({ clock, ...(planReader !== undefined && { planReader }), ...(syncPullPageSize !== undefined && { syncPullPageSize }) });
  const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  const philippsPhone = await gamePhone(backend, philipp.accountId, philipp.device, { planReader: phonePlanReader });
  const annasPhone = await gamePhone(backend, anna.accountId, anna.device, { planReader: phonePlanReader });
  await philippsPhone.sync();
  await annasPhone.sync();
  return { backend, clock, philipp, anna, philippsPhone, annasPhone };
}

/** Anna hat Natur vorgeschlagen, Philipp hat angenommen: Momo ist geschlüpft, beide Geräte sind auf dem Stand. */
export async function hatchedPhones(options: Parameters<typeof gamePhones>[0] = {}) {
  const world = await gamePhones(options);
  await coupleByInvitation(world.backend, world.philipp.device, world.anna.device);
  await world.annasPhone.sync();
  world.annasPhone.game.proposeRoles('natur');
  await world.annasPhone.sync();
  await world.philippsPhone.sync();
  world.philippsPhone.game.acceptRoles(proposalOn(world.philippsPhone).actionId);
  await world.philippsPhone.sync();
  await world.annasPhone.sync();
  return world;
}

/** Philipp verdient auf dem Server Energie; seine Geräte kennen die Tagesziele und holen die Gutschriften. */
export async function energize(world: Awaited<ReturnType<typeof gamePhones>>, localDates: readonly string[], phones: readonly GamePhone[] = [world.philippsPhone]) {
  const goals = await earnEnergy(world.backend, world.philipp, localDates);
  for (const phone of phones) {
    phone.materialize(goals);
    await phone.sync();
  }
}

export function islandOf(phone: GamePhone) {
  const stage = phone.stage();
  if (stage.type !== 'geschluepft' || stage.island === null) throw new Error(`Nicht geschlüpft: ${JSON.stringify(stage)}`);
  return stage.island;
}

export const fieldOn = (phone: GamePhone, key: string) =>
  EntityId.parse(phone.database.read((tx) => sqliteOf(tx).select().from(islandField).where(eq(islandField.fieldKey, key)).get())!.id);

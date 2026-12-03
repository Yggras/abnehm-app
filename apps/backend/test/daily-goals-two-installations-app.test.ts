import { randomUUID } from 'node:crypto';

import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { dailyGoalId } from '@abnehm/contracts/daily-goals';

import { fakeWeightRecorder } from '../../mobile/src/area-ports/testing/fakes.ts';
import {
  createDailyGoalPersistence,
  createDailyGoalRegistry,
  createDaysChangedDispatcher,
  dailyGoalCommands,
  dailyGoalCompletionEntity,
  type DaysChanged,
} from '../../mobile/src/daily-goals/index.ts';
import { createTestFactsStore, testBausteinEvaluators, testCheckInEvaluators, type TestDayFacts } from '../../mobile/src/daily-goals/testing/test-evaluators.ts';
import { energyBookingEntity } from '../../mobile/src/energy/index.ts';
import { createLocalDatabases } from '../../mobile/src/local-db/local-databases.ts';
import { dailyGoal as localGoal, dailyGoalCompletion as localCompletion, energyBooking as localBooking } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { createBetterSqliteFiles } from '../../mobile/src/local-db/testing/better-sqlite.ts';
import { createPlan, dailyGoalEntity, goalVersionEntity, planCommands, weeklyPlanVersionEntity, type InitialPlanDraft } from '../../mobile/src/plan/index.ts';
import {
  createHttpSyncTransport,
  createLocalCommandRegistry,
  createSyncEngine,
  createSyncRegistry,
  createSyncWriter,
  foundationLocalCommands,
  foundationSyncEntities,
} from '../../mobile/src/sync/index.ts';
import { pendingOperations } from '../../mobile/src/sync/outbox.ts';
import { dailyGoal, dailyGoalCompletion, energyBooking } from '../src/db/schema/index.ts';
import { createTestBackend, testBaseUrl, type TestBackend } from './support/app.ts';
import { defaultPassword, newDevice, signIn, type Device } from './support/auth-client.ts';
import { personWithSession } from './support/authorization.ts';
import { insertDailyGoals } from './support/daily-goals.ts';

// Nachweis für #133: Zwei Installationen derselben Person legen offline denselben Tag an. Der Server
// behält die zuerst angenommene Fassung; das zweite Gerät erhält sie als Duplikat, ersetzt seine lokalen
// Tagesziele in derselben Transaktion und wertet den Tag neu aus. Erfüllungen bleiben gültig, weil beide
// Geräte dieselben deterministischen IDs vergeben. Plan-Modul, Persistenzdienst mit den Test-Evaluatoren
// aus #104, Outbox und Engine laufen auf echtem SQLite (better-sqlite3), der Server auf Postgres.

const berlin = TimeZone.parse('Europe/Berlin');
const lisbon = TimeZone.parse('Europe/Lisbon');
const day = (value: string) => LocalDate.parse(value);
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Referenzfall der Recherche; Sport Di/Do/Sa, Wiegen montags. */
const draft: InitialPlanDraft = {
  startWeightEntryId: EntityId.parse('1f3e5d7c-9b8a-4c6e-8f2d-1e3c5a7b9d01'),
  calculationSex: 'weiblich',
  birthDate: day('1991-03-02'),
  heightCm: 168,
  weightG: 80_000,
  activityLevel: 'wenig_aktiv',
  pregnantOrBreastfeeding: false,
  knownEatingDisorder: false,
  goalWeightG: 76_000,
  pace: 'entspannt',
  manualBudgetKcal: null,
  waterTargetMl: null,
  weeklySportTargetMinutes: null,
  sportDays: ['dienstag', 'donnerstag', 'samstag'],
  weighDay: 'montag',
};

/** Eine Installation, wie der Composition Root sie zusammensetzt: Sync, Persistenzdienst samt Haken und Plan-Modul. */
async function phone(backend: TestBackend, accountId: string, device: Device, clock: TestClock) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  cleanups.push(() => {
    databases.lock();
    files.remove();
  });
  const database = await databases.open(accountId);
  const newId = () => EntityId.parse(randomUUID());
  const facts = createTestFactsStore();
  const registry = createSyncRegistry([...foundationSyncEntities, goalVersionEntity, weeklyPlanVersionEntity, dailyGoalEntity, dailyGoalCompletionEntity, energyBookingEntity]);
  const writer = createSyncWriter({ registry, clock, newId });
  const signals: DaysChanged[] = [];
  const dispatcher = createDaysChangedDispatcher({ database, observers: [(signal) => void signals.push(signal)], onError: (error) => { throw error; } });
  const persistence = createDailyGoalPersistence({
    registry: createDailyGoalRegistry({ bausteine: Object.values(testBausteinEvaluators(facts.read)), checkIns: Object.values(testCheckInEvaluators(facts.read)) }),
    clock,
    writer,
    dispatcher,
  });
  const weightRecorder = fakeWeightRecorder((measuredAt) => createTestClock({ instant: measuredAt, timeZone: clock.read().timeZone }).read().localDate);
  const plan = createPlan({ database, clock, writer, persistence, weightRecorder, newId });
  persistence.registerMissingDaysHook(plan.materializeMissingDays);
  const transport = createHttpSyncTransport({
    baseUrl: testBaseUrl,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${device.token ?? ''}`);
      headers.set('x-forwarded-for', device.ip);
      return backend.app.request(String(input), { ...init, headers });
    },
  });
  const commands = createLocalCommandRegistry({ database, writer, commands: [...foundationLocalCommands, ...dailyGoalCommands, ...planCommands] });
  const engine = createSyncEngine({ database, registry, transport, clock, installationId: newId(), onCanonicalChanges: persistence.onCanonicalChanges, commands });
  return {
    plan,
    signals,
    async sync() {
      expect(await engine.sync()).toEqual({ push: expect.stringMatching(/^(done|nothing_to_do)$/), pull: 'done' });
      await dispatcher.deliver();
    },
    /** Eine Eingabe auf „Heute“: Fakten des Tags ändern und ihn auswerten. */
    enter(personId: EntityId, localDate: LocalDate, next: Partial<TestDayFacts>) {
      facts.set(personId, localDate, next);
      database.transaction((tx) => persistence.reevaluateDailyGoals(tx, personId, [localDate], 'eingabe'));
    },
    goals: (localDate: string) => database.read((tx) => sqliteOf(tx).select().from(localGoal).orderBy(asc(localGoal.slot)).all()
      .filter((goal) => goal.localDate === localDate)),
    completions: (localDate: string) => database.read((tx) => sqliteOf(tx).select().from(localCompletion).orderBy(asc(localCompletion.slot)).all()
      .filter((completion) => completion.localDate === localDate)),
    bookings: () => database.read((tx) => sqliteOf(tx).select({ bookingKey: localBooking.bookingKey, serverVersion: localBooking.serverVersion }).from(localBooking).all()),
    pending: () => database.read((tx) => pendingOperations(tx, 100)),
  };
}

/**
 * Anna mit Erstplan seit Mittwoch, 14.10.2026, auf dem iPhone (Berlin) und dem iPad. Beide haben
 * synchronisiert; danach ist Donnerstag, und das iPad ist in Lissabon.
 */
async function setup() {
  const backend = await createTestBackend();
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  const ipadDevice = (await signIn(backend, 'anna@example.test', defaultPassword, newDevice())).device;
  const iphoneClock = createTestClock({ instant: Instant.parse('2026-10-14T10:00:00.000Z'), timeZone: berlin });
  const ipadClock = createTestClock({ instant: Instant.parse('2026-10-14T10:00:00.000Z'), timeZone: berlin });
  const iphone = await phone(backend, anna.accountId, anna.device, iphoneClock);
  const ipad = await phone(backend, anna.accountId, ipadDevice, ipadClock);
  await iphone.sync();
  await ipad.sync();
  await iphone.plan.saveInitialPlan(draft);
  await iphone.sync();
  await ipad.sync();
  const personId = EntityId.parse(anna.personId);
  const thursday = () => {
    iphoneClock.set(Instant.parse('2026-10-15T08:00:00.000Z'));
    ipadClock.set(Instant.parse('2026-10-15T09:00:00.000Z'));
    ipadClock.setTimeZone(lisbon);
  };
  const server = {
    goals: () => backend.database.db.select().from(dailyGoal).orderBy(asc(dailyGoal.localDate), asc(dailyGoal.slot)),
    completions: () => backend.database.db.select().from(dailyGoalCompletion),
    bookings: () => backend.database.db.select().from(energyBooking),
  };
  return { backend, personId, iphone, ipad, thursday, server };
}

describe('Zwei Installationen legen denselben Tag an', () => {
  it('das zweite Gerät übernimmt die zuerst angenommene Fassung und wertet neu aus; seine Erfüllung bleibt gültig', async () => {
    const { personId, iphone, ipad, thursday, server } = await setup();
    thursday();
    iphone.plan.ensureDailyGoals();
    ipad.plan.ensureDailyGoals();
    // Beide trinken offline genug: Das Wasserziel (Platz 2) ist auf beiden Geräten erfüllt.
    iphone.enter(personId, day('2026-10-15'), { countedMl: 1_500 });
    ipad.enter(personId, day('2026-10-15'), { countedMl: 1_500 });
    expect(ipad.goals('2026-10-15').map((goal) => goal.timeZone)).toEqual(Array(3).fill('Europe/Lisbon'));
    await iphone.sync();

    ipad.signals.splice(0);
    await ipad.sync();

    // Das iPad hält jetzt genau die Fassung des iPhones: Berliner Zone und Tagesende, Serverversion gesetzt.
    const canonical = (await server.goals()).filter((goal) => goal.localDate === '2026-10-15');
    expect(ipad.goals('2026-10-15').map((goal) => [goal.id, goal.timeZone, goal.dayEndsAt, goal.snapshot, goal.serverVersion])).toEqual(
      canonical.map((goal) => [goal.id, 'Europe/Berlin', '2026-10-15T22:00:00.000Z', goal.snapshot, goal.serverVersion.toString()]),
    );
    // Der Tag ging an den Persistenzdienst; die Erfüllung zeigt auf dasselbe Tagesziel und ist bestätigt.
    expect(ipad.signals).toContainEqual(expect.objectContaining({ personId, localDates: expect.arrayContaining(['2026-10-15']) }));
    expect(ipad.completions('2026-10-15')).toEqual([
      expect.objectContaining({ dailyGoalId: dailyGoalId(personId, day('2026-10-15'), 2), baustein: 'wasserziel', serverVersion: expect.any(String) }),
    ]);
    expect(ipad.pending()).toEqual([]);
    // Auf dem Server gibt es den Tag nur einmal, mit einer Erfüllung und einer Gutschrift.
    expect(canonical).toHaveLength(3);
    expect((await server.completions()).filter((completion) => completion.localDate === '2026-10-15')).toHaveLength(1);
    expect((await server.bookings()).filter((booking) => booking.localDate === '2026-10-15').map((booking) => booking.amount)).toEqual([1]);
  });

  it('mit einem anderen Wochenplan: Abweichende Plätze weichen samt unbestätigter Erfüllung, die Auswertung legt sie für die kanonische Fassung neu an', async () => {
    const { personId, iphone, ipad, thursday, server } = await setup();
    // Das iPhone stellt den Donnerstag ab morgen um; das iPad erfährt davon erst nach seinem Sync.
    expect(iphone.plan.changeWeeklyPlan({
      montag: ['ernaehrung_erfasst', 'wasserziel', 'gewogen'],
      dienstag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'],
      mittwoch: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
      donnerstag: ['ernaehrung_erfasst', 'gewogen', 'wasserziel'],
      freitag: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
      samstag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'],
      sonntag: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'],
    })).toMatchObject({ type: 'gespeichert' });
    await iphone.sync();
    thursday();
    iphone.plan.ensureDailyGoals();
    ipad.plan.ensureDailyGoals();
    expect(ipad.goals('2026-10-15').map((goal) => goal.baustein)).toEqual(['ernaehrung_erfasst', 'wasserziel', 'sporteinheit']);
    // Auf dem iPad erfüllt das Trinken Platz 2, der dort noch „Wasserziel“ ist.
    ipad.enter(personId, day('2026-10-15'), { countedMl: 1_500 });
    expect(ipad.completions('2026-10-15').map((completion) => [completion.slot, completion.baustein])).toEqual([[2, 'wasserziel']]);
    await iphone.sync();

    await ipad.sync();

    expect(ipad.goals('2026-10-15').map((goal) => [goal.slot, goal.baustein, goal.serverVersion !== null])).toEqual([
      [1, 'ernaehrung_erfasst', true],
      [2, 'gewogen', true],
      [3, 'wasserziel', true],
    ]);
    // Die Erfüllung gilt jetzt für Platz 3; der Server hat sie angenommen und den alten Platz 2 abgelehnt.
    expect(ipad.completions('2026-10-15').map((completion) => [completion.slot, completion.baustein, completion.serverVersion !== null])).toEqual([[3, 'wasserziel', true]]);
    expect(ipad.pending()).toEqual([]);
    expect((await server.completions()).map((completion) => [completion.localDate, completion.slot, completion.baustein])).toEqual([['2026-10-15', 3, 'wasserziel']]);
    expect((await server.goals()).filter((goal) => goal.localDate === '2026-10-15').map((goal) => goal.baustein)).toEqual(['ernaehrung_erfasst', 'gewogen', 'wasserziel']);
  });

  it('liegen auf dem Server schon Tagesziele mit anderen IDs (Seeds), ersetzen sie die des Geräts', async () => {
    const { backend, personId, ipad, thursday, server } = await setup();
    thursday();
    const seeded = await insertDailyGoals(backend, personId, '2026-10-15', { bausteine: ['gewogen', 'wasserziel', 'sporteinheit'] });
    ipad.plan.ensureDailyGoals();
    expect(ipad.goals('2026-10-15').map((goal) => goal.id)).toEqual([1, 2, 3].map((slot) => dailyGoalId(personId, day('2026-10-15'), slot as 1 | 2 | 3)));

    await ipad.sync();

    expect(ipad.goals('2026-10-15').map((goal) => [goal.id, goal.baustein])).toEqual(seeded.map((goal) => [goal.id, goal.baustein]));
    expect((await server.goals()).filter((goal) => goal.localDate === '2026-10-15').map((goal) => goal.id)).toEqual(seeded.map((goal) => goal.id));
    expect(ipad.pending()).toEqual([]);
  });
});

import { asc, eq } from 'drizzle-orm';

import { readingOf, type Clock } from '@abnehm/clock';
import { EntityId, LocalDate, SyncCursor } from '@abnehm/contracts/base';
import type { WeightRecorder } from '@abnehm/contracts/ports';
import type { SeedKey, SeedManifest } from '@abnehm/contracts/seeds';

import { fakeWeightRecorder } from '../../area-ports/testing/fakes';
import type { StoredSession } from '../../auth/app-auth';
import { createDailyGoalPersistence, createDailyGoalRegistry, createDaysChangedDispatcher, dailyGoalCompletionEntity } from '../../daily-goals';
import { energyBookingEntity } from '../../energy';
import type { DeviceMemory, LocalDatabase } from '../../local-db';
import { createLocalDatabases } from '../../local-db/local-databases';
import { readOwnPerson } from '../../local-db/person-header';
import * as schema from '../../local-db/schema';
import { sqliteOf } from '../../local-db/sqlite';
import { createBetterSqliteFiles } from '../../local-db/testing/better-sqlite';
import { createAppSession } from '../../session/app-session';
import { followSessionGate } from '../../session/session-gate';
import { createPlan, goalVersionEntity, weeklyPlanVersionEntity } from '../../plan';
import {
  createSyncRegistry,
  createSyncWriter,
  foundationSyncEntities,
  readLastPullAt,
  restoreSyncState,
  unsecuredOperationCount,
  type SyncCycleResult,
} from '../../sync';
import { pendingOperations } from '../../sync/outbox';
import { createLogout, syncBeforeLogout, type LogoutRecord } from '../../logout';
import { followOwnDisplayName, type AccountPorts } from '../../settings';
// Der Fehler-Adapter aus #112 schaltet den Transport ab, wie in den Test-Artefakten der App.
import { createFaultController, faultyFetch } from '../../test-capabilities/faults';
import { seedLocalDatabase } from '../../test-capabilities/seed/local-seed';
import { createOnboarding } from '../onboarding';
import { createFakeAuthServer } from './fake-auth-server';

// Gerät für Tests des Onboardings: das echte Auth-Modul (#97) über dem Fake-Server, dahinter der
// Fehler-Adapter aus #112, echte Kontodatenbanken auf better-sqlite3, die echte Sitzungs-Weiche, das
// echte Onboarding-Modul und je Kontodatenbank das echte Plan-Modul samt Persistenzdienst der Tagesziele.
// Das Startgewicht aus Schritt 8 nimmt der Fixture-Adapter des `WeightRecorder` aus #104 an. Der
// Sync-Zyklus ist ein Pull-Ersatz: Er übernimmt die Person, die der Server beim Bootstrap angelegt hat,
// wie es der erste Pull täte. Nur in Tests mit SQLite.

const rethrow = (error: unknown) => {
  throw error;
};

export function createOnboardingDevice(clock: Clock) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: rethrow });
  const server = createFakeAuthServer();
  const faults = createFaultController();
  let stored: StoredSession | null = null;
  let ids = 0;
  const newId = () => EntityId.parse(`0b000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`);
  const writer = createSyncWriter({
    registry: createSyncRegistry([...foundationSyncEntities, goalVersionEntity, weeklyPlanVersionEntity, dailyGoalCompletionEntity, energyBookingEntity]),
    clock,
    newId,
  });
  // Startgewicht über den Fixture-Adapter aus #104; `failWeightRecorder` lässt den Port scheitern: `wirft`
  // wie eine gescheiterte Transaktion des Tracker-Moduls, `lehnt_ab` mit einem Vertragsfehler.
  const weights = fakeWeightRecorder((measuredAt) => LocalDate.parse(readingOf(measuredAt, clock.read().timeZone).localDate));
  let weightRecorderFails: false | 'wirft' | 'lehnt_ab' = false;
  const weightRecorder: WeightRecorder = {
    async recordManualWeight(input) {
      if (weightRecorderFails === 'wirft') throw new Error('WeightRecorder: Transaktion gescheitert');
      if (weightRecorderFails === 'lehnt_ab') return { type: 'contract_error', error: { code: 'invalid_payload', retryable: false } };
      return weights.recordManualWeight(input);
    },
  };

  // Konten, deren Stand auf dem Server ein Seed-Manifest beschreibt: Ihr erster Pull liefert die Zeilen
  // der Installation, wie es der echte Pull nach dem Seeden des Servers täte.
  const seeded = new Map<string, { manifest: SeedManifest; installation: SeedKey }>();
  let pullInterrupted = false;

  /**
   * Ersatz für den Sync-Zyklus der geöffneten Kontodatenbank: übernimmt die Person vom Server bzw. den Stand
   * eines geseedeten Kontos und schließt den Pull ab, wie die letzte Seite den Cursor samt Zeitpunkt schreibt.
   */
  function sync(): Promise<SyncCycleResult> | undefined {
    const database = databases.current();
    if (database === null) return undefined;
    const offline = faults.plan().transport === 'offline';
    if (offline) return Promise.resolve({ push: 'unavailable', pull: 'skipped' });
    const seed = seeded.get(database.accountId);
    const person = server.person(database.accountId);
    const arrived = database.read((tx) => readOwnPerson(tx)) !== undefined;
    if (seed !== undefined && !arrived) {
      seedLocalDatabase(database, seed.manifest, seed.installation);
    } else if (person !== null && !arrived) {
      const at = clock.read().instant;
      database.transaction((tx) =>
        sqliteOf(tx)
          .insert(schema.person)
          .values({
            id: person.personId,
            accountId: database.accountId,
            displayName: person.displayName,
            onboardingStatus: person.onboardingStatus,
            timeZone: person.timeZone,
            serverVersion: person.serverVersion,
            createdAt: at,
            updatedAt: at,
          })
          .run(),
      );
    }
    // Ein unterbrochener Pull hat die Person mit der ersten Seite gebracht; die nächste Seite kam nicht mehr an.
    if (pullInterrupted) return Promise.resolve({ push: 'nothing_to_do', pull: 'unavailable' });
    if (database.read(readLastPullAt) === null) {
      database.transaction((tx) => restoreSyncState(tx, { cursor: SyncCursor.parse('1'), outbox: [] }, clock.read().instant));
    }
    return Promise.resolve({ push: 'nothing_to_do', pull: 'done' });
  }

  // Wie im Composition Root: Weiche und Onboarding folgen der jeweils geöffneten Kontodatenbank.
  let opened: ((database: LocalDatabase) => () => void) | null = null;
  const session = createAppSession({
    baseUrl: 'https://backend.test',
    fetch: faultyFetch(server.fetch, faults),
    sessionStore: {
      read: async () => stored,
      write: async (session) => {
        stored = session;
      },
      clear: async () => {
        stored = null;
      },
    },
    databases,
    onAccountOpened: (database) => opened!(database),
    onError: rethrow,
  });
  const gate = followSessionGate(session.auth);
  // Gemeldete Fehler des Onboardings sammelt der Test mit `takeErrors` ein; übrige lässt `cleanup` scheitern.
  let reported: unknown[] = [];
  // Gerätespeicher außerhalb der Kontodatenbanken, auf dem Gerät `expo-sqlite/kv-store`.
  const memory = new Map<string, string>();
  const deviceMemory: DeviceMemory = {
    getItemSync: (key) => memory.get(key) ?? null,
    setItemSync: (key, value) => void memory.set(key, value),
  };
  const onboarding = createOnboarding({ auth: session.auth, clock, writer, sync, memory: deviceMemory, onError: (error) => reported.push(error), newId });
  // Abmelden, etwa vom Sperrbildschirm unter 18, über das echte Abmeldemodul (#111). Der Sync davor
  // erreicht den Server, solange der Fehler-Adapter Verbindung hat, sichert aber nichts.
  let logoutRecord: LogoutRecord | null = null;
  const logout = createLogout({
    auth: session.auth,
    revocations: session.revocations,
    databases,
    store: {
      read: async () => logoutRecord,
      write: async (record) => {
        logoutRecord = record;
      },
      clear: async () => {
        logoutRecord = null;
      },
    },
    sync: () => {
      const database = databases.current();
      const reachable = faults.plan().transport !== 'offline';
      return syncBeforeLogout(
        database && {
          sync: async () => (reachable ? { push: 'done', pull: 'done' } : { push: 'unavailable', pull: 'unavailable' }),
          unsecuredOperations: () => unsecuredOperationCount(database),
        },
      );
    },
    newId,
    onError: rethrow,
  });
  const displayName = followOwnDisplayName({ writer, clock });
  /** Die Ports der Einstellungen für `AccountProvider`, wie `deviceAccount()` im Composition Root. */
  const account: AccountPorts = { auth: session.auth, logout, displayName };

  opened = (database) => {
    // Wie im Composition Root: Plan-Modul je Kontodatenbank, Tagesziele ohne Bausteine anderer Bereiche.
    const dispatcher = createDaysChangedDispatcher({ database, observers: [], onError: rethrow });
    const persistence = createDailyGoalPersistence({ registry: createDailyGoalRegistry({ bausteine: [], checkIns: [] }), clock, writer, dispatcher });
    const plan = createPlan({ database, clock, writer, persistence, weightRecorder, newId });
    persistence.registerMissingDaysHook(plan.materializeMissingDays);
    const stops = [gate.opened(database), onboarding.opened(database, plan), displayName.opened(database)];
    return () => {
      for (const stop of stops) stop();
    };
  };

  return {
    onboarding,
    account,
    session,
    gate,
    server,
    faults,
    /** Die eigene Person der geöffneten Kontodatenbank. */
    ownPerson: () => databases.current()?.read(readOwnPerson),
    /** Die Startgewichte, die der `WeightRecorder` angenommen hat; je `entryId` eines. */
    startWeights: () => weights.entries(),
    /** Jeder Aufruf des `WeightRecorder` scheitert auf diese Art, bis `false` folgt. */
    failWeightRecorder(fails: false | 'wirft' | 'lehnt_ab') {
      weightRecorderFails = fails;
    },
    /** `valid_from` der Wochenplanversionen der geöffneten Kontodatenbank, aufsteigend. */
    weeklyPlanVersions: () =>
      databases.current()?.read((tx) => sqliteOf(tx).select({ validFrom: schema.weeklyPlanVersion.validFrom }).from(schema.weeklyPlanVersion).orderBy(asc(schema.weeklyPlanVersion.validFrom)).all().map(({ validFrom }) => validFrom)) ?? [],
    /** Die Tagesziele der geöffneten Kontodatenbank an einem lokalen Tag, nach Platz. */
    dailyGoalsOn: (localDate: LocalDate) =>
      databases.current()?.read((tx) => sqliteOf(tx).select().from(schema.dailyGoal).where(eq(schema.dailyGoal.localDate, localDate)).orderBy(asc(schema.dailyGoal.slot)).all()) ?? [],
    /** Offene Sync-Operationen der geöffneten Kontodatenbank. */
    outbox: () => databases.current()?.read((tx) => pendingOperations(tx, 100)) ?? [],
    /**
     * Ein vorhandenes Konto samt Person auf dem Server, etwa für den Anmeldepfad. Das Gerät bleibt dabei,
     * wie es war: Die Anmeldung, die die Person anlegt, gilt als eine auf einem anderen Gerät.
     */
    async addAccount(input: { email: string; password: string; displayName: string }) {
      const accountId = server.addAccount(input);
      const before = new Map(memory);
      const signedIn = await session.auth.signIn(input);
      if (signedIn.type !== 'signed_in') throw new Error(`Anmeldung gescheitert: ${signedIn.type}`);
      await session.auth.bootstrapPerson({ displayName: input.displayName, timeZone: clock.read().timeZone });
      await session.revocations.forgetSession();
      memory.clear();
      for (const [key, value] of before) memory.set(key, value);
      return accountId;
    },
    /**
     * Ein `401` für die Sitzung des Geräts, etwa nach einer Passwortänderung auf einem anderen Gerät: Der
     * Server widerruft alle Sitzungen des Kontos, und der nächste Fachaufruf sperrt das Auth-Modul.
     */
    async revokeSession() {
      const auth = session.auth.state();
      if (auth.type !== 'angemeldet') throw new Error(`Keine Sitzung zum Widerrufen: ${auth.type}`);
      server.revokeSessions(auth.accountId);
      // Irgendein Aufruf mit Sitzung; der Fake-Server prüft sie beim Bootstrap vor allem anderen.
      await session.auth.fetch(`${session.baseUrl}/v1/person/bootstrap`, { method: 'POST' });
    },
    /**
     * Das Testkonto der Installation aus dem Seed-Manifest, mit Konto-ID, E-Mail und Passwort von dort.
     * Nach der Anmeldung bringt der erste Pull die Zeilen der Installation samt lokalem Gerätezustand, etwa
     * einen Entwurf, wie ein Seed-Link auf dem Gerät. Gibt die Zugangsdaten zurück.
     */
    addSeededAccount(manifest: SeedManifest, installation: SeedKey) {
      const owner = manifest.installations.find(({ key }) => key === installation)?.account;
      const account = manifest.accounts.find(({ key }) => key === owner);
      if (account === undefined) throw new Error(`Seed: ${manifest.scenario} kennt keine Installation ${installation}`);
      server.addAccount({ email: account.email, password: account.password, id: account.accountId });
      seeded.set(account.accountId, { manifest, installation });
      return { email: account.email, password: account.password };
    },
    /** `true`: Der Pull bricht nach der ersten Seite ab; die Person kommt an, der Pull ist nicht vollständig. */
    interruptPull(interrupted: boolean) {
      pullInterrupted = interrupted;
    },
    /** Löscht einen Gerätezustand der geöffneten Kontodatenbank, etwa den gemerkten Schritt (`onboarding_step`). */
    forgetDeviceState(key: string) {
      databases.current()!.transaction((tx) => sqliteOf(tx).delete(schema.deviceState).where(eq(schema.deviceState.key, key)).run());
    },
    /** Ein Sync-Zyklus der geöffneten Kontodatenbank, wie ihn ein Auslöser anstößt. */
    pull: () => sync(),
    /** Die seit dem letzten Aufruf an `onError` gemeldeten Fehler des Onboardings. */
    takeErrors() {
      const taken = reported;
      reported = [];
      return taken;
    },
    cleanup() {
      databases.lock();
      files.remove();
      if (reported.length > 0) throw new Error(`Ungeprüfte Fehler des Onboardings: ${reported.map(String).join('; ')}`);
    },
  };
}

export type OnboardingDevice = ReturnType<typeof createOnboardingDevice>;

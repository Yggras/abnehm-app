/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { contractFixtures } from '@abnehm/contracts/fixtures';
import type { NutritionSnapshot } from '@abnehm/contracts/nutrition';

import { insertPersonForTest } from '../daily-goals/testing/persisted';
import type { LocalDatabase } from '../local-db';
import { createLocalDatabases } from '../local-db/local-databases';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createTodayRegistry, type TodayState } from '../shell/today-registry';
import { createSyncRegistry, createSyncWriter } from '../sync';
import { createNutrition, nutritionEntryEntity } from '.';
import { withoutNetwork } from './testing/without-network';

// Nachweis für #168: der Beitrag `nutrition.log` für „Heute“ (Spezifikation 2, Abschnitt 10) am App-Modul
// „Ernährung“ über einer echten SQLite-Datei mit denselben Migrationen wie die App. Er ist `loading`, bis die
// eigene Person da ist, danach `ready` mit der Tagesaufnahme (auch 0) und der Aktion zur Route `log`. Die Shell
// prüft jeden Stand am Vertragsrand gegen `NutritionLogReady` (#94), deshalb läuft er hier durch die Registry.

const philipp = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
const berlin = TimeZone.parse('Europe/Berlin');
/** 8:30 in Berlin am Mittwoch, 14.10.2026 (Sommerzeit, UTC+2). */
const morning = Instant.parse('2026-10-14T06:30:00.000Z');
const today = LocalDate.parse('2026-10-14');
const yesterday = LocalDate.parse('2026-10-13');

/** Hafer Flocken aus dem BLS 4.0 (C133000), Werte je 100 g wie im Asset. */
const oats: NutritionSnapshot = {
  name: 'Hafer Flocken',
  baseUnit: 'g',
  referenceAmount: 100_000,
  milliKcal: 348_000,
  proteinMg: 13_220,
  carbsMg: 53_300,
  fatMg: 6_650,
  portions: [],
  source: 'bls',
  attribution: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0',
};

/** 60 g Hafer Flocken (208,8 kcal) zu einer Mahlzeit eines Tags. */
const oatsEntry = (localDate: LocalDate, meal: 'fruehstueck' | 'snacks' = 'fruehstueck') =>
  ({ localDate, meal, captureMethod: 'suche', foodRef: { type: 'bls', key: 'C133000' }, snapshot: oats, displayUnit: 'g', displayAmountMilli: 60_000 }) as const;

const ready = (intakeKcal: number): TodayState<'nutrition.log'> => ({
  type: 'ready',
  data: { intakeKcal, logAction: { actionId: 'nutrition.open_log', target: { type: 'log' } } },
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Ein Konto mit Ernährungsmodul; der Beitrag läuft über die Registry der Shell und meldet jeden Stand. */
async function setup({ withPerson = true }: { withPerson?: boolean } = {}) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  cleanups.push(() => {
    databases.lock();
    files.remove();
  });
  const database: LocalDatabase = await databases.open('konto_a');
  if (withPerson) database.transaction((tx) => insertPersonForTest(tx, philipp));
  const clock: TestClock = createTestClock({ instant: morning, timeZone: berlin });
  const newId = () => EntityId.parse(randomUUID());
  const nutrition = createNutrition({ ...withoutNetwork,
    database, clock, newId, persistence: { reevaluateDailyGoals() {} },
    writer: createSyncWriter({ registry: createSyncRegistry([nutritionEntryEntity]), clock, newId }),
  });
  // Der Takt von „Heute“: hier von Hand angestoßen, in der App im Minutentakt und im Vordergrund.
  const ticks = new Set<() => void>();
  const tick = () => ticks.forEach((update) => update());
  const registry = createTodayRegistry();
  registry.register('ernaehrung', 'nutrition.log', nutrition.logToday((update) => {
    ticks.add(update);
    return () => ticks.delete(update);
  }));
  const states: TodayState<'nutrition.log'>[] = [];
  cleanups.push(registry.subscribe('nutrition.log', (state) => states.push(state)));
  /** Die Folge der Stände ohne direkte Wiederholungen; jeder Commit liest neu. */
  const changes = () => states.filter((state, index) => JSON.stringify(state) !== JSON.stringify(states[index - 1]));
  return { database, clock, nutrition, tick, changes };
}

describe('Beitrag „nutrition.log“', () => {
  it('ist ohne Einträge sofort `ready` mit 0 kcal und der Aktion zum Tagesprotokoll, wie im Fixture aus #94', async () => {
    const { changes } = await setup();

    expect(changes()).toEqual([ready(0)]);
    expect(changes()).toEqual([{ type: 'ready', data: contractFixtures.today!.NutritionLogReady!.valid['ohne Aufnahme'] }]);
  });

  it('folgt jeder neuen Erfassung und jedem „Rückgängig“ ohne Neustart', async () => {
    const { nutrition, changes } = await setup();

    const first = nutrition.addEntry(oatsEntry(today));
    nutrition.addEntry(oatsEntry(today, 'snacks'));
    nutrition.undo(first.undoToken);

    // 208,8 kcal je Eintrag; gerundet wird die Tagessumme, nicht der einzelne Eintrag.
    expect(changes()).toEqual([ready(0), ready(209), ready(418), ready(209)]);
  });

  it('zählt nur den heutigen Tag: Nachgetragenes am Vortag ändert nichts', async () => {
    const { nutrition, changes } = await setup();

    nutrition.addEntry(oatsEntry(yesterday));

    expect(changes()).toEqual([ready(0)]);
  });

  it('wechselt am lokalen Tageswechsel mit dem Takt von „Heute“ auf den neuen Tag', async () => {
    const { nutrition, clock, tick, changes } = await setup();
    nutrition.addEntry(oatsEntry(today));

    clock.set(Instant.parse('2026-10-14T22:30:00.000Z'));
    tick();

    expect(changes()).toEqual([ready(0), ready(209), ready(0)]);
  });

  it('ist `loading`, solange die eigene Person mit dem ersten Pull noch fehlt', async () => {
    const { database, tick, changes } = await setup({ withPerson: false });
    expect(changes()).toEqual([{ type: 'loading' }]);

    database.transaction((tx) => insertPersonForTest(tx, philipp));
    tick();

    expect(changes()).toEqual([{ type: 'loading' }, ready(0)]);
  });
});

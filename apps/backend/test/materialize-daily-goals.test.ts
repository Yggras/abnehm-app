import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { dailyGoalId, dailyGoalsKey } from '@abnehm/contracts/daily-goals';
import { DailyGoalRecord, type MaterializeDailyGoals } from '@abnehm/contracts/plan';
import type { PushResult } from '@abnehm/contracts/sync';

import { dailyGoal, dailyGoalCompletion, energyBooking } from '../src/db/schema/index.ts';
import { nextServerVersion } from '../src/sync/change-log.ts';
import { createTestBackend } from './support/app.ts';
import { defaultPassword, newDevice, signIn } from './support/auth-client.ts';
import { personWithSession } from './support/authorization.ts';
import { completeOp, insertDailyGoals } from './support/daily-goals.ts';
import { goalVersionOp, materializeOp, materializePayload, referenceGoal, standardDays, weeklyPlanOp } from './support/plan.ts';
import { deleteOp, installationA, installationB, pullAll, push, upsertOp } from './support/sync.ts';

// Nachweis für #133: `materializeDailyGoals` auf dem Server (Spezifikation 1, Abschnitte 5 und 11) mit
// echter Hono-App und isoliertem Postgres. Der Server nimmt die drei Tagesziele eines Tags atomar an,
// prüft ihre Snapshots gegen die an diesem Tag gültigen Fassungen und behält bei zwei Installationen die
// zuerst angenommene Fassung. Die Negativtests des Autorisierungsgerüsts laufen mit den übrigen Fachbefehlen
// des Plans in `plan-commands.test.ts` (`planCommandScenarios`), die Übernahme auf dem zweiten Gerät in
// `daily-goals-two-installations-app.test.ts`.

const day = (value: string) => LocalDate.parse(value);
const codes = (results: readonly PushResult[]) => results.map((result) => (result.type === 'permanently_rejected' ? result.error.code : result.type));

/** Anna mit Referenzfall und Standard-Wochenplan ab Mittwoch, 14.10.2026, und einem zweiten Gerät. */
async function setup() {
  const backend = await createTestBackend({ clock: createTestClock({ instant: Instant.parse('2026-10-14T10:00:00.000Z'), timeZone: TimeZone.parse('UTC') }) });
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  const second = (await signIn(backend, 'anna@example.test', defaultPassword, newDevice())).device;
  expect(codes(await push(backend, anna.device, [goalVersionOp(anna.personId), weeklyPlanOp(anna.personId)]))).toEqual(['applied', 'applied']);
  const goals = () => backend.database.db.select().from(dailyGoal).orderBy(dailyGoal.localDate, dailyGoal.slot);
  return { backend, anna, second, personId: EntityId.parse(anna.personId), goals };
}

/** Die kanonischen Datensätze eines Ergebnisses, je Tagesziel ID und Snapshot. */
function records(result: PushResult | undefined) {
  if (result === undefined || result.type === 'permanently_rejected') throw new Error(`Kein Ergebnis mit Änderungen: ${JSON.stringify(result)}`);
  return (result.changes ?? []).map((change) => {
    if (change.type !== 'record' || change.entityType !== 'daily_goal') throw new Error(`Unerwartete Änderung: ${JSON.stringify(change)}`);
    return { entityId: change.entityId, data: DailyGoalRecord.parse(change.data) };
  });
}

describe('materializeDailyGoals', () => {
  it('nimmt die drei Tagesziele eines Tags an und antwortet mit ihren kanonischen Datensätzen', async () => {
    const { backend, anna, personId, goals } = await setup();
    const payload = materializePayload(anna.personId);

    const [result] = await push(backend, anna.device, [materializeOp(anna.personId, { payload })]);

    expect(result?.type).toBe('applied');
    expect(records(result)).toEqual(payload.goals.map(({ id, snapshot }) => ({
      entityId: id,
      data: { id, personId, utcOffsetMinutes: 120, snapshot, createdAt: '2026-10-14T10:00:00.000Z' },
    })));
    expect((await goals()).map((goal) => [goal.id, goal.localDate, goal.slot, goal.baustein, goal.timeZone, goal.utcOffsetMinutes, goal.dayEndsAt.toISOString()]))
      .toEqual([
        [dailyGoalId(personId, day('2026-10-14'), 1), '2026-10-14', 1, 'ernaehrung_erfasst', 'Europe/Berlin', 120, '2026-10-14T22:00:00.000Z'],
        [dailyGoalId(personId, day('2026-10-14'), 2), '2026-10-14', 2, 'wasserziel', 'Europe/Berlin', 120, '2026-10-14T22:00:00.000Z'],
        [dailyGoalId(personId, day('2026-10-14'), 3), '2026-10-14', 3, 'im_kalorienbudget', 'Europe/Berlin', 120, '2026-10-14T22:00:00.000Z'],
      ]);
  });

  it('bringt die Tagesziele per Pull auf jedes Gerät der Person', async () => {
    const { backend, anna, second } = await setup();
    const payload = materializePayload(anna.personId);
    await push(backend, anna.device, [materializeOp(anna.personId, { payload })]);

    const { changes } = await pullAll(backend, second);

    const pulled = changes.filter((change) => change.entityType === 'daily_goal');
    expect(pulled.map((change) => change.type === 'record' && DailyGoalRecord.parse(change.data).snapshot)).toEqual(payload.goals.map(({ snapshot }) => snapshot));
  });

  describe('Snapshots gegen die am Tag gültigen Fassungen', () => {
    it('speichert bei abweichenden Schwellen, Bausteinen oder Tagesende die kanonische Fassung und nennt sie in der Antwort', async () => {
      const { backend, anna, goals } = await setup();
      const canonical = materializePayload(anna.personId);
      // Das Gerät kennt eine andere Zielversion und einen anderen Wochenplan; sein Tagesende liegt eine Stunde daneben.
      const deviating = materializePayload(anna.personId, '2026-10-14', {
        goal: { ...referenceGoal, waterTargetMl: 2_500 },
        days: { ...standardDays, mittwoch: ['wasserziel', 'sporteinheit', 'ernaehrung_erfasst'] },
      });
      const shifted: MaterializeDailyGoals = {
        ...deviating,
        goals: deviating.goals.map(({ id, snapshot }) => ({ id, snapshot: { ...snapshot, dayEndsAt: '2026-10-14T21:00:00.000Z' } })) as MaterializeDailyGoals['goals'],
      };

      const [result] = await push(backend, anna.device, [materializeOp(anna.personId, { payload: shifted })]);

      expect(result?.type).toBe('applied');
      expect(records(result).map(({ data }) => data.snapshot)).toEqual(canonical.goals.map(({ snapshot }) => snapshot));
      expect((await goals()).map((goal) => goal.snapshot)).toEqual(canonical.goals.map(({ snapshot }) => snapshot));
    });

    it('übernimmt die Zone des Geräts und rechnet das Tagesende in ihr', async () => {
      const { backend, anna, goals } = await setup();
      const lisbon = materializePayload(anna.personId, '2026-10-14', { timeZone: 'Europe/Lisbon' });

      const [result] = await push(backend, anna.device, [materializeOp(anna.personId, { payload: lisbon })]);

      expect(records(result).map(({ data }) => [data.snapshot.timeZone, data.snapshot.dayEndsAt, data.utcOffsetMinutes]))
        .toEqual(Array(3).fill(['Europe/Lisbon', '2026-10-14T23:00:00.000Z', 60]));
      expect((await goals()).map((goal) => goal.timeZone)).toEqual(Array(3).fill('Europe/Lisbon'));
    });

    it('rechnet ein Tagesende am Tag der Zeitumstellung mit 25 Stunden', async () => {
      const { backend, anna } = await setup();

      const [result] = await push(backend, anna.device, [materializeOp(anna.personId, { payload: materializePayload(anna.personId, '2026-10-25') })]);

      expect(records(result).map(({ data }) => [data.snapshot.dayEndsAt, data.utcOffsetMinutes])).toEqual(Array(3).fill(['2026-10-25T23:00:00.000Z', 120]));
    });

    it('lehnt einen Tag ohne gültige Fassungen dauerhaft ab und legt nichts an', async () => {
      const { backend, anna, goals } = await setup();

      const results = await push(backend, anna.device, [materializeOp(anna.personId, { payload: materializePayload(anna.personId, '2026-10-13') })]);

      expect(codes(results)).toEqual(['conflict']);
      expect(await goals()).toEqual([]);
    });
  });

  it('lehnt einen Schlüssel ab, der nicht Person und Tag der Nutzlast nennt', async () => {
    const { backend, anna, personId, goals } = await setup();
    const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
    await push(backend, philipp.device, [goalVersionOp(philipp.personId), weeklyPlanOp(philipp.personId)]);

    const results = await push(backend, anna.device, [
      materializeOp(anna.personId, { businessKey: dailyGoalsKey(personId, day('2026-10-15')) }),
      // Der Schlüssel nennt Anna, die Nutzlast Philipps Tag.
      materializeOp(anna.personId, { payload: materializePayload(philipp.personId), businessKey: dailyGoalsKey(personId, day('2026-10-14')) }),
    ]);

    expect(codes(results)).toEqual(['invalid_payload', 'invalid_payload']);
    expect(await goals()).toEqual([]);
  });

  it('nimmt die drei Tagesziele atomar an: scheitert eines, entsteht keines', async () => {
    const { backend, anna, personId, goals } = await setup();
    // Ein Fremdkörper belegt die ID des dritten Platzes an einem anderen Tag.
    const third = dailyGoalId(personId, day('2026-10-14'), 3);
    const stray = materializePayload(anna.personId, '2026-10-15').goals[2].snapshot;
    await backend.database.db.transaction(async (tx) => {
      await tx.insert(dailyGoal).values({ id: third, personId, localDate: '2026-10-15', timeZone: 'Europe/Berlin', utcOffsetMinutes: 120, slot: 3,
        baustein: stray.type, snapshot: stray, dayEndsAt: new Date(stray.dayEndsAt), createdAt: new Date(stray.dayEndsAt), serverVersion: await nextServerVersion(tx) });
    });

    const results = await push(backend, anna.device, [materializeOp(anna.personId)]);

    expect(codes(results)).toEqual(['conflict']);
    expect((await goals()).map((goal) => goal.localDate)).toEqual(['2026-10-15']);
  });

  it('nennt für einen Tag mit Tageszielen ohne Materialisierung (Seeds) diese als kanonische Fassung und lässt sie unverändert', async () => {
    const { backend, anna, goals } = await setup();
    const seeded = await insertDailyGoals(backend, anna.personId, '2026-10-14', { bausteine: ['gewogen', 'wasserziel', 'sporteinheit'] });
    const before = await goals();

    const [result] = await push(backend, anna.device, [materializeOp(anna.personId)]);

    expect(result?.type).toBe('applied');
    expect(records(result).map(({ entityId, data }) => [entityId, data.snapshot.type])).toEqual(seeded.map((goal) => [goal.id, goal.baustein]));
    expect(await goals()).toEqual(before);
  });

  it('macht die Fassungen wirksam: Ihr Ersetzen lehnt der Server danach ab', async () => {
    const { backend, anna } = await setup();
    await push(backend, anna.device, [materializeOp(anna.personId)]);

    const results = await push(backend, anna.device, [goalVersionOp(anna.personId, { payload: { waterTargetMl: 2_000 } })]);

    expect(codes(results)).toEqual(['conflict']);
  });

  it('lehnt generisches Anlegen, Ändern und Löschen eines Tagesziels ab', async () => {
    const { backend, anna } = await setup();
    const [first] = materializePayload(anna.personId).goals;
    await push(backend, anna.device, [materializeOp(anna.personId)]);

    const results = await push(backend, anna.device, [
      upsertOp(first.id, { snapshot: first.snapshot, utcOffsetMinutes: 120 }, { entityType: 'daily_goal' }),
      upsertOp(randomUUID(), { snapshot: first.snapshot, utcOffsetMinutes: 120 }, { entityType: 'daily_goal' }),
      deleteOp(first.id, { entityType: 'daily_goal' }),
    ]);

    expect(codes(results)).toEqual(['forbidden', 'forbidden', 'forbidden']);
  });
});

describe('Zwei Installationen derselben Person', () => {
  it('behält die zuerst angenommene Fassung; das zweite Gerät erhält sie als Duplikat samt kanonischer Datensätze', async () => {
    const { backend, anna, second, goals } = await setup();
    const first = materializePayload(anna.personId);
    // Das zweite Gerät ist in Lissabon und kennt noch einen höheren Wasserzielwert.
    const other = materializePayload(anna.personId, '2026-10-14', { timeZone: 'Europe/Lisbon', goal: { ...referenceGoal, waterTargetMl: 2_500 } });
    const [applied] = await push(backend, anna.device, [materializeOp(anna.personId, { payload: first })], installationA);

    const [duplicate] = await push(backend, second, [materializeOp(anna.personId, { payload: other })], installationB);

    expect(duplicate).toMatchObject({ type: 'already_applied', idMappings: [] });
    expect(records(duplicate)).toEqual(records(applied));
    expect((await goals()).map((goal) => goal.snapshot)).toEqual(first.goals.map(({ snapshot }) => snapshot));
  });

  it('lässt eine Tageszielerfüllung gültig: Sie referenziert dieselbe deterministische ID', async () => {
    const { backend, anna, second, personId } = await setup();
    const water = { id: dailyGoalId(personId, day('2026-10-14'), 2), personId, localDate: day('2026-10-14'), slot: 2, baustein: 'wasserziel' } as const;
    await push(backend, anna.device, [materializeOp(anna.personId), completeOp(water)], installationA);

    const results = await push(backend, second, [
      materializeOp(anna.personId, { payload: materializePayload(anna.personId, '2026-10-14', { timeZone: 'Europe/Lisbon' }) }),
      completeOp(water, { completedAt: '2026-10-14T11:00:00.000Z' }),
    ], installationB);

    expect(codes(results)).toEqual(['already_applied', 'already_applied']);
    expect(await backend.database.db.select({ dailyGoalId: dailyGoalCompletion.dailyGoalId }).from(dailyGoalCompletion)).toEqual([{ dailyGoalId: water.id }]);
    expect(await backend.database.db.select({ amount: energyBooking.amount }).from(energyBooking)).toEqual([{ amount: 1 }]);
  });

  it('beantwortet den Retry nach verlorener Antwort mit dem gespeicherten Ergebnis, ohne etwas neu anzulegen', async () => {
    const { backend, anna, goals } = await setup();
    const operation = materializeOp(anna.personId);
    const [applied] = await push(backend, anna.device, [operation]);
    const before = await goals();

    const [retry] = await push(backend, anna.device, [operation]);

    expect(retry).toEqual({ ...applied, type: 'already_applied' });
    expect(await goals()).toEqual(before);
  });
});

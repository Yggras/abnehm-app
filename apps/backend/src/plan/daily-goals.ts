import { and, eq } from 'drizzle-orm';

import { readingOf, startOfLocalDate } from '@abnehm/clock';
import { EntityId, Instant, type LocalDate, localDateAfter, type TimeZone } from '@abnehm/contracts/base';
import { dailyGoalId, dailyGoalsKey, dailyGoalsOfKey } from '@abnehm/contracts/daily-goals';
import { DailyGoalRecord, dailyGoalSnapshotsOf, MaterializeDailyGoals, WeeklyPlanVersionRecord } from '@abnehm/contracts/plan';
import type { CanonicalChange } from '@abnehm/contracts/sync';

import { policies } from '../authorization/authorization.ts';
import type { DbExecutor } from '../database.ts';
import { dailyGoal } from '../db/schema/index.ts';
import { nextServerVersions, recordChanges } from '../sync/change-log.ts';
import { CommandRejection, type ServerCommand } from '../sync/commands.ts';
import { serverManaged } from '../sync/registry.ts';
import { canonicalAfterWrite } from '../sync/sync.ts';
import { postgresPlanReader } from './plan-reader.ts';
import { weeklyPlanVersionEntity } from './weekly-plan-versions.ts';

// Tagesziele auf dem Server (Spezifikation 1, Abschnitte 5 und 11; #133). Sie entstehen nur über den
// Fachbefehl `materializeDailyGoals`, je Person und lokalem Tag genau drei, atomar. Ihre Snapshots
// bildet der Server selbst aus den an diesem Tag gültigen Fassungen mit derselben Funktion wie die App;
// weicht die Nutzlast ab, gilt seine kanonische Fassung. Legen zwei Installationen denselben Tag an,
// antwortet der Sync-Kern der zweiten mit dem gespeicherten Ergebnis der ersten (`already_applied` samt
// kanonischer Datensätze), und das Gerät ersetzt seine lokalen Tagesziele. Die IDs folgen aus Person,
// Tag und Platz, sodass Tageszielerfüllungen beider Geräte dasselbe Tagesziel meinen.

/** Sync-Entität des Tagesziels: nur lesbar; generisches Upsert und Löschen verweigert der Sync. */
export const dailyGoalEntity = serverManaged({
  entityType: 'daily_goal',
  resource: 'daily_goal',
  table: dailyGoal,
  record: (row) => DailyGoalRecord.parse({
    id: row.id,
    personId: row.personId,
    utcOffsetMinutes: row.utcOffsetMinutes,
    snapshot: row.snapshot,
    createdAt: row.createdAt.toISOString(),
  }),
});

export const materializeDailyGoalsCommand: ServerCommand<MaterializeDailyGoals> = {
  type: 'materializeDailyGoals',
  identity: 'none',
  policy: policies.resource('daily_goal', 'befehl'),
  payload: MaterializeDailyGoals,
  // Ziel ist das erste Tagesziel des Tags aus dem Schlüssel; dessen Person ist nur ein Anspruch, den die
  // Autorisierung gegen die Sitzung prüft. Ein Schlüssel ohne diese Form nennt keine Ressource.
  target(operation) {
    const day = dailyGoalsOfKey(operation.businessKey);
    return day === null ? {} : { id: dailyGoalId(day.personId, day.localDate, 1), claimedOwnerPersonId: day.personId };
  },
  // Schlüssel samt Tag sind der Fachwert: Je Person und Tag gibt es genau eine Materialisierung, und es
  // gilt die zuerst angenommene. Abweichende Snapshots eines zweiten Geräts sind kein anderer Fachwert,
  // sondern ein Duplikat, das die kanonische Fassung übernimmt.
  canonicalRequest: (operation) => ({ localDate: MaterializeDailyGoals.parse(operation.payload).localDate }),
  // Die IDs sind auf allen Geräten dieselben; ein Duplikat braucht keine Zuordnung.
  duplicate: () => [],
  async execute(tx, { actor, payload, businessKey, at }) {
    const { localDate, goals } = payload;
    if (businessKey !== dailyGoalsKey(actor.personId, localDate) || goals[0].snapshot.personId !== actor.personId) {
      throw new CommandRejection('invalid_payload');
    }
    // Tagesziele ohne angenommene Materialisierung gibt es nur aus Seeds; sie bleiben unverändert.
    const [existing] = await tx.select({ id: dailyGoal.id }).from(dailyGoal)
      .where(and(eq(dailyGoal.personId, actor.personId), eq(dailyGoal.localDate, localDate))).limit(1);
    if (existing !== undefined) throw new CommandRejection('conflict');
    const canonical = await canonicalGoals(tx, actor.personId, localDate, goals[0].snapshot.timeZone);
    const dayStartsAt = startOfLocalDate(localDate, goals[0].snapshot.timeZone);
    const utcOffsetMinutes = readingOf(dayStartsAt, goals[0].snapshot.timeZone).utcOffsetMinutes;
    const first = await nextServerVersions(tx, canonical.length);
    const rows = canonical.map(({ id, snapshot }, index) => ({
      id,
      personId: actor.personId,
      localDate,
      timeZone: snapshot.timeZone,
      utcOffsetMinutes,
      slot: snapshot.slot,
      baustein: snapshot.type,
      snapshot,
      dayEndsAt: new Date(snapshot.dayEndsAt),
      createdAt: at,
      serverVersion: first + BigInt(index),
    }));
    await tx.insert(dailyGoal).values(rows);
    await recordChanges(tx, rows.map((row) => ({ position: row.serverVersion, entityType: dailyGoalEntity.entityType, entityId: EntityId.parse(row.id),
      operation: 'upsert', ownerPersonId: actor.personId, createdAt: at })));
    const changes: CanonicalChange[] = [];
    for (const { id } of canonical) changes.push(await canonicalAfterWrite(tx, dailyGoalEntity, id));
    return { changes, idMappings: [] };
  },
};

/**
 * Die kanonischen drei Tagesziele eines Tags: Snapshots aus der Zielversion und der Wochenplanversion,
 * die an diesem Tag gelten, in der Zone des Geräts mit dem Beginn des Folgetags darin als Tagesende
 * (Spezifikation 1, Abschnitt 5). Gilt noch keine Fassung, liegt der Tag vor dem ersten `valid_from`
 * und bekommt keine Tagesziele (`conflict`).
 */
async function canonicalGoals(tx: DbExecutor, personId: EntityId, localDate: LocalDate, timeZone: TimeZone): Promise<MaterializeDailyGoals['goals']> {
  const plan = await postgresPlanReader(tx).effectivePlan(personId, localDate);
  if (plan.type === 'leer') throw new CommandRejection('conflict');
  const weeklyPlan = (await weeklyPlanVersionEntity.read(tx, [plan.weeklyPlanDay.weeklyPlanVersionId])).get(plan.weeklyPlanDay.weeklyPlanVersionId);
  if (weeklyPlan === undefined) throw new Error('Gültige Wochenplanversion nicht lesbar');
  const snapshots = dailyGoalSnapshotsOf({
    personId,
    localDate,
    timeZone,
    dayEndsAt: Instant.parse(startOfLocalDate(localDateAfter(localDate, 1), timeZone)),
    goal: plan.goal,
    days: WeeklyPlanVersionRecord.parse(weeklyPlan.data).days,
  });
  return MaterializeDailyGoals.parse({ localDate, goals: snapshots.map((snapshot) => ({ id: dailyGoalId(personId, localDate, snapshot.slot), snapshot })) }).goals;
}

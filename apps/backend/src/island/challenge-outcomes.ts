import { and, asc, eq, gte, inArray, lt, lte } from 'drizzle-orm';

import { BausteinKey, EntityId, Instant } from '@abnehm/contracts/base';
import { challengeDecoId, challengeRequirementId, islandEventId } from '@abnehm/contracts/island-records';
import { notificationIntentId } from '@abnehm/contracts/notifications';
import type { CanonicalChange } from '@abnehm/contracts/sync';
import type { SharedEventType } from '@abnehm/contracts/wir';
import type { CommonStage, EndedChallengeStatus } from '@abnehm/contracts/island';
import { indexCatalog, type ChallengeTemplate } from '@abnehm/game-rules/catalog';
import { challengeCount, challengeOccasionKey, challengeProgress, challengeRunning, type ChallengeStep } from '@abnehm/game-rules/challenges';
import { gameCatalog } from '@abnehm/game-rules/content';

import { changeWriter, updated } from '../coupling/change-writer.ts';
import type { DbExecutor } from '../database.ts';
import { challenge, challengeRequirement, couplingMember, dailyGoalCompletion, island, islandEvent, islandObject } from '../db/schema/index.ts';
import { nextServerVersion, recordChange } from '../sync/change-log.ts';
import { CommandRejection } from '../sync/commands.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';
import { canonicalAfterWrite } from '../sync/sync.ts';
import { challengeEntity, challengeRequirementEntity } from './challenge-entities.ts';
import { islandEventEntity, islandObjectEntity } from './island-entities.ts';

// Auswerter und Ende gemeinsamer Challenges (Spezifikation 4, Abschnitt 10; #211). Nur der Server entscheidet:
//
// - **Zählweise:** Es zählt jede Tageszielerfüllung (#105) der passenden Bausteine, deren `firstCompletedAt` im
//   Intervall [Start, Ende) liegt und die der Server vor dem Abschluss kennt. Kennen heißt: Die Erfüllung lag in
//   Postgres, bevor die Challenge endete; ihr `createdAt` ist die Eingangszeit beim Server. Später
//   synchronisierte Erfüllungen ändern nichts, Rohwerte zählen nie.
// - **Erfolg:** Jeder Push einer Erfüllung wertet die aktive Challenge der Person neu aus (`evaluateChallenge`),
//   in derselben Transaktion. Sind beide Anteile erfüllt, ist sie sofort `geschafft`: Jede Person bekommt die
//   Challenge-Deko der Vorlage einmal ins eigene Lager, dazu entstehen das gemeinsame Ereignis und der Intent
//   `challenge_erfolg` an beide. Energie, Level oder sonstiger Spielvorteil entstehen nicht. Sonst wird nur die
//   gemeinsame Stufe nachgeführt, damit der Partner sie per Pull sieht.
// - **Ende ohne Erfolg:** `abgelaufen` schreibt der Vor-Pull-Schritt ab dem Ende fest, ebenso ein Push nach dem
//   Ende; `endChallenge` beendet als `beendet`, ebenso das Entkoppeln (Spezifikation 0, Abschnitt 9). Beides
//   ohne Push, mit der erreichten gemeinsamen Stufe als positiver Zusammenfassung.
// - **Teilzeilen:** Mit jedem Ende werden die festgeschriebenen Anteile beider Personen Löschmarkierungen ohne
//   Nutzlast; es bleiben Vorlage, Zeitraum, Ergebnis und Stufe ([#36](https://github.com/Yggras/abnehm-app/issues/36)).
//
// Jeder Übergang sperrt zuerst die Challenge-Zeile. Gleichzeitige letzte Erfüllungen beider Personen werden so
// nacheinander ausgewertet; die zweite liest nach der Sperre die erste schon mit (Read Committed).

const catalog = indexCatalog(gameCatalog);

type ChallengeRow = typeof challenge.$inferSelect;

const iso = (at: Date) => Instant.parse(at.toISOString());

/** Challenge-Vorlage des Katalogs; ein unbekannter Schlüssel ist eine Ablehnung mit `unknown_catalog_key`. */
export function challengeTemplateOf(templateKey: string): ChallengeTemplate {
  const found = catalog.find('challenge_vorlage', templateKey);
  if (found.type !== 'found') throw new CommandRejection('unknown_catalog_key');
  return found.entry;
}

/** Die aktive Kopplung der Person; ohne `null`. */
export async function activeCouplingOf(tx: DbExecutor, personId: string): Promise<EntityId | null> {
  const [membership] = await tx
    .select({ couplingId: couplingMember.couplingId })
    .from(couplingMember)
    .where(and(eq(couplingMember.personId, personId), eq(couplingMember.couplingStatus, 'aktiv')));
  return membership === undefined ? null : EntityId.parse(membership.couplingId);
}

/** Die aktive Challenge der Kopplung, gesperrt; ohne aktive `undefined`. */
async function lockedActive(tx: DbExecutor, couplingId: string): Promise<ChallengeRow | undefined> {
  const [row] = await tx
    .select()
    .from(challenge)
    .where(and(eq(challenge.couplingId, couplingId), eq(challenge.status, 'aktiv')))
    .for('update');
  return row;
}

type Progress = Readonly<{ stage: CommonStage; achieved: boolean; requirements: readonly Readonly<{ id: string; personId: string }>[] }>;

/**
 * Stand beider Personen und die gemeinsame Stufe, dazu die Teilzeilen beider. `knownBefore` begrenzt auf
 * Erfüllungen, die der Server vor diesem Zeitpunkt kannte; beim Ablauf ist das das Ende.
 */
async function progressOf(tx: DbExecutor, row: ChallengeRow, knownBefore: Date | null): Promise<Progress> {
  const requirements = await tx
    .select({ id: challengeRequirement.id, personId: challengeRequirement.personId, requiredCount: challengeRequirement.requiredCount })
    .from(challengeRequirement)
    .where(eq(challengeRequirement.challengeId, row.id))
    .orderBy(asc(challengeRequirement.personId));
  const [a, b] = requirements;
  if (requirements.length !== 2 || a?.requiredCount == null || b?.requiredCount == null) throw new Error(`Anteile der Challenge ${row.id} fehlen`);
  const startedAt = row.startedAt!;
  const endsAt = row.endsAt!;
  const completions = await tx
    .select({ personId: dailyGoalCompletion.personId, baustein: dailyGoalCompletion.baustein, firstCompletedAt: dailyGoalCompletion.firstCompletedAt })
    .from(dailyGoalCompletion)
    .where(
      and(
        inArray(dailyGoalCompletion.personId, [a.personId, b.personId]),
        gte(dailyGoalCompletion.firstCompletedAt, startedAt),
        lt(dailyGoalCompletion.firstCompletedAt, endsAt),
        ...(knownBefore === null ? [] : [lt(dailyGoalCompletion.createdAt, knownBefore)]),
      ),
    );
  const template = challengeTemplateOf(row.templateKey);
  const window = { startedAt: iso(startedAt), endsAt: iso(endsAt) };
  const countOf = (personId: string) =>
    challengeCount(
      template,
      window,
      completions.filter((completion) => completion.personId === personId).map(({ baustein, firstCompletedAt }) => ({ baustein: BausteinKey.parse(baustein), firstCompletedAt: iso(firstCompletedAt) })),
    );
  const progress = challengeProgress([
    { count: countOf(a.personId), required: a.requiredCount },
    { count: countOf(b.personId), required: b.requiredCount },
  ]);
  return { ...progress, requirements: [a, b] };
}

/** Insel der Kopplung; sie entsteht mit der Kopplung (`couple.ts`). */
async function islandOf(tx: DbExecutor, couplingId: string): Promise<EntityId> {
  const [found] = await tx.select({ id: island.id }).from(island).where(eq(island.couplingId, couplingId));
  if (found === undefined) throw new Error(`Insel der Kopplung ${couplingId} fehlt`);
  return EntityId.parse(found.id);
}

/** Gemeinsames Ereignis eines Challenge-Übergangs für „Neu bei euch“; idempotent über den Anlassschlüssel. */
async function sharedEvent(tx: DbExecutor, row: Pick<ChallengeRow, 'id' | 'couplingId' | 'templateKey'>, step: ChallengeStep, occurredAt: Date, at: Date) {
  const islandId = await islandOf(tx, row.couplingId);
  const occasionKey = challengeOccasionKey(row.id, step);
  const id = islandEventId(islandId, occasionKey);
  const type: SharedEventType = `challenge_${step}`;
  await changeWriter(tx, at)({ entityType: 'island_event', couplingId: row.couplingId }, async (stamp) => {
    await tx
      .insert(islandEvent)
      .values({ id, islandId, couplingId: row.couplingId, type, templateKey: row.templateKey, responsiblePersonId: null, occasionKey, status: 'abgeschlossen', reward: null, occurredAt, ...stamp });
    return id;
  });
  return { islandId, eventId: id };
}

/** Ereignis „Challenge gestartet“ mit der Annahme; liefert seine kanonische Änderung. */
export async function challengeStartedChanges(tx: DbExecutor, row: Pick<ChallengeRow, 'id' | 'couplingId' | 'templateKey'>, at: Date): Promise<CanonicalChange[]> {
  const { eventId } = await sharedEvent(tx, row, 'gestartet', at, at);
  return [await canonicalAfterWrite(tx, islandEventEntity, eventId)];
}

/**
 * Beendet die Challenge mit Ergebnis und Stufe, macht beide Teilzeilen zu Löschmarkierungen und legt das
 * gemeinsame Ereignis an; bei Erfolg dazu Deko und Intents. Liefert die kanonischen Änderungen, die `actor`
 * lesen darf: Challenge, eigene Löschmarkierung, Ereignis und Deko beider.
 */
async function end(
  tx: DbExecutor,
  row: ChallengeRow,
  { status, progress, endedAt, at, actor }: Readonly<{ status: EndedChallengeStatus; progress: Progress; endedAt: Date; at: Date; actor: string | null }>,
): Promise<CanonicalChange[]> {
  const template = challengeTemplateOf(row.templateKey);
  const { stage, requirements } = progress;
  const write = changeWriter(tx, at);
  await write({ entityType: 'challenge', couplingId: row.couplingId }, async (stamp) => {
    await tx
      .update(challenge)
      .set({ status, endedAt, commonStage: stage, challengeDecoKey: status === 'geschafft' ? template.deko : null, ...updated(stamp) })
      .where(eq(challenge.id, row.id));
    return row.id;
  });
  for (const requirement of requirements) {
    const serverVersion = await nextServerVersion(tx);
    await tx.update(challengeRequirement).set({ requiredCount: null, deletedAt: at, updatedAt: at, serverVersion }).where(eq(challengeRequirement.id, requirement.id));
    await recordChange(tx, { position: serverVersion, entityType: 'challenge_requirement', entityId: requirement.id, operation: 'delete', ownerPersonId: requirement.personId, createdAt: at });
  }
  const { islandId, eventId } = await sharedEvent(tx, row, status, endedAt, at);

  const changes: CanonicalChange[] = [];
  changes.push(await canonicalAfterWrite(tx, challengeEntity, EntityId.parse(row.id)));
  if (actor !== null) changes.push(await canonicalAfterWrite(tx, challengeRequirementEntity, challengeRequirementId(EntityId.parse(row.id), EntityId.parse(actor))));
  changes.push(await canonicalAfterWrite(tx, islandEventEntity, eventId));
  if (status !== 'geschafft') return changes;

  const members = requirements.map((requirement) => EntityId.parse(requirement.personId));
  for (const personId of members) {
    const decoId = challengeDecoId(EntityId.parse(row.id), personId);
    await write({ entityType: 'island_object', couplingId: row.couplingId }, async (stamp) => {
      await tx.insert(islandObject).values({ id: decoId, islandId, couplingId: row.couplingId, ownerPersonId: personId, catalogKey: template.deko, origin: 'challenge', level: 1, fieldId: null, ...stamp });
      return decoId;
    });
    changes.push(await canonicalAfterWrite(tx, islandObjectEntity, decoId));
    await insertNotificationIntent(tx, {
      intentId: notificationIntentId({ sourceEventId: EntityId.parse(row.id), recipientPersonId: personId, type: 'challenge_erfolg' }),
      sourceEventId: row.id,
      recipientPersonId: personId,
      type: 'challenge_erfolg',
      messageKey: 'challenge_erfolg',
      createdAt: iso(at),
      payload: { challengeId: row.id, templateKey: row.templateKey },
    });
  }
  return changes;
}

/** Schreibt eine abgelaufene, gesperrte Challenge fest: Ende ist ihr Ende, gezählt wird, was der Server bis dahin kannte. */
async function expire(tx: DbExecutor, row: ChallengeRow, at: Date, actor: string | null): Promise<CanonicalChange[]> {
  const endsAt = row.endsAt!;
  const progress = await progressOf(tx, row, endsAt);
  // Geschafft wäre sie schon mit dem letzten Push; der Zweig hält die Regel nur auch hier ein.
  return end(tx, row, { status: progress.achieved ? 'geschafft' : 'abgelaufen', progress, endedAt: endsAt, at, actor });
}

const running = (row: ChallengeRow, at: Date) => challengeRunning(iso(row.endsAt!), iso(at));

/**
 * Wertet nach einer neuen Tageszielerfüllung die aktive Challenge der Person neu aus: geschafft, abgelaufen
 * oder nur eine neue gemeinsame Stufe. Liefert die kanonischen Änderungen für die Antwort an `personId`.
 */
export async function evaluateChallenge(tx: DbExecutor, personId: EntityId, at: Date): Promise<CanonicalChange[]> {
  const couplingId = await activeCouplingOf(tx, personId);
  const row = couplingId === null ? undefined : await lockedActive(tx, couplingId);
  if (row === undefined) return [];
  if (!running(row, at)) return expire(tx, row, at, personId);
  const progress = await progressOf(tx, row, null);
  if (progress.achieved) return end(tx, row, { status: 'geschafft', progress, endedAt: at, at, actor: personId });
  const { stage } = progress;
  if (stage === row.commonStage) return [];
  await changeWriter(tx, at)({ entityType: 'challenge', couplingId: row.couplingId }, async (stamp) => {
    await tx.update(challenge).set({ commonStage: stage, ...updated(stamp) }).where(eq(challenge.id, row.id));
    return row.id;
  });
  return [await canonicalAfterWrite(tx, challengeEntity, EntityId.parse(row.id))];
}

/** Schreibt die abgelaufene Challenge einer Kopplung fest; idempotent, ab ihrem Ende. */
export async function expireChallengesOf(tx: DbExecutor, couplingId: string, at: Date): Promise<void> {
  const [due] = await tx
    .select({ id: challenge.id })
    .from(challenge)
    .where(and(eq(challenge.couplingId, couplingId), eq(challenge.status, 'aktiv'), lte(challenge.endsAt, at)));
  if (due === undefined) return;
  const row = await lockedActive(tx, couplingId);
  if (row !== undefined && !running(row, at)) await expire(tx, row, at, null);
}

/**
 * `endChallenge`: Die laufende Challenge endet sofort als `beendet`. Eine nicht mehr laufende lehnt der Befehl
 * mit `conflict` ab, auch eine schon abgelaufene, die noch kein Pull festgeschrieben hat: Die Ablehnung rollt
 * die Teiloperation zurück, den Ablauf schreibt der nächste Vor-Pull-Schritt fest.
 */
export async function endChallengeNow(tx: DbExecutor, { challengeId, personId, at }: Readonly<{ challengeId: EntityId; personId: EntityId; at: Date }>) {
  const [row] = await tx.select().from(challenge).where(eq(challenge.id, challengeId)).for('update');
  if (row?.status !== 'aktiv' || !running(row, at)) throw new CommandRejection('conflict');
  return end(tx, row, { status: 'beendet', progress: await progressOf(tx, row, null), endedAt: at, at, actor: personId });
}

/** Entkoppeln: Eine laufende Challenge endet neutral als `beendet`, eine schon abgelaufene als `abgelaufen`. */
export async function endOnUncoupling(tx: DbExecutor, couplingId: EntityId, at: Date): Promise<void> {
  const row = await lockedActive(tx, couplingId);
  if (row === undefined) return;
  if (!running(row, at)) {
    await expire(tx, row, at, null);
    return;
  }
  await end(tx, row, { status: 'beendet', progress: await progressOf(tx, row, null), endedAt: at, at, actor: null });
}

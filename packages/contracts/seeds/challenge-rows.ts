import { indexCatalog, type ChallengeTemplate } from '@abnehm/game-rules/catalog';
import { challengeCount, challengeEndsAt, challengeOccasionKey, challengeProgress, challengeProposalExpiresAt, type ChallengeStep } from '@abnehm/game-rules/challenges';
import { gameCatalog } from '@abnehm/game-rules/content';

import { BausteinKey, EntityId, Instant } from '../src/base.ts';
import type { CommonStage, EndedChallengeStatus } from '../src/island.ts';
import { challengeDecoId, challengeRequirementId, islandEventId } from '../src/island-records.ts';
import type { SeedEntity, SeedPart } from './build.ts';
import { seedIds } from './ids.ts';
import { seedCreated } from './rows.ts';

// Bausteine gestarteter Challenges für die Seed-Szenarien (Spezifikation 4, Abschnitte 10 und 13; #211): die
// Challenge der Kopplung, die festgeschriebenen Anteile je Person, die gemeinsamen Ereignisse, die Deko und die
// Intents eines Erfolgs, so wie die Übergänge auf dem Server sie schreiben. Stand und Stufe rechnen sie mit den
// Spielregeln aus den Tageszielerfüllungen des Szenarios nach, damit ein Push zur Uhr des Manifests nichts ändert.

const catalog = indexCatalog(gameCatalog);
const couplingId = seedIds.coupling.philippAnna;
const islandId = EntityId.parse(seedIds.island.philippAnna);
const persons = [
  { key: 'philipp', personId: seedIds.person.philipp },
  { key: 'anna', personId: seedIds.person.anna },
] as const;

function templateOf(templateKey: string): ChallengeTemplate {
  const found = catalog.find('challenge_vorlage', templateKey);
  if (found.type !== 'found') throw new Error(`Seed: Challenge-Vorlage ${templateKey} fehlt`);
  return found.entry;
}

/** Eine gestartete Challenge: Philipp hat vorgeschlagen, Anna angenommen. */
export type SeedChallenge = Readonly<{
  id: string;
  templateKey: string;
  proposedAt: string;
  /** Annahme beim Server; Ende sieben mal 24 Stunden später. */
  startedAt: string;
  /** Festgeschriebener Anteil je Person, wie ihn die Annahme aus dem Wochenplan rechnet. */
  required: Readonly<{ philipp: number; anna: number }>;
}>;

export const challengeEndOf = (challenge: SeedChallenge) => challengeEndsAt(Instant.parse(challenge.startedAt));

type Completion = Readonly<{ personId: string; baustein: BausteinKey; firstCompletedAt: Instant; createdAt: string }>;

/** Die Tageszielerfüllungen eines Szenarios, wie der Auswerter sie liest. */
export function completionsOf(parts: readonly SeedPart[]): Completion[] {
  return parts.flatMap((part) =>
    part.entities
      .filter((entity) => entity.table === 'daily_goal_completion')
      .map(({ row }) => ({
        personId: String(row.person_id),
        baustein: BausteinKey.parse(row.baustein),
        firstCompletedAt: Instant.parse(String(row.first_completed_at)),
        createdAt: String(row.created_at),
      })),
  );
}

/**
 * Stand je Person und gemeinsame Stufe, gezählt wie auf dem Server: Erfüllungen im Zeitraum, die der Server vor
 * `knownBefore` kannte.
 */
export function seedProgress(challenge: SeedChallenge, completions: readonly Completion[], knownBefore: string) {
  const window = { startedAt: Instant.parse(challenge.startedAt), endsAt: challengeEndOf(challenge) };
  const template = templateOf(challenge.templateKey);
  const shares = persons.map(({ key, personId }) => ({
    count: challengeCount(template, window, completions.filter((completion) => completion.personId === personId && completion.createdAt < knownBefore)),
    required: challenge.required[key],
  }));
  return { counts: shares.map((share) => share.count), ...challengeProgress([shares[0]!, shares[1]!]) };
}

/** Die Challenge-Zeile, laufend oder mit Ergebnis. */
export function challengeEntity(challenge: SeedChallenge, state: Readonly<{ status: 'aktiv' | EndedChallengeStatus; stage: CommonStage; endedAt: string | null; updatedAt: string }>): SeedEntity {
  return {
    table: 'challenge',
    entityType: 'challenge',
    couplingId,
    row: {
      id: challenge.id,
      coupling_id: couplingId,
      template_key: challenge.templateKey,
      proposer_person_id: seedIds.person.philipp,
      status: state.status,
      proposed_at: challenge.proposedAt,
      proposal_expires_at: challengeProposalExpiresAt(Instant.parse(challenge.proposedAt)),
      started_at: challenge.startedAt,
      ends_at: challengeEndOf(challenge),
      ended_at: state.endedAt,
      common_stage: state.stage,
      challenge_deco_key: state.status === 'geschafft' ? templateOf(challenge.templateKey).deko : null,
      created_at: challenge.proposedAt,
      updated_at: state.updatedAt,
      deleted_at: null,
    },
  };
}

/** Die festgeschriebenen Anteile beider; nach dem Ende Löschmarkierungen ohne Nutzlast. */
export function requirementEntities(challenge: SeedChallenge, deletedAt: string | null = null): SeedEntity[] {
  return persons.map(({ key, personId }) => ({
    table: 'challenge_requirement',
    entityType: 'challenge_requirement',
    ownerPersonId: personId,
    row: {
      id: challengeRequirementId(EntityId.parse(challenge.id), EntityId.parse(personId)),
      challenge_id: challenge.id,
      coupling_id: couplingId,
      person_id: personId,
      required_count: deletedAt === null ? challenge.required[key] : null,
      created_at: challenge.startedAt,
      updated_at: deletedAt ?? challenge.startedAt,
      deleted_at: deletedAt,
    },
  }));
}

/** Gemeinsames Ereignis eines Übergangs für „Neu bei euch“. */
export function challengeEventEntity(challenge: SeedChallenge, step: ChallengeStep, occurredAt: string, createdAt: string = occurredAt): SeedEntity {
  const occasionKey = challengeOccasionKey(challenge.id, step);
  return {
    table: 'island_event',
    entityType: 'island_event',
    couplingId,
    row: {
      id: islandEventId(islandId, occasionKey),
      island_id: islandId,
      coupling_id: couplingId,
      type: `challenge_${step}`,
      template_key: challenge.templateKey,
      responsible_person_id: null,
      occasion_key: occasionKey,
      status: 'abgeschlossen',
      reward: null,
      occurred_at: occurredAt,
      ...seedCreated(createdAt),
    },
  };
}

/** Die Challenge-Deko eines Erfolgs im Lager beider. */
export function decoEntities(challenge: SeedChallenge, at: string): SeedEntity[] {
  return persons.map(({ personId }) => ({
    table: 'island_object',
    entityType: 'island_object',
    couplingId,
    row: {
      id: challengeDecoId(EntityId.parse(challenge.id), EntityId.parse(personId)),
      island_id: islandId,
      coupling_id: couplingId,
      owner_person_id: personId,
      catalog_key: templateOf(challenge.templateKey).deko,
      origin: 'challenge',
      level: 1,
      field_id: null,
      ...seedCreated(at),
    },
  }));
}

/**
 * Eine laufende Challenge samt Teilzeilen und Ereignis „gestartet“, die Stufe nachgerechnet aus `completions`
 * zur Uhr `now`.
 */
export function runningChallengePart(challenge: SeedChallenge, completions: readonly Completion[], now: string): SeedPart {
  const { stage, achieved } = seedProgress(challenge, completions, now);
  if (achieved) throw new Error(`Seed: Challenge ${challenge.id} wäre schon geschafft`);
  return {
    area: 'spiel',
    entities: [
      challengeEntity(challenge, { status: 'aktiv', stage, endedAt: null, updatedAt: lastChange(challenge, completions, now) }),
      ...requirementEntities(challenge),
      challengeEventEntity(challenge, 'gestartet', challenge.startedAt),
    ],
  };
}

/**
 * Eingang der Erfüllung, mit der beide Anteile erfüllt waren: Dann ist die Challenge geschafft. `null`, wenn das bis
 * zum Ende nicht geschah.
 */
export function achievedAt(challenge: SeedChallenge, completions: readonly Completion[]): string | null {
  const endsAt = challengeEndOf(challenge);
  const pushes = [...new Set(completions.map((completion) => completion.createdAt).filter((at) => at > challenge.startedAt && at < endsAt))].sort();
  return pushes.find((at) => seedProgress(challenge, completions, `${at}\u0000`).achieved) ?? null;
}

/**
 * Letzte Änderung der laufenden Challenge: die Annahme oder der letzte Push, der die Stufe geändert hat. Gezählt
 * wird je Erfüllung in Eingangsreihenfolge, wie der Auswerter bei jedem Push.
 */
function lastChange(challenge: SeedChallenge, completions: readonly Completion[], now: string): string {
  let at = challenge.startedAt;
  let stage = seedProgress(challenge, completions, challenge.startedAt).stage;
  const window = completions.filter((completion) => completion.createdAt > challenge.startedAt && completion.createdAt < now).map((completion) => completion.createdAt);
  for (const createdAt of [...new Set(window)].sort()) {
    const next = seedProgress(challenge, completions, `${createdAt}\u0000`).stage;
    if (next !== stage) [at, stage] = [createdAt, next];
  }
  return at;
}

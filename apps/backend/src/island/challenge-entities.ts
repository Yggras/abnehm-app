import { ChallengeRecord, ChallengeRequirementRecord } from '@abnehm/contracts/island-records';

import { challenge, challengeRequirement } from '../db/schema/index.ts';
import { iso, isoOrNull, serverManaged } from '../sync/registry.ts';

// Gemeinsame Challenges im Sync (Spezifikation 4, Abschnitt 10): die Challenge der Kopplung und der
// festgeschriebene Anteil je Person. Beide entstehen und ändern sich nur in den Fachbefehlen und
// Übergängen von `challenges.ts` und `challenge-outcomes.ts`.

/** Challenge der Kopplung: beide aktiven Mitglieder lesen sie; nur die Fachbefehle und Übergänge ändern sie. */
export const challengeEntity = serverManaged({
  entityType: 'challenge',
  resource: 'challenge',
  table: challenge,
  record: (row) =>
    ChallengeRecord.parse({
      couplingId: row.couplingId,
      templateKey: row.templateKey,
      proposerPersonId: row.proposerPersonId,
      status: row.status,
      proposedAt: iso(row.proposedAt),
      proposalExpiresAt: iso(row.proposalExpiresAt),
      startedAt: isoOrNull(row.startedAt),
      endsAt: isoOrNull(row.endsAt),
      endedAt: isoOrNull(row.endedAt),
      commonStage: row.commonStage,
      challengeDecoKey: row.challengeDecoKey,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    }),
});

/**
 * Festgeschriebener Anteil einer Person: lesbar nur für sie (Regel `personenstand`). Nach dem Ende wird die
 * Zeile eine Löschmarkierung ohne Nutzlast (#211); deren Inhalt liest der Sync nicht.
 */
export const challengeRequirementEntity = serverManaged({
  entityType: 'challenge_requirement',
  resource: 'challenge_requirement',
  table: challengeRequirement,
  record: (row) =>
    row.deletedAt !== null
      ? {}
      : ChallengeRequirementRecord.parse({
          challengeId: row.challengeId,
          couplingId: row.couplingId,
          personId: row.personId,
          requiredCount: row.requiredCount,
          createdAt: iso(row.createdAt),
          updatedAt: iso(row.updatedAt),
        }),
});

export const challengeSyncEntities = [challengeEntity, challengeRequirementEntity] as const;

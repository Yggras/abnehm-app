import { z } from 'zod';

import { CatalogKey, EntityId, Instant } from './base.ts';
import { uuidV5 } from './ids.ts';
import { ChallengeStatus, CommonStage, IslandEventKind, IslandRole, MomoSlot } from './island.ts';
import { SharedEventType } from './wir.ts';

// Kanonische Datensätze der Inselinhalte im Sync (Spezifikation 0, Abschnitt 8 „Energie, Insel und
// Spiel“). Sie gehören der Kopplung und entstehen nur serverseitig, etwa beim Schlüpfen (Spezifikation 4,
// Abschnitt 7); ein generisches Upsert gibt es nicht. Die ID trägt der Datensatz nicht, sie ist die
// Entitäts-ID der Änderung. Den Inselfortschritt überträgt `IslandProgress` aus `island.ts`.

const owned = { islandId: EntityId, couplingId: EntityId };

/** Bauplanfreischaltung: Insel, Katalogschlüssel, Grund und Zeitpunkt; unveränderlich. */
export const BlueprintUnlockRecord = z.strictObject({
  ...owned,
  catalogKey: CatalogKey,
  reason: z.enum(['start', 'level', 'entdeckung', 'besucher']),
  unlockedAt: Instant,
  createdAt: Instant,
});
export type BlueprintUnlockRecord = z.infer<typeof BlueprintUnlockRecord>;

/** Gebietsfreischaltung: Gebiet bzw. Ausprägung einer Landschaftsvorlage ab Level 4; unveränderlich. */
export const AreaUnlockRecord = z.strictObject({
  ...owned,
  areaKey: CatalogKey,
  level: z.int().min(4),
  unlockedAt: Instant,
  createdAt: Instant,
});
export type AreaUnlockRecord = z.infer<typeof AreaUnlockRecord>;

/** Inselfeld `‹gebiet›:‹x›:‹y›` aus dem Spielkatalog; ohne Besitzer bei Strand, Lichtung und Gemeinschaftsplatz. */
export const IslandFieldRecord = z.strictObject({
  ...owned,
  fieldKey: z.string().regex(/^[a-z][a-z0-9_]*:-?\d+:-?\d+$/),
  ownerPersonId: EntityId.nullable(),
  createdAt: Instant,
});
export type IslandFieldRecord = z.infer<typeof IslandFieldRecord>;

/** Herkunft eines Inselobjekts: mit Energie gebaut oder als Deko aus Besuch, Entdeckung, Jahreszeit oder Challenge. */
export const IslandObjectOrigin = z.enum(['gebaut', 'besucher', 'entdeckung', 'jahreszeit', 'challenge']);
export type IslandObjectOrigin = z.infer<typeof IslandObjectOrigin>;

/**
 * Inselobjekt: gebauter Bauplan oder Deko einer Person, Stufe 1–3. Es belegt höchstens ein Feld; ohne
 * Feld liegt es im Lager seines Besitzers (Spezifikation 0, Abschnitt 8). Die zugehörige Energiebuchung
 * verweist auf das Objekt, nicht umgekehrt; sie liest nur ihr Eigentümer.
 */
export const IslandObjectRecord = z.strictObject({
  ...owned,
  ownerPersonId: EntityId,
  catalogKey: CatalogKey,
  origin: IslandObjectOrigin,
  level: z.int().min(1).max(3),
  /** Belegtes Inselfeld; `null` im Lager. */
  fieldId: EntityId.nullable(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type IslandObjectRecord = z.infer<typeof IslandObjectRecord>;

/** Gemeinschaftsprojekt mit festgeschriebenem Bedarf je Anteil; fertig genau mit Abschlusszeitpunkt. */
export const CommunityProjectRecord = z
  .strictObject({
    ...owned,
    sequenceNumber: z.int().positive(),
    templateKey: CatalogKey,
    buildNeed: z.int().positive(),
    natureNeed: z.int().positive(),
    status: z.enum(['aktiv', 'fertig']),
    completedAt: Instant.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .refine((project) => (project.status === 'fertig') === (project.completedAt !== null), {
    message: '`completedAt` genau bei fertigen Projekten',
    path: ['completedAt'],
  });
export type CommunityProjectRecord = z.infer<typeof CommunityProjectRecord>;

/**
 * Projekteinzahlung (Spezifikation 0, Abschnitt 8; #208): Projekt, Person mit ihrer Rolle zum Zeitpunkt der
 * Einzahlung, Betrag und die zugehörige `project_contribution_debit`; unveränderlich. Sie gehört der Person
 * und kommt nur zu ihr; der Partner sieht den gemeinsamen Stand nur als Stufe im Inselfortschritt.
 */
export const ProjectContributionRecord = z.strictObject({
  communityProjectId: EntityId,
  personId: EntityId,
  role: IslandRole,
  amount: z.int().positive(),
  energyBookingId: EntityId,
  commandId: EntityId,
  createdAt: Instant,
});
export type ProjectContributionRecord = z.infer<typeof ProjectContributionRecord>;

/**
 * Insel-Ereignis: die Arten aus Spezifikation 4, Abschnitt 9, und die gemeinsamen Ereignisse für „Neu
 * bei euch“ (`SharedEventType`), etwa „Momo ist geschlüpft“. Den Stand je Person führt `island_event_state`.
 */
export const IslandEventRecord = z.strictObject({
  ...owned,
  type: z.union([IslandEventKind, SharedEventType]),
  templateKey: CatalogKey.nullable(),
  /** Zuständige Person bei personenbezogenen Ereignissen (Besucher, Momos Wunsch). */
  responsiblePersonId: EntityId.nullable(),
  /** Eindeutig je Insel (Spezifikation 0, Abschnitt 8). */
  occasionKey: z.string().min(1).max(200),
  status: z.enum(['offen', 'erfuellbar', 'abgeschlossen']),
  reward: z.record(z.string(), z.unknown()).nullable(),
  occurredAt: Instant,
  createdAt: Instant,
  updatedAt: Instant,
});
export type IslandEventRecord = z.infer<typeof IslandEventRecord>;

/**
 * Stand eines Insel-Ereignisses für eine Person: gesehen und abgeholt. Er gehört der Person und ändert
 * sich nur über `markEventsSeen` und `claimEventReward` (Spezifikation 0, Abschnitt 8). Der Server legt ihn
 * mit dem Ereignis an, für die zuständige Person bzw. bei gemeinsamen Ereignissen für beide.
 */
export const IslandEventStateRecord = z
  .strictObject({
    islandEventId: EntityId,
    personId: EntityId,
    seenAt: Instant.nullable(),
    claimedAt: Instant.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .refine((state) => state.claimedAt === null || state.seenAt !== null, {
    message: 'Abgeholt ist auch gesehen',
    path: ['seenAt'],
  });
export type IslandEventStateRecord = z.infer<typeof IslandEventStateRecord>;

const islandEventNamespace = 'a3c1f0e2-5b7d-4e9a-8c6f-1d2e3f4a5b67';
const islandEventStateNamespace = 'a3c1f0e2-5b7d-4e9a-8c6f-1d2e3f4a5b68';
const eventRewardNamespace = 'a3c1f0e2-5b7d-4e9a-8c6f-1d2e3f4a5b69';

/** ID eines Insel-Ereignisses aus Insel und Anlassschlüssel; eine wiederholte Erzeugung trifft dieselbe Zeile. */
export function islandEventId(islandId: EntityId, occasionKey: string): EntityId {
  return EntityId.parse(uuidV5(islandEventNamespace, `${islandId}:${occasionKey}`));
}

/** ID des Ereignisstands einer Person; Gerät und Server kennen sie ohne Rückfrage. */
export function islandEventStateId(islandEventId: EntityId, personId: EntityId): EntityId {
  return EntityId.parse(uuidV5(islandEventStateNamespace, `${islandEventId}:${personId}`));
}

/**
 * ID der Belohnung eines Ereignisstands: Freischaltung oder Inselobjekt. Gerät und Server vergeben dieselbe,
 * damit eine offline vorläufig abgeholte Belohnung auf zwei Geräten genau einmal entsteht. Bringt ein
 * Ereignis mehrere Stücke, etwa die Entdeckungs-Deko eines Gebiets (#204), trägt das `index`-te Stück die ID
 * mit diesem Index; das erste behält die ID ohne Index.
 */
export function eventRewardId(islandEventStateId: EntityId, index = 0): EntityId {
  if (!Number.isInteger(index) || index < 0) throw new RangeError(`Index einer Belohnung muss eine ganze Zahl ab 0 sein: ${index}`);
  return EntityId.parse(uuidV5(eventRewardNamespace, index === 0 ? islandEventStateId : `${islandEventStateId}:${index}`));
}

const islandContentNamespace = 'a3c1f0e2-5b7d-4e9a-8c6f-1d2e3f4a5b6b';

/**
 * ID einer Inselzeile, die je Insel über ihren Schlüssel eindeutig ist: Gebietsfreischaltung (Gebiet), Inselfeld
 * (Feldschlüssel), Bauplanfreischaltung (Katalogschlüssel) oder Momo-Ausstattung (Stelle). Server, Geräte und Seeds
 * vergeben so dieselbe ID, ohne Rückfrage (#204, #206).
 */
export function islandContentId(
  entityType: 'area_unlock' | 'island_field' | 'blueprint_unlock' | 'community_project' | 'momo_outfit',
  islandId: EntityId,
  key: string,
): EntityId {
  return EntityId.parse(uuidV5(islandContentNamespace, `${entityType}:${islandId}:${key}`));
}

/**
 * Momo-Accessoire (Spezifikation 0, Abschnitt 8; Spezifikation 4, Abschnitt 6; #206): ein Stück im gemeinsamen
 * Schrank, eindeutig je Insel und Katalogschlüssel. Es entsteht nur als Belohnung von Momos Wunsch, gehört dem
 * Paar und ist unveränderlich. Die ID ist die der Belohnung (`eventRewardId`), Gerät und Server kennen sie also.
 */
export const MomoAccessoryRecord = z.strictObject({
  ...owned,
  catalogKey: CatalogKey,
  /** Momos Wunsch, der das Stück gebracht hat. */
  sourceEventId: EntityId,
  receivedAt: Instant,
  createdAt: Instant,
});
export type MomoAccessoryRecord = z.infer<typeof MomoAccessoryRecord>;

/**
 * Momo-Ausstattung je Insel und Stelle (Spezifikation 0, Abschnitt 8; #206): das getragene Accessoire oder
 * keines. Geändert nur über `dressMomo`, Last-Write-Wins; die ID ist `momoOutfitId(islandId, slot)`.
 */
export const MomoOutfitRecord = z.strictObject({
  ...owned,
  slot: MomoSlot,
  accessoryKey: CatalogKey.nullable(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type MomoOutfitRecord = z.infer<typeof MomoOutfitRecord>;

/** ID der Momo-Ausstattung einer Stelle; Gerät und Server legen sie ohne Rückfrage unter derselben ID an. */
export function momoOutfitId(islandId: EntityId, slot: MomoSlot): EntityId {
  return islandContentId('momo_outfit', islandId, slot);
}

const startedStatuses: readonly ChallengeStatus[] = ['aktiv', 'geschafft', 'abgelaufen', 'beendet'];
const openStatuses: readonly ChallengeStatus[] = ['vorgeschlagen', 'aktiv'];

/**
 * Gemeinsame Challenge der Kopplung (Spezifikation 0, Abschnitt 8; Spezifikation 4, Abschnitt 10): Vorlage,
 * vorschlagende Person, Status, Vorschlags-, Start- und Endzeit, gemeinsame Stufe und Challenge-Deko. Ein
 * Vorschlag wird aktiv, abgelehnt, zurückgezogen oder verfällt; eine aktive Challenge endet geschafft,
 * abgelaufen oder beendet. Nur der Server ändert sie. Die festgeschriebenen Anteile stehen je Person in
 * `ChallengeRequirementRecord`; einen Partneranteil enthält die Challenge nie.
 */
export const ChallengeRecord = z
  .strictObject({
    couplingId: EntityId,
    templateKey: CatalogKey,
    proposerPersonId: EntityId,
    status: ChallengeStatus,
    proposedAt: Instant,
    /** Verfall des Vorschlags, 48 Stunden nach `proposedAt`. */
    proposalExpiresAt: Instant,
    /** Annahmezeit beim Server; gesetzt genau ab dem Start. */
    startedAt: Instant.nullable(),
    /** Start plus 7 × 24 Stunden; gesetzt genau mit `startedAt`. */
    endsAt: Instant.nullable(),
    /** Gesetzt genau, sobald die Challenge oder der Vorschlag nicht mehr offen ist. */
    endedAt: Instant.nullable(),
    commonStage: CommonStage.nullable(),
    challengeDecoKey: CatalogKey.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .refine((record) => (record.startedAt !== null) === startedStatuses.includes(record.status) && (record.startedAt === null) === (record.endsAt === null), {
    message: 'Start und Ende genau bei gestarteten Challenges',
    path: ['startedAt'],
  })
  .refine((record) => (record.endedAt === null) === openStatuses.includes(record.status), {
    message: '`endedAt` genau bei beendeten Vorschlägen und Challenges',
    path: ['endedAt'],
  });
export type ChallengeRecord = z.infer<typeof ChallengeRecord>;

/**
 * Festgeschriebener Challenge-Anteil einer Person: eigentümerlesbare Teilzeile der Challenge, die die
 * Annahme anlegt (Spezifikation 4, Abschnitt 10). Nach dem Ende wird sie per Löschmarkierung ohne
 * Nutzlast beendet (#211).
 */
export const ChallengeRequirementRecord = z.strictObject({
  challengeId: EntityId,
  couplingId: EntityId,
  personId: EntityId,
  requiredCount: z.int().positive(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type ChallengeRequirementRecord = z.infer<typeof ChallengeRequirementRecord>;

const challengeRequirementNamespace = 'a3c1f0e2-5b7d-4e9a-8c6f-1d2e3f4a5b6a';

/** ID der Teilzeile einer Person; eine wiederholte Annahme trifft dieselbe Zeile. */
export function challengeRequirementId(challengeId: EntityId, personId: EntityId): EntityId {
  return EntityId.parse(uuidV5(challengeRequirementNamespace, `${challengeId}:${personId}`));
}

const challengeDecoNamespace = 'b7e2d4a1-9c3f-4b8e-a5d6-2f1e0c9b8a7d';

/**
 * ID der Challenge-Deko einer Person aus einer geschafften Challenge (#211): je Challenge und Person genau
 * ein Inselobjekt im Lager, bei einer Wiederholung derselben Vorlage also ein weiteres.
 */
export function challengeDecoId(challengeId: EntityId, personId: EntityId): EntityId {
  return EntityId.parse(uuidV5(challengeDecoNamespace, `${challengeId}:${personId}`));
}

/** Belohnung eines Besuchers: ein Besucher-Bauplan für die Insel oder Deko ins Lager der Person. */
export const VisitorReward = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('bauplan'), key: CatalogKey }),
  z.strictObject({ type: z.literal('deko'), key: CatalogKey }),
]);
export type VisitorReward = z.infer<typeof VisitorReward>;

/**
 * Inhalt von `reward` bei einem Besucher mit Wunsch (Spezifikation 4, Abschnitt 9): der gewünschte Bauplan
 * und die Belohnung. Spezifikation 0, Abschnitt 8, kennt für das Ereignis kein eigenes Bedingungsfeld; die
 * Bedingung steht deshalb mit der Belohnung im Feld `reward`. Bis zum Abholen ist die Belohnung geplant,
 * danach die tatsächlich gewährte.
 */
export const VisitorEventDetails = z.strictObject({
  wish: z.strictObject({ type: z.literal('bauplan_bauen'), blueprintKey: CatalogKey }),
  reward: VisitorReward,
});
export type VisitorEventDetails = z.infer<typeof VisitorEventDetails>;

/**
 * Inhalt von `reward` bei einer Entdeckung (Spezifikation 4, Abschnitt 9; #204): das freigeschaltete Gebiet,
 * die Entdeckungs-Baupläne, die mit dem Ereignis für die Insel freigeschaltet sind, und die Entdeckungs-Deko,
 * die jede Person einzeln abholt. Endlose Gebiete bringen keine Deko.
 */
export const DiscoveryEventDetails = z.strictObject({
  areaKey: CatalogKey,
  blueprints: z.array(CatalogKey),
  deko: z.array(CatalogKey),
});
export type DiscoveryEventDetails = z.infer<typeof DiscoveryEventDetails>;

/**
 * Inhalt von `reward` bei Momos Wunsch (Spezifikation 4, Abschnitt 9; #206): die Bedingung, ein Objekt neu in die
 * eigene Ecke zu stellen, und das Accessoire, das Momo sich wünscht. Wie beim Besucher steht die Bedingung mit
 * der Belohnung im Feld `reward` (Spezifikation 0, Abschnitt 8, kennt kein eigenes Bedingungsfeld).
 */
export const MomoWishDetails = z.strictObject({
  wish: z.strictObject({ type: z.literal('objekt_in_ecke') }),
  reward: z.strictObject({ type: z.literal('accessoire'), key: CatalogKey }),
});
export type MomoWishDetails = z.infer<typeof MomoWishDetails>;

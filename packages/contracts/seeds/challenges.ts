import { EntityId, LocalDate } from '../src/base.ts';
import { notificationIntentId } from '../src/notifications.ts';
import { weeklyPlanVersionId } from '../src/plan.ts';
import { buildSeedState, changedOnServer, pulledBy, type SeedEntity, type SeedPart } from './build.ts';
import {
  achievedAt,
  challengeEndOf,
  challengeEntity,
  challengeEventEntity,
  completionsOf,
  decoEntities,
  requirementEntities,
  runningChallengePart,
  seedProgress,
  type SeedChallenge,
} from './challenge-rows.ts';
import { gekoppeltExtensions, gekoppeltExtensionsOhneGeschenk, gekoppeltOhneChallengeParts as gekoppeltParts, vorDemSchluepfenParts } from './gekoppelt.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedExtensions, SeedManifest, type SeedRow, type SeedState } from './manifest.ts';
import { seedCreated, seedWeeklyPlan } from './rows.ts';

// Szenarien der gemeinsamen Challenges (Spezifikation 4, Abschnitt 13; #210, #211), mit denselben IDs, derselben
// Uhr und derselben Zone wie `gekoppelt`. Sie bauen auf `gekoppelt` ohne dessen aktive Challenge „Gut getrunken“
// auf (`gekoppeltOhneChallengeParts`), weil je Kopplung höchstens ein Vorschlag oder eine Challenge offen ist:
//
// - `challenge-vorgeschlagen`: `gekoppelt`, dazu hat Philipp heute um 9:00 Uhr „Gut getrunken“
//   vorgeschlagen. Der Vorschlag gilt bis Freitag, 9:00 Uhr; Anna muss antworten, der Push-Intent an sie
//   ist noch offen.
// - `challenge-verfallen`: `gekoppelt`, dazu hat Philipp am Montag um 9:00 Uhr „Aktive Woche“
//   vorgeschlagen, und Anna hat nicht geantwortet. Der Vorschlag ist seit heute 9:00 Uhr verfallen, aber
//   noch nicht festgeschrieben: Philipps Pull schreibt ihn neutral als `verfallen` fest, Annas Pull bringt
//   das auf ihr Gerät.
// - `challenge-passt-nicht` („Vorlage passt nicht zum Wochenplan“): `gekoppelt`, dazu hat Anna gestern Abend
//   einen Wochenplan ab morgen ohne „Ernährung erfasst“ gespeichert. In den sieben Tagen ab heute plant sie
//   den Baustein damit nie; „Ernährung im Blick“ passt nicht zu ihrem Plan.
// - `challenge-aktiv` (#211): Philipp hat am Donnerstag „Gut getrunken“ vorgeschlagen, Anna hat am selben Abend
//   angenommen. Annas Anteil ist voll (6 von 6), Philipp fehlt noch ein Wasserziel (5 von 6): gemeinsam „fast
//   geschafft“. Erfüllt Philipp heute sein Wasserziel, ist die Challenge mit seinem Push geschafft.
// - `challenge-geschafft` (#211): „Gut getrunken“ ab Mittwoch der Vorwoche; mit Philipps sechstem Wasserziel gestern
//   Abend war sie geschafft. Beide Anteile sind Löschmarkierungen, der Trinkbrunnen liegt in beiden Lagern.
// - `challenge-abgelaufen` (#211): auf `gekoppelt` vor dem Schlüpfen. „Gut getrunken“ lief von Dienstag bis gestern
//   ohne eine Erfüllung; Philipps Pull schreibt den Ablauf neutral fest, mit der erreichten Stufe „gestartet“.
// - `challenge-beendet` (#211): „Gut getrunken“ ab Samstag, von Anna am Montagmorgen beendet, mit der erreichten Stufe
//   „gestartet“. Danach läuft keine Challenge; jede Person kann wieder vorschlagen.
//
// Alle Werte sind erfunden. Stand und Stufe der gestarteten Challenges sind mit den Spielregeln aus den
// Tageszielerfüllungen ihres Szenarios nachgerechnet (`challenge-rows.ts`).

const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const couplingId = seedIds.coupling.philippAnna;
const iphone = seedInstallations.philippIphone.key;
const android = seedInstallations.annaAndroid.key;
const now = seedClock.instant;

/** Ein offener Vorschlag von Philipp, wie `proposeChallenge` ihn anlegt; Verfall 48 Stunden später. */
function proposal({ id, templateKey, proposedAt, expiresAt }: Proposal): SeedEntity {
  return {
    table: 'challenge',
    entityType: 'challenge',
    couplingId,
    row: {
      id,
      coupling_id: couplingId,
      template_key: templateKey,
      proposer_person_id: philipp,
      status: 'vorgeschlagen',
      proposed_at: proposedAt,
      proposal_expires_at: expiresAt,
      started_at: null,
      ends_at: null,
      ended_at: null,
      common_stage: null,
      challenge_deco_key: null,
      ...seedCreated(proposedAt),
    },
  };
}

type Proposal = Readonly<{ id: string; templateKey: string; proposedAt: string; expiresAt: string }>;

/** Der Intent `challenge_vorschlag` an Anna; nur Server, ohne Sync. */
function proposalIntent({ id, templateKey, proposedAt, expiresAt }: Proposal): SeedRow {
  return {
    intent_id: notificationIntentId({ sourceEventId: EntityId.parse(id), recipientPersonId: EntityId.parse(anna), type: 'challenge_vorschlag' }),
    source_event_id: id,
    recipient_person_id: anna,
    type: 'challenge_vorschlag',
    message_key: 'challenge_vorschlag',
    payload: { challengeId: id, templateKey, expiresAt, senderDisplayName: 'Philipp' },
    status: 'offen',
    created_at: proposedAt,
    status_changed_at: proposedAt,
  };
}

const withIntent = (state: SeedState, intent: SeedRow): SeedState => ({ ...state, server: { ...state.server, notification_intent: [intent] } });

const bothDevices = {
  [iphone]: { personId: philipp, cursor: 'latest' },
  [android]: { personId: anna, cursor: 'latest' },
} as const;

const steps = [
  { type: 'sync', installation: iphone },
  { type: 'sync', installation: android },
] as const;

const common = {
  formatVersion: 1,
  revision: 1,
  clock: seedClock,
  localDates: seedDays,
  catalogVersion: null,
  accounts: [seedAccounts.philipp, seedAccounts.anna],
  installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
  extensions: gekoppeltExtensionsOhneGeschenk,
} as const;

const offen: Proposal = { id: seedIds.challenge.philippsVorschlag, templateKey: 'gut_getrunken', proposedAt: '2026-10-14T07:00:00.000Z', expiresAt: '2026-10-16T07:00:00.000Z' };
const vorgeschlagenState = withIntent(
  buildSeedState({ parts: [...gekoppeltParts, { area: 'spiel', entities: [proposal(offen)] }], createdAt: now, devices: bothDevices }),
  proposalIntent(offen),
);

export const challengeVorgeschlagenManifest = SeedManifest.parse({
  ...common,
  scenario: 'challenge-vorgeschlagen',
  initial: vorgeschlagenState,
  // Ein Sync ändert nichts: Der Vorschlag ist offen, beide Geräte sind auf dem Stand.
  steps,
  target: vorgeschlagenState,
});

function verfallen() {
  const verfallend: Proposal = {
    id: seedIds.challenge.philippsVerfallenerVorschlag, templateKey: 'aktive_woche', proposedAt: '2026-10-12T07:00:00.000Z', expiresAt: '2026-10-14T07:00:00.000Z',
  };
  const vorschlag = proposal(verfallend);
  const initial = withIntent(
    buildSeedState({ parts: [...gekoppeltParts, { area: 'spiel', entities: [vorschlag] }], createdAt: now, devices: bothDevices }),
    // Der Push ging am Montag an Anna.
    { ...proposalIntent(verfallend), status: 'zugestellt', status_changed_at: '2026-10-12T07:00:05.000Z' },
  );
  // Der Vor-Pull-Schritt schreibt den Verfall fest: Ende ist die Frist, geändert zur Uhr des Servers.
  const expired: SeedEntity = { ...vorschlag, row: { ...vorschlag.row, status: 'verfallen', ended_at: '2026-10-14T07:00:00.000Z', updated_at: now } };
  const server = changedOnServer(initial, { createdAt: now, changes: [expired] });
  return { initial, target: pulledBy(pulledBy(server, iphone, philipp), android, anna) };
}

const verfallenStates = verfallen();

export const challengeVerfallenManifest = SeedManifest.parse({
  ...common,
  scenario: 'challenge-verfallen',
  initial: verfallenStates.initial,
  // Philipps Pull schreibt den Verfall fest, danach zieht Annas Android.
  steps,
  target: verfallenStates.target,
});

/** Annas Wochenplan ab morgen: dieselben Sporttage, statt „Ernährung erfasst“ Gewogen bzw. Kalorienbudget. */
const annasPlanAbMorgen = {
  montag: ['wasserziel', 'sporteinheit', 'gewogen'],
  dienstag: ['wasserziel', 'im_kalorienbudget', 'gewogen'],
  mittwoch: ['wasserziel', 'sporteinheit', 'im_kalorienbudget'],
  donnerstag: ['wasserziel', 'im_kalorienbudget', 'gewogen'],
  freitag: ['wasserziel', 'sporteinheit', 'gewogen'],
  samstag: ['wasserziel', 'sporteinheit', 'im_kalorienbudget'],
  sonntag: ['wasserziel', 'im_kalorienbudget', 'gewogen'],
} as const;

const morgen = LocalDate.parse('2026-10-15');

const passtNichtPart: SeedPart = {
  area: 'ziele',
  entities: [
    seedWeeklyPlan({
      id: weeklyPlanVersionId(EntityId.parse(anna), morgen),
      personId: anna,
      validFrom: morgen,
      createdAt: '2026-10-13T19:30:00.000Z',
      plan: annasPlanAbMorgen,
    }),
  ],
};

const passtNichtState = buildSeedState({ parts: [...gekoppeltParts, passtNichtPart], createdAt: now, devices: bothDevices });

export const challengePasstNichtManifest = SeedManifest.parse({
  ...common,
  scenario: 'challenge-passt-nicht',
  initial: passtNichtState,
  // Ein Sync ändert nichts; ob eine Vorlage passt, entscheidet erst ein Vorschlag.
  steps,
  target: passtNichtState,
});

// --- Gestartete Challenges (#211) --------------------------------------------------------------------------

const completions = completionsOf(gekoppeltParts);
const required = { philipp: 6, anna: 6 };

/** Ein Szenario ohne Übergang: Ein Sync ändert nichts, beide Geräte sind auf dem Stand. */
function staticManifest(scenario: 'challenge-aktiv' | 'challenge-geschafft' | 'challenge-beendet', entities: SeedPart) {
  const state = buildSeedState({ parts: [...gekoppeltParts, entities], createdAt: now, devices: bothDevices });
  return SeedManifest.parse({ ...common, scenario, initial: state, steps, target: state });
}

const fastGeschafft: SeedChallenge = {
  id: seedIds.challenge.fastGeschafft,
  templateKey: 'gut_getrunken',
  proposedAt: '2026-10-08T17:00:00.000Z',
  startedAt: '2026-10-08T21:00:00.000Z',
  required,
};

export const challengeAktivManifest = staticManifest('challenge-aktiv', runningChallengePart(fastGeschafft, completions, now));

function geschafftPart(): SeedPart {
  const challenge: SeedChallenge = { id: seedIds.challenge.geschafft, templateKey: 'gut_getrunken', proposedAt: '2026-10-07T17:00:00.000Z', startedAt: '2026-10-07T21:00:00.000Z', required };
  const endedAt = achievedAt(challenge, completions);
  if (endedAt === null) throw new Error('Seed: `challenge-geschafft` wäre nicht geschafft');
  return {
    area: 'spiel',
    entities: [
      challengeEntity(challenge, { status: 'geschafft', stage: 'geschafft', endedAt, updatedAt: endedAt }),
      ...requirementEntities(challenge, endedAt),
      challengeEventEntity(challenge, 'gestartet', challenge.startedAt),
      challengeEventEntity(challenge, 'geschafft', endedAt),
      ...decoEntities(challenge, endedAt),
    ],
  };
}

export const challengeGeschafftManifest = staticManifest('challenge-geschafft', geschafftPart());

/**
 * `challenge-abgelaufen`: auf `gekoppelt` vor dem Schlüpfen, also ohne den Energieverlauf, der jedes geplante
 * Tagesziel erfüllt. „Gut getrunken“ lief von Dienstag bis gestern; in der Woche gibt es keine Erfüllung, beide
 * stehen bei 0 von 6. Philipps Pull schreibt den Ablauf fest, Annas Pull bringt ihn auf ihr Gerät.
 */
function abgelaufen() {
  const challenge: SeedChallenge = { id: seedIds.challenge.abgelaufen, templateKey: 'gut_getrunken', proposedAt: '2026-10-06T06:00:00.000Z', startedAt: '2026-10-06T16:00:00.000Z', required };
  const parts = vorDemSchluepfenParts;
  const endsAt = challengeEndOf(challenge);
  const progress = seedProgress(challenge, completionsOf(parts), endsAt);
  if (progress.achieved) throw new Error('Seed: `challenge-abgelaufen` wäre geschafft');
  const running = runningChallengePart(challenge, completionsOf(parts), now);
  const initial = buildSeedState({ parts: [...parts, running], createdAt: now, devices: bothDevices });
  // Wie der Vor-Pull-Schritt in Philipps Pull: Challenge, beide Teilzeilen nach Person, Ereignis.
  const server = changedOnServer(initial, {
    createdAt: now,
    changes: [
      challengeEntity(challenge, { status: 'abgelaufen', stage: progress.stage, endedAt: endsAt, updatedAt: now }),
      ...requirementEntities(challenge, now),
      challengeEventEntity(challenge, 'abgelaufen', endsAt, now),
    ],
  });
  return { initial, target: pulledBy(pulledBy(server, iphone, philipp), android, anna) };
}

const abgelaufenStates = abgelaufen();

export const challengeAbgelaufenManifest = SeedManifest.parse({
  ...common,
  scenario: 'challenge-abgelaufen',
  initial: abgelaufenStates.initial,
  // Philipps Pull schreibt den Ablauf fest, danach zieht Annas Android.
  steps,
  target: abgelaufenStates.target,
  // Vor dem Schlüpfen gibt es kein Deko-Geschenk; die Mahlzeitenfotos gelten wie in `gekoppelt`.
  extensions: SeedExtensions.parse({ mealPhotos: gekoppeltExtensions.mealPhotos }),
});

function beendetPart(): SeedPart {
  const challenge: SeedChallenge = { id: seedIds.challenge.beendet, templateKey: 'gut_getrunken', proposedAt: '2026-10-09T18:00:00.000Z', startedAt: '2026-10-10T08:00:00.000Z', required };
  const endedAt = '2026-10-12T06:00:00.000Z';
  const { stage } = seedProgress(challenge, completions, endedAt);
  return {
    area: 'spiel',
    entities: [
      challengeEntity(challenge, { status: 'beendet', stage, endedAt, updatedAt: endedAt }),
      ...requirementEntities(challenge, endedAt),
      challengeEventEntity(challenge, 'gestartet', challenge.startedAt),
      challengeEventEntity(challenge, 'beendet', endedAt),
    ],
  };
}

export const challengeBeendetManifest = staticManifest('challenge-beendet', beendetPart());

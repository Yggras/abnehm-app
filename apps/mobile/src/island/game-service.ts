import type { Clock } from '@abnehm/clock';
import { EntityId, LocalDate, TimeZone } from '@abnehm/contracts/base';
import type { ContributionState } from '@abnehm/contracts/contribution';
import type { IslandRole, MomoSlot, PlacementTarget } from '@abnehm/contracts/island';
import type { PlanReader } from '@abnehm/contracts/ports';
import type { WirContribution, WirContributionSource } from '@abnehm/contracts/wir';
import type { ChallengeShare } from '@abnehm/game-rules/challenges';
import { gameCatalog } from '@abnehm/game-rules/content';
import { reactionMood, type MomoEvent } from '@abnehm/game-rules/mood';

import { motion } from '../design/tokens';
import type { Haptics } from '../haptics/haptics';
import type { LocalDatabase, ReadContext } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import type { Refresh } from '../shell/followed-source';
import { messageStandingTime } from '../shell/message-timing';
import type { TodaySource, TodayState } from '../shell/today-registry';
import type { SyncWriter } from '../sync';
import { buildObject, type BuildOutcome } from './build-object';
import {
  activeChallengeContributionOf,
  challengeCommands,
  challengeContributionOf,
  confirmedOpenProposal,
  ownChallengeShare,
  readChallengeHistory,
  readChallengeStage,
  type ChallengeOutcome,
  type ChallengeResult,
  type ChallengeStage,
} from './challenges';
import { contributeToProject, type ContributeOutcome } from './community-project';
import { answerableGift, decoGiftCommands } from './deko-gift';
import { takeGrowthIntro } from './growth-intro';
import { takeTransformation, type Transformation } from './transformation';
import { claimEventReward, markEventsSeen, type ClaimOutcome } from './island-events';
import { claimReaction, eventsOf, hapticOf, hasUnshownReactions, type MomoReaction } from './momo-reactions';
import { dressMomo, type DressOutcome } from './momo-wardrobe';
import { createMoodState, distinct } from './mood-state';
import { placeObject, upgradeObject, type PlaceOutcome, type UpgradeOutcome } from './object-commands';
import { readIslandStage, roleChoiceCommands, type IslandStage, type RoleChoiceOutcome } from './role-choice';
import type { SharedActionOutcome } from './pending-shared-actions';
import { answerable, roleSwapCommands, type RoleSwapOutcome } from './role-swap';

// Spieldienst der App für den Tab „Momo“ (Spezifikation 4, Abschnitt 1): ein Lesemodell der Stufe von
// der Laichkugel über die Rollenwahl (#180) bis zur geschlüpften Insel (#184), die Befehle der Rollenwahl und des
// Rollentauschs (#196), Deko schenken (#198), Bauen (#191), Aufwerten und Platzieren (#194), Ansehen und Abholen der Insel-Ereignisse (#202), Momo ankleiden (#206), das Einmal-Flag „So wächst Momo“, Momos Reaktionen und Stimmungen (#188) samt Levelfeier (#200), gemeinsame Challenges (#210) und die Beiträge an „Heute“
// (`momo.character`) und „Wir“ (`pending_shared_action`, `shared_event`, `challenge`). Die App-Sitzung erzeugt ihn je
// geöffneter Kontodatenbank und meldet ihn an (`src/session/device-session.ts`).

export type GameServiceDependencies = Readonly<{
  database: LocalDatabase;
  writer: SyncWriter;
  clock: Clock;
  newId: () => EntityId;
  /** Erfolgshaptik (#95); der Spieldienst ist ihr einziger Aufrufer. */
  haptics: Haptics;
  /** Takt, zu dem die Stimmung ohne Datenbankänderung neu abgeleitet wird, etwa um 20:00 und am Tageswechsel. */
  refresh: Refresh;
  /** Eigener Wochenplan für die Vorschau der Challenge-Anteile (Spezifikation 1, über die Area-Ports). */
  planReader: PlanReader;
}>;

export type GameService = Readonly<{
  /**
   * Meldet die aktuelle Stufe und jede Änderung nach einem Commit; liefert die Abmeldung. Momos Stimmung
   * ist die der Inselansicht: Abends schläft Momo dort.
   */
  observeStage(listener: (stage: IslandStage) => void): () => void;
  /**
   * Momos Reaktionen auf eigene Tageszielerfüllungen und Gutschriften und auf Levelaufstiege der Insel (#200),
   * je Commit zu einer zusammengefasst.
   * Solange ein Beobachter angemeldet ist, beansprucht der Dienst jedes neue Ereignis genau einmal je
   * Installation, löst dazu höchstens eine Haptik aus und lässt Momo kurz reagieren. Ohne Beobachter wartet
   * das Ereignis.
   */
  observeReactions(listener: (reaction: MomoReaction) => void): () => void;
  /** Schlägt die Rollen vor, indem die eigene Person ihre Rolle wählt. */
  proposeRoles(role: IslandRole): RoleChoiceOutcome;
  /** Nimmt den offenen Vorschlag des Partners an; Momo schlüpft auf dem Server mit dem nächsten Sync. */
  acceptRoles(actionId: EntityId): RoleChoiceOutcome;
  /** Lehnt den offenen Vorschlag des Partners ab. */
  declineRoles(actionId: EntityId): RoleChoiceOutcome;
  /** Zieht den eigenen offenen Vorschlag zurück. */
  withdrawRoles(actionId: EntityId): RoleChoiceOutcome;
  /** Beantragt auf der geschlüpften Insel den Rollentausch; offline nur vorgemerkt (#196). */
  proposeRoleSwap(): RoleSwapOutcome;
  /** Nimmt den Rollentausch des Partners an; getauscht wird auf dem Server mit dem nächsten Sync. */
  acceptRoleSwap(actionId: EntityId): RoleSwapOutcome;
  /** Lehnt den Rollentausch des Partners ab. */
  declineRoleSwap(actionId: EntityId): RoleSwapOutcome;
  /** Zieht den eigenen offenen Rollentausch zurück. */
  withdrawRoleSwap(actionId: EntityId): RoleSwapOutcome;
  /** Verschenkt eigene Deko aus dem Lager an den Partner; bis zur Entscheidung ist sie vorgemerkt, offline nur in der Outbox (#198). */
  giftDeco(islandObjectId: EntityId): SharedActionOutcome;
  /** Nimmt ein Geschenk des Partners an; das Stück kommt mit dem nächsten Sync ins eigene Lager. */
  acceptDecoGift(actionId: EntityId): SharedActionOutcome;
  /** Lehnt ein Geschenk des Partners ab; es bleibt bei ihm. */
  declineDecoGift(actionId: EntityId): SharedActionOutcome;
  /** Zieht ein eigenes offenes Geschenk zurück; das Stück ist wieder platzierbar. */
  withdrawDecoGift(actionId: EntityId): SharedActionOutcome;
  /**
   * Baut einen Bauplan auf ein eigenes freies Feld; die eigene Hälfte wächst sofort, auch offline. Ein
   * Levelaufstieg entsteht erst über den Sync (#191).
   */
  build(request: Readonly<{ fieldId: EntityId; blueprintKey: string }>): BuildOutcome;
  /** Wertet ein eigenes gebautes Objekt eine Stufe auf; die eigene Hälfte wächst sofort, auch offline (#194). */
  upgrade(islandObjectId: EntityId): UpgradeOutcome;
  /** Stellt ein eigenes Objekt kostenlos auf ein freies eigenes Feld oder legt es ins Lager (#194). */
  place(islandObjectId: EntityId, target: PlacementTarget): PlaceOutcome;
  /**
   * Zahlt eigene Energie in den Anteil der eigenen Rolle am aktiven Gemeinschaftsprojekt ein, höchstens bis zum
   * Restbedarf; eigener Anteil und eigene Hälfte wachsen sofort, auch offline. Der Abschluss kommt mit dem Sync (#208).
   */
  contribute(request: Readonly<{ projectId: EntityId; amount: number }>): ContributeOutcome;
  /** Merkt eigene Insel-Ereignisse als gesehen vor, auch offline (#202); Ansehen kostet nichts. */
  markEventsSeen(stateIds: readonly EntityId[]): void;
  /** Holt die Belohnung eines erfüllten Wunschs vorläufig ab, auch offline; der Server bestätigt sie (#202). */
  claimEventReward(stateId: EntityId): ClaimOutcome;
  /**
   * Legt Momo an einer Stelle ein Accessoire aus dem gemeinsamen Schrank an oder mit `null` ab, auch offline;
   * auf dem Server gilt die letzte Änderung (#206).
   */
  dress(slot: MomoSlot, accessoryKey: string | null): DressOutcome;
  /**
   * Ob „So wächst Momo“ jetzt erscheinen soll; genau beim ersten Aufruf je Installation `true` und dann
   * gemerkt (Einmal-Flag ohne Sync).
   */
  takeGrowthIntro(): boolean;
  /**
   * Die Verwandlungsszene, wenn Momo seit dem letzten Öffnen des Tabs „Momo“ eine neue Form erreicht hat; sonst
   * `null`. Merkt das gezeigte Level je Installation (#204).
   */
  takeTransformation(): Transformation | null;
  /**
   * Meldet, wo das Paar mit Challenges steht, und jede Änderung nach einem Commit (#210); liefert die
   * Abmeldung. Ein verfallener Vorschlag ist ab seiner Frist nicht mehr offen.
   */
  observeChallenges(listener: (stage: ChallengeStage) => void): () => void;
  /** Vorschau des eigenen Anteils je Challenge-Vorlage aus dem eigenen Wochenplan ab heute. */
  challengeShares(): Promise<Readonly<Record<string, ChallengeShare>>>;
  /** Schlägt dem Partner eine Challenge-Vorlage vor; offline nur vorgemerkt. */
  proposeChallenge(templateKey: string): ChallengeOutcome;
  /** Nimmt den offenen Challenge-Vorschlag des Partners an; die Challenge startet mit dem nächsten Sync. */
  acceptChallenge(challengeId: EntityId): ChallengeOutcome;
  /** Lehnt den offenen Challenge-Vorschlag des Partners neutral ab. */
  declineChallenge(challengeId: EntityId): ChallengeOutcome;
  /** Zieht den eigenen, vom Server bestätigten Challenge-Vorschlag neutral zurück. */
  withdrawChallenge(challengeId: EntityId): ChallengeOutcome;
  /** Beendet die laufende Challenge neutral; offline nur vorgemerkt, beendet ist sie mit dem nächsten Sync (#211). */
  endChallenge(challengeId: EntityId): ChallengeOutcome;
  /**
   * Meldet die beendeten Challenges der aktiven Kopplung mit Ergebnis und Stufe, die jüngste zuerst, und jede
   * Änderung nach einem Commit (#211); liefert die Abmeldung.
   */
  observeChallengeHistory(listener: (history: readonly ChallengeResult[]) => void): () => void;
  /** Beitrag `momo.character` für „Heute“. */
  momoCharacter: TodaySource<'momo.character'>;
  /** Beiträge von Spezifikation 4 für „Wir“. */
  wirContributions: WirContributionSource;
}>;

const inviteAction = { actionId: 'momo.invite_partner', target: { type: 'partner.invite' } } as const;
const roleChoiceAction = { actionId: 'momo.open_role_choice', target: { type: 'momo', view: 'rollenwahl' } } as const;
const answerRoleChoiceAction = { actionId: 'wir.answer_role_choice', target: { type: 'momo', view: 'rollenwahl' } } as const;
/**
 * Auf der geschlüpften Insel öffnet die Ansicht `rollenwahl` das Momo-Sheet mit dem Rollentausch (#196). So bleibt
 * der Routenkatalog aus Spezifikation 0 unverändert (Entscheidung dieses Tickets, nicht belegt).
 */
const answerRoleSwapAction = { actionId: 'wir.answer_role_swap', target: { type: 'momo', view: 'rollenwahl' } } as const;
/** Ein Geschenk beantwortet die beschenkte Person im Lager-Sheet, oben über dem eigenen Lager (#198). */
const answerDecoGiftAction = { actionId: 'wir.answer_deco_gift', target: { type: 'momo', view: 'lager' } } as const;
const openIslandAction = { actionId: 'wir.open_island', target: { type: 'momo' } } as const;
const openProjectAction = { actionId: 'wir.open_project', target: { type: 'momo', view: 'projekt' } } as const;

/**
 * Wie lange Momo nach einem eigenen Ereignis reagiert: `duration-celebrate` (Design-System › Bewegung), beim
 * Levelaufstieg so lange, wie die Meldung „Momo ist jetzt auf Level N“ steht. Der seltenste gemeinsame Erfolg
 * soll neben seiner Meldung sichtbar bleiben (Nutzerentscheidung in #200 nach der Impeccable-Kritik).
 */
const reactionMsOf = (events: readonly MomoEvent[]) => (events.includes('levelaufstieg') ? messageStandingTime.default : motion.duration.celebrate);

export function createGameService({ database, writer, clock, newId, haptics, refresh, planReader }: GameServiceDependencies): GameService {
  const timeZone = () => TimeZone.parse(clock.read().timeZone);
  const commands = roleChoiceCommands({ writer, newId, timeZone });
  const swaps = roleSwapCommands({ writer, newId, timeZone });
  const gifts = decoGiftCommands({ writer, newId, timeZone });
  const challenges = challengeCommands({ writer, newId });

  /** Eigener Anteil je Vorlage aus den sieben lokalen Tagen ab heute. */
  async function challengeShares(): Promise<Record<string, ChallengeShare>> {
    const own = database.read((tx) => readOwnPerson(tx));
    if (own === undefined) return {};
    const today = LocalDate.parse(clock.read().localDate);
    const keys = gameCatalog.challengeTemplates.map((template) => template.key);
    const shares = await Promise.all(keys.map((key) => ownChallengeShare(planReader, EntityId.parse(own.id), key, today)));
    return Object.fromEntries(keys.map((key, index) => [key, shares[index]!]));
  }

  /**
   * „Wir“ zeigt Momo nicht; seine Beiträge folgen nur der Datenbank. Der Challenge-Vorschlag braucht den
   * eigenen Anteil aus dem Wochenplan; diese Vorschau rechnet der `PlanReader` asynchron. Ein späteres
   * Ergebnis ersetzt ein früheres nie rückwärts.
   */
  function observeWir(listener: (state: ContributionState<WirContribution[]>) => void) {
    let latest = 0;
    let stopped = false;
    const emit = distinct(listener);
    const stop = database.observe(
      (tx) => ({ island: readIslandStage(tx), challenge: readChallengeStage(tx, clock.read()) }),
      ({ island, challenge }) => {
        const run = ++latest;
        const islandState = wirContributionsOf(island);
        // Die laufende Challenge mit eigenem Stand und gemeinsamer Stufe (#211).
        const running = challenge.type === 'aktiv' ? activeChallengeContributionOf(challenge) : null;
        if (islandState.type === 'ready' && running !== null) {
          emit({ type: 'ready', data: [running, ...islandState.data] });
          return;
        }
        const proposal = challenge.type === 'vorschlag' ? confirmedOpenProposal(challenge.proposal) : null;
        if (islandState.type !== 'ready' || challenge.type !== 'vorschlag' || proposal === null) {
          emit(islandState);
          return;
        }
        void ownChallengeShare(planReader, challenge.personId, proposal.templateKey, LocalDate.parse(clock.read().localDate)).then((share) => {
          if (stopped || run !== latest) return;
          emit({ type: 'ready', data: [challengeContributionOf(proposal, share), ...islandState.data] });
        });
      },
    );
    return () => {
      stopped = true;
      stop();
    };
  }
  const mood = createMoodState(clock, refresh);
  const observeStage = (listener: (stage: IslandStage) => void) => mood.observe(database, 'insel', listener);

  function observeReactions(listener: (reaction: MomoReaction) => void) {
    return database.observe(
      (tx) => {
        const personId = ownPersonId(tx);
        return personId !== null && hasUnshownReactions(tx, personId, LocalDate.parse(clock.read().localDate));
      },
      // Der Beobachter schreibt selbst: Die Beanspruchung ist eine eigene Transaktion nach der auslösenden.
      // Ihr Commit lässt alle Beobachter noch innerhalb der laufenden Melderunde neu lesen; dieser hier
      // liest danach `false` und schreibt nicht wieder, die Runden enden also.
      (pending) => {
        if (!pending) return;
        const reaction = database.transaction((tx) => {
          const personId = ownPersonId(tx);
          const reading = clock.read();
          const claimed = personId === null ? null : claimReaction(tx, personId, LocalDate.parse(reading.localDate), reading.instant);
          // Erst nach dem Commit, aber bevor die Beobachter neu lesen: So zeigt „Heute“ Momo sofort reagierend.
          if (claimed !== null) {
            const events = eventsOf(claimed);
            tx.afterCommit(() => {
              haptics.feedback(hapticOf(events));
              mood.react(reactionMood(events), reactionMsOf(events));
            });
          }
          return claimed;
        });
        if (reaction !== null) listener(reaction);
      },
    );
  }

  return {
    observeStage,
    observeReactions,
    proposeRoles: (role) => database.transaction((tx) => commands.propose(tx, role)),
    acceptRoles: (actionId) => database.transaction((tx) => commands.accept(tx, actionId)),
    takeGrowthIntro: () => database.transaction((tx) => takeGrowthIntro(tx, clock.read().instant)),
    takeTransformation: () =>
      database.transaction((tx) => {
        const own = readOwnPerson(tx);
        return own === undefined ? null : takeTransformation(tx, EntityId.parse(own.id), clock.read().instant);
      }),
    declineRoles: (actionId) => database.transaction((tx) => commands.decline(tx, actionId)),
    withdrawRoles: (actionId) => database.transaction((tx) => commands.withdraw(tx, actionId)),
    proposeRoleSwap: () => database.transaction((tx) => swaps.propose(tx)),
    acceptRoleSwap: (actionId) => database.transaction((tx) => swaps.accept(tx, actionId)),
    declineRoleSwap: (actionId) => database.transaction((tx) => swaps.decline(tx, actionId)),
    withdrawRoleSwap: (actionId) => database.transaction((tx) => swaps.withdraw(tx, actionId)),
    giftDeco: (islandObjectId) => database.transaction((tx) => gifts.gift(tx, islandObjectId)),
    acceptDecoGift: (actionId) => database.transaction((tx) => gifts.accept(tx, actionId)),
    declineDecoGift: (actionId) => database.transaction((tx) => gifts.decline(tx, actionId)),
    withdrawDecoGift: (actionId) => database.transaction((tx) => gifts.withdraw(tx, actionId)),
    build: (request) => database.transaction((tx) => buildObject(tx, { writer, newId, clock }, request)),
    upgrade: (islandObjectId) => database.transaction((tx) => upgradeObject(tx, { writer, newId, clock }, { islandObjectId })),
    place: (islandObjectId, target) => database.transaction((tx) => placeObject(tx, { writer, newId, clock }, { islandObjectId, target })),
    contribute: (request) => database.transaction((tx) => contributeToProject(tx, { writer, newId, clock }, request)),
    markEventsSeen: (stateIds) => void database.transaction((tx) => markEventsSeen(tx, { writer, clock }, stateIds)),
    claimEventReward: (stateId) => database.transaction((tx) => claimEventReward(tx, { writer, clock }, stateId)),
    dress: (slot, accessoryKey) => database.transaction((tx) => dressMomo(tx, { writer, newId, clock }, { slot, accessoryKey })),
    observeChallenges: (listener) => database.observe((tx) => readChallengeStage(tx, clock.read()), distinct(listener)),
    challengeShares,
    proposeChallenge: (templateKey) => database.transaction((tx) => challenges.propose(tx, clock.read(), templateKey)),
    acceptChallenge: (challengeId) => database.transaction((tx) => challenges.accept(tx, clock.read(), challengeId)),
    declineChallenge: (challengeId) => database.transaction((tx) => challenges.decline(tx, clock.read(), challengeId)),
    withdrawChallenge: (challengeId) => database.transaction((tx) => challenges.withdraw(tx, clock.read(), challengeId)),
    endChallenge: (challengeId) => database.transaction((tx) => challenges.end(tx, clock.read(), challengeId)),
    observeChallengeHistory: (listener) => database.observe((tx) => readChallengeHistory(tx), distinct(listener)),
    momoCharacter: { subscribe: (listener) => mood.observe(database, 'heute', (stage) => listener(momoCharacterOf(stage))) },
    wirContributions: { subscribe: observeWir },
  };
}

function ownPersonId(tx: ReadContext): EntityId | null {
  const own = readOwnPerson(tx);
  return own === undefined ? null : EntityId.parse(own.id);
}

/**
 * `momo.character` (Spezifikation 4, Abschnitt 2.6): ohne Kopplung die Laichkugel mit „Partner einladen“,
 * vor dem Schlüpfen die Rollenwahl, für die vorschlagende Person als „Vorschlag gesendet“. Nach dem
 * Schlüpfen Momo mit Energie, Level und beiden Balkenanteilen (#184); die eigene Hälfte und
 * `waitingForPartner` folgen den eigenen Buchungen (#191). `islandNotice` füllt „Insel-Ereignisse:
 * Hinweise“ (#203).
 */
export function momoCharacterOf(stage: IslandStage): TodayState<'momo.character'> {
  switch (stage.type) {
    case 'ohne_person':
      return { type: 'loading' };
    case 'geschluepft': {
      if (stage.island === null) return { type: 'loading' };
      const { appearance, energy, halves, partnerDisplayName } = stage.island;
      return {
        type: 'ready',
        data: {
          appearance,
          energy,
          level: halves.level,
          ownHalfPercent: halves.own.halfPercent,
          partnerHalfPercent: halves.partner.halfPercent,
          waitingForPartner: halves.waitingForPartner,
          partnerDisplayName,
        },
      };
    }
    case 'laichkugel':
      return { type: 'empty', reasonKey: 'momo_wartet_im_ei', action: inviteAction };
    case 'rollenwahl':
      return { type: 'empty', reasonKey: stage.proposal?.by === 'self' ? 'rollenwahl_gesendet' : 'rollenwahl_offen', action: roleChoiceAction };
  }
}

/**
 * Beiträge an „Wir“: `pending_shared_action` nur für die Person, die antworten muss, also für den
 * bestätigten Vorschlag des Partners in der aktiven Kopplung, solange sie ihn nicht schon angenommen hat: vor dem
 * Schlüpfen die Rollenwahl, danach der Rollentausch (#196) und jedes Deko-Geschenk des Partners (#198).
 * Aktionen einer archivierten Kopplung sind beendet, auch wenn sie lokal noch offen sind (#107);
 * `readIslandStage` liest nur die aktive. Nach dem Schlüpfen die gemeinsamen Ereignisse der Insel für
 * „Neu bei euch“ als `shared_event`, etwa „Momo ist geschlüpft“ (#184), „Levelaufstieg“ (#200) und „Projekt fertig“
 * (#208), dazu das aktive Gemeinschaftsprojekt als `community_project` mit eigenem Stand und Bedarf, nur als Stufe gemeinsam.
 */
export function wirContributionsOf(stage: IslandStage): ContributionState<WirContribution[]> {
  if (stage.type === 'ohne_person') return { type: 'loading' };
  if (stage.type === 'geschluepft') {
    if (stage.island === null) return { type: 'loading' };
    const { islandId, sharedEvents, project, roleSwap, gifts, partnerDisplayName } = stage.island;
    return {
      type: 'ready',
      data: [
        ...(roleSwap !== null && roleSwap.createdAt !== null && answerable(roleSwap)
          ? [
              {
                type: 'pending_shared_action',
                id: roleSwap.actionId,
                dataAsOf: roleSwap.createdAt,
                action: answerRoleSwapAction,
                actionId: roleSwap.actionId,
                kind: 'rollentausch',
                requesterDisplayName: partnerDisplayName,
              } satisfies WirContribution,
            ]
          : []),
        ...gifts.flatMap((gift): WirContribution[] =>
          gift.createdAt !== null && answerableGift(gift)
            ? [
                {
                  type: 'pending_shared_action',
                  id: gift.actionId,
                  dataAsOf: gift.createdAt,
                  action: answerDecoGiftAction,
                  actionId: gift.actionId,
                  kind: 'deko_schenken',
                  requesterDisplayName: partnerDisplayName,
                },
              ]
            : [],
        ),
        {
          type: 'community_project',
          id: project.projectId,
          dataAsOf: stage.island.progress.dataAsOf,
          action: openProjectAction,
          projectId: project.projectId,
          templateKey: project.templateKey,
          ownRole: project.ownRole,
          ownCount: project.own.paid,
          ownRequired: project.own.need,
          stage: project.stage,
        },
        ...sharedEvents.map((event): WirContribution => ({
        type: 'shared_event',
        id: event.eventId,
        dataAsOf: event.occurredAt,
        // Challenge-Ereignisse führen zu Ergebnis und Verlauf (#211), die übrigen auf die Insel.
        action: event.challengeId === null ? openIslandAction : { actionId: 'wir.open_challenge', target: { type: 'challenge.detail', challengeId: event.challengeId } },
        eventId: event.eventId,
        eventType: event.type,
        occurredAt: event.occurredAt,
        messageKey: `neu_bei_euch.${event.type}`,
        objectId: islandId,
      })),
      ],
    };
  }
  if (stage.type !== 'rollenwahl' || stage.proposal?.by !== 'partner' || stage.proposal.createdAt === null || stage.proposal.accepted) {
    return { type: 'ready', data: [] };
  }
  const { actionId, createdAt } = stage.proposal;
  return {
    type: 'ready',
    data: [
      {
        type: 'pending_shared_action',
        id: actionId,
        dataAsOf: createdAt,
        action: answerRoleChoiceAction,
        actionId,
        kind: 'rollenwahl',
        requesterDisplayName: stage.partnerDisplayName,
      },
    ],
  };
}

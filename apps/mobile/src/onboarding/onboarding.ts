import type { Clock } from '@abnehm/clock';
import type { DisplayName, EntityId, Instant } from '@abnehm/contracts/base';

import type { AppAuth, RegisterResult, SignInResult } from '../auth';
import type { InstallationMemory, LocalDatabase } from '../local-db';
import { readOwnPerson } from '../local-db/person-header';
import type { Plan } from '../plan';
import { readLastPullAt, updateOwnPerson, type SyncCycleResult, type SyncWriter } from '../sync';
import { checkBodyData, type BodyDataCheck, type BodyDataProblem } from './body-data';
import { readOnboardingDraft, updateOnboardingDraft, type OnboardingDraft, type OnboardingDraftChange } from './draft';
import { keepsManualBudget } from './goals';
import { readOnboardingStep, writeOnboardingStep, type ResumableStep } from './position';
import { isSlotStep } from './steps';
import { initialPlanDraftOf } from './week';

// Onboarding-Modul (Spezifikation 1, Abschnitte 1 und 9): der Weg vom Willkommen bis „Heute“. Vor dem
// Konto führt es durch Schritt 1 und 2 der Route `sitzung`: Es registriert bzw. meldet an und richtet
// das Konto ein, bis die Person mit dem Pull auf dem Gerät ist. Die Bestätigung aus Schritt 1 schreibt
// es dann über den Person-Upsert (#110) als `disclaimer_accepted_at`. Ab der Route `onboarding` liefert
// es den Stand der Person und den lokalen Entwurf. Fachdaten schreibt es nur über den Person-Upsert
// bzw. in Schritt 8 über „Erstplan speichern“ des Plan-Moduls; Registrieren, Anmelden und Bootstrap
// gehören dem Auth-Modul (#97).

export type OnboardingAuth = Pick<AppAuth, 'register' | 'signIn' | 'bootstrapPerson'>;

/** Stand der eigenen Person für die Route `onboarding`. */
export type OnboardingProgress =
  /**
   * Keine Kontodatenbank geöffnet, oder der erste vollständige Pull ist noch nicht angekommen: Erst mit ihm
   * sind Person, Zielversion und Wochenplan da, aus denen sich der Einstieg ergibt (Spezifikation 1, Abschnitt 9).
   */
  | Readonly<{ type: 'laedt' }>
  | Readonly<{ type: 'bereit'; disclaimerAccepted: boolean }>;

/** Ausgang der Einrichtung im Zustand `bootstrap_ausstehend`. */
export type AccountSetupResult =
  /** Die Person ist auf dem Gerät; die Sitzungs-Weiche führt weiter. */
  | Readonly<{ type: 'eingerichtet' }>
  /** Server nicht erreicht: „Für dein Konto brauchst du kurz Internet“. */
  | Readonly<{ type: 'offline' }>
  /** Der Server kennt keine Person zum Konto, und der Anzeigename ist nicht mehr bekannt. */
  | Readonly<{ type: 'name_fehlt' }>
  /** Die Sitzung wurde abgelehnt; das Auth-Modul sperrt bereits. */
  | Readonly<{ type: 'gesperrt' }>;

/** Ausgang von „Weiter“ in Schritt 3 „Körperdaten“. */
export type BodyDataResult =
  /** Vollständig und in den Grenzen; die `entryId` des Startgewichts liegt im Entwurf. */
  | Readonly<{ type: 'bestaetigt' }>
  /** Unter 18 Jahren: freundlicher Sperrbildschirm. */
  | Readonly<{ type: 'minderjaehrig' }>
  | Readonly<{ type: 'ungueltig'; errors: BodyDataProblem[] }>;

/** Ausgang von „Plan speichern“ in Schritt 8. */
export type PlanSaveResult =
  /** Startgewicht, Personenfelder, Fassungen und die heutigen Tagesziele liegen vor; weiter zu Schritt 9. */
  | Readonly<{ type: 'gespeichert' }>
  /** Der Entwurf trägt keine bestätigten Körperdaten oder passt nicht mehr zum Zielrechner; zurück in die Schritte davor. */
  | Readonly<{ type: 'unvollstaendig' }>
  /** Startgewicht oder lokale Transaktion sind gescheitert; Wiederholen erzeugt keine Dublette. */
  | Readonly<{ type: 'fehlgeschlagen' }>;

/** Wo der Ablauf mit Konto fortsetzt: ein Schritt ab 3 oder in Schritt 3 der Sperrbildschirm unter 18. */
export type OnboardingPosition = ResumableStep | 'minderjaehrig';

/** Ausgang des Abschlusses nach Schritt 11. */
export type CompletionResult =
  /** `onboarding_status = abgeschlossen` liegt an der Person; die Sitzungs-Weiche öffnet „Heute“. */
  | Readonly<{ type: 'abgeschlossen' }>
  /** Die lokale Transaktion ist gescheitert; der Fehler ging an `onError`. */
  | Readonly<{ type: 'fehlgeschlagen' }>;

/** Was das Onboarding vom Plan-Modul der geöffneten Kontodatenbank braucht. */
export type OnboardingPlan = Pick<Plan, 'saveInitialPlan' | 'hasPlanToday' | 'hasGoalVersion'>;

export type Onboarding = {
  /** Schritt 2: legt das Konto samt Person an; die Bestätigung aus Schritt 1 folgt mit der Person. */
  register(input: { email: string; password: string; displayName: DisplayName; disclaimerAcceptedAt: Instant }): Promise<RegisterResult>;
  /**
   * Anmelden: in Schritt 2 über „Ich habe schon ein Konto“ mit der Bestätigung aus Schritt 1, auf dem
   * Anmeldebildschirm und nach `401` ohne. Eine schon bestätigte Person bleibt unverändert; ohne
   * Bestätigung beginnt die Route `onboarding` bei Schritt 1, solange die Person keine hat.
   */
  signIn(input: { email: string; password: string; disclaimerAcceptedAt?: Instant }): Promise<SignInResult>;
  /**
   * Ob auf diesem Gerät schon einmal ein Konto angemeldet war, auch nach dem Abmelden. Dann zeigt der
   * Zustand `ohne_sitzung` den Anmeldebildschirm statt Schritt 1, damit eine neue Person zuerst begrüßt
   * wird (Spezifikation 1, User Story 1; #140). Ist der Installationsspeicher nicht lesbar, gilt das Gerät als neu.
   */
  knowsAccount(): boolean;
  /**
   * Zustand `bootstrap_ausstehend`: wiederholt einen ausstehenden Bootstrap und zieht die Person.
   * `displayName` braucht es nur nach `name_fehlt`.
   */
  setUpAccount(input?: { displayName: DisplayName }): Promise<AccountSetupResult>;
  progress(): OnboardingProgress;
  subscribe(listener: () => void): () => void;
  /** Schritt 1 mit Konto, etwa nach einer Anmeldung ohne Bestätigung: setzt `disclaimer_accepted_at` auf jetzt. */
  acceptDisclaimer(): void;
  readDraft(): OnboardingDraft;
  /**
   * Übernimmt eine Eingabe in den Entwurf. Liegt ein eigenes Budget aus Schritt 7 danach außerhalb des
   * erlaubten Bereichs, etwa nach einer anderen Aktivitätsstufe, entfällt es, und es gilt wieder das
   * berechnete (`keepsManualBudget`).
   */
  updateDraft(change: OnboardingDraftChange): OnboardingDraft;
  /**
   * „Weiter“ in Schritt 3: prüft die Körperdaten des Entwurfs mit den Grenzen des Zielrechners und dem
   * Alter am heutigen Tag. Sind sie gültig, legt es beim ersten Mal die `entryId` für das Startgewicht
   * im Entwurf ab; mit ihr speichert Schritt 8 es ohne Dublette.
   */
  confirmBodyData(): BodyDataResult;
  /** Stand der Körperdaten im Entwurf am heutigen Tag, etwa für den Sperrbildschirm nach einem Neustart. */
  bodyData(): BodyDataCheck;
  /**
   * „Plan speichern“ in Schritt 8: ruft „Erstplan speichern“ des Plan-Moduls mit dem Entwurf am heutigen
   * Tag samt der `entryId` aus Schritt 3 auf; Sporttage und Wiegetag ohne Wahl übernehmen die Vorauswahl.
   * Erneutes Speichern nach „Zurück“ oder einem Fehler trifft dasselbe Startgewicht. Ein Fehler des
   * Plan-Moduls geht an `onError` und endet als `fehlgeschlagen`.
   */
  savePlan(): Promise<PlanSaveResult>;
  /**
   * Ob heute schon ein Plan gilt (`Plan.hasPlanToday`), etwa nach „Zurück“ aus Schritt 9. Dann legt
   * erneutes Speichern nur geänderte Fassungen ab morgen an, und Schritt 8 sagt das (Spezifikation 1,
   * Abschnitt 4; Entscheidung in #134).
   */
  hasPlanToday(): boolean;
  /**
   * Wo der Ablauf mit Konto und bestätigtem Hinweis fortsetzt (Spezifikation 1, Abschnitt 9), etwa nach einem
   * Abbruch oder einer Anmeldung. Hat die Person eine Zielversion, auch von einem anderen Gerät, beginnt er
   * bei Schritt 9 oder dem gemerkten der Schritte 9–11. Sonst setzt er am gemerkten Schritt aus dem Entwurf
   * fort; ohne bestätigte Körperdaten bei Schritt 3, unter 18 Jahren beim Sperrbildschirm.
   */
  resume(): OnboardingPosition;
  /** Merkt den Schritt, an dem der Ablauf jetzt steht, als Gerätezustand. */
  enterStep(step: ResumableStep): void;
  /**
   * Ob der Entwurf dieses Geräts bestätigte Körperdaten trägt. Nur dann führt „Zurück“ aus Schritt 9 in die
   * Schritte davor; auf einem zweiten Gerät gibt es keinen Entwurf.
   */
  hasConfirmedDraft(): boolean;
  /**
   * Abschluss nach Schritt 11, erledigt oder übersprungen: setzt über den Person-Upsert (#110)
   * `onboarding_status = abgeschlossen` samt `onboarding_completed_at`. Danach öffnet die Sitzungs-Weiche
   * „Heute“. Ein Fehler geht an `onError` und endet als `fehlgeschlagen`.
   */
  complete(): CompletionResult;
  /** Für `onAccountOpened` der App-Sitzung mit dem Plan-Modul dieser Datenbank; die Rückgabe löst die Beobachtung beim Sperren. */
  opened(database: LocalDatabase, plan: OnboardingPlan): () => void;
};

export type OnboardingOptions = {
  auth: OnboardingAuth;
  clock: Clock;
  writer: SyncWriter;
  /** Sync-Zyklus der geöffneten Kontodatenbank; `undefined` ohne geöffnete. */
  sync: () => Promise<SyncCycleResult> | undefined;
  /** Installationsspeicher außerhalb der Kontodatenbanken, für `knowsAccount`. */
  memory: InstallationMemory;
  onError: (error: unknown) => void;
  /** Erzeugt die `entryId` des Startgewichts. */
  newId: () => EntityId;
};

/** Was Schritt 2 an die Person des neuen Kontos weitergibt, bis sie angekommen ist. */
type Handover = { accountId: string; disclaimerAcceptedAt: Instant; displayName: DisplayName | null; personPending: boolean };

type OwnPerson = { accountId: string; disclaimerAccepted: boolean };

const loading: OnboardingProgress = { type: 'laedt' };

/** Schlüssel im Installationsspeicher: Auf der Installation war schon einmal ein Konto angemeldet. */
const knownAccountKey = 'konto_angemeldet';
/** Gelesen wird nur, ob der Schlüssel existiert. */
const knownAccountValue = 'ja';

/** Körperdaten gültig und mit „Weiter“ in Schritt 3 bestätigt, erkennbar an der `entryId` des Startgewichts. */
function bodyDataConfirmed(draft: OnboardingDraft, body: BodyDataCheck): boolean {
  return body.type === 'vollstaendig' && draft.startWeightEntryId !== undefined;
}

export function createOnboarding({ auth, clock, writer, sync, memory, onError, newId }: OnboardingOptions): Onboarding {
  let handover: Handover | null = null;
  let current: { database: LocalDatabase; plan: OnboardingPlan; own: OwnPerson | null } | null = null;
  let snapshot: OnboardingProgress = loading;
  const listeners = new Set<() => void>();

  function publish() {
    const own = current?.own ?? null;
    const next: OnboardingProgress = own === null ? loading : { type: 'bereit', disclaimerAccepted: own.disclaimerAccepted };
    if (next.type === snapshot.type && (next.type === 'laedt' || (snapshot.type === 'bereit' && snapshot.disclaimerAccepted === next.disclaimerAccepted))) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  function requireOpened() {
    if (current === null) throw new Error('Onboarding ohne geöffnete Kontodatenbank');
    return current;
  }

  function requireDatabase(): LocalDatabase {
    return requireOpened().database;
  }

  function writeDisclaimer(database: LocalDatabase, acceptedAt: Instant) {
    database.transaction((tx) => updateOwnPerson(tx, writer, { disclaimerAcceptedAt: acceptedAt }, clock.read().instant));
  }

  /** Bestätigung aus Schritt 1 an die angekommene Person des neuen Kontos, genau einmal. */
  function handOver(database: LocalDatabase, own: OwnPerson): boolean {
    if (handover === null || handover.accountId !== own.accountId) return false;
    const { disclaimerAcceptedAt } = handover;
    handover = null;
    if (own.disclaimerAccepted) return false;
    try {
      writeDisclaimer(database, disclaimerAcceptedAt);
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  function knowsAccount(): boolean {
    try {
      return memory.getItemSync(knownAccountKey) !== null;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  /** Jede geöffnete Kontodatenbank heißt: Auf dem Gerät war ein Konto angemeldet, gleich auf welchem Weg. */
  function rememberAccount() {
    if (knowsAccount()) return;
    try {
      memory.setItemSync(knownAccountKey, knownAccountValue);
    } catch (error) {
      onError(error);
    }
  }

  function personArrived(): boolean {
    return current !== null && current.database.read((tx) => readOwnPerson(tx) !== undefined);
  }

  return {
    async register({ disclaimerAcceptedAt, displayName, ...credentials }) {
      const result = await auth.register({ ...credentials, displayName, timeZone: clock.read().timeZone });
      if (result.type === 'registered' || result.type === 'person_pending') {
        handover = { accountId: result.accountId, disclaimerAcceptedAt, displayName, personPending: result.type === 'person_pending' };
      }
      return result;
    },

    async signIn({ disclaimerAcceptedAt, ...credentials }) {
      const result = await auth.signIn(credentials);
      if (result.type !== 'signed_in') return result;
      if (disclaimerAcceptedAt !== undefined) {
        handover = { accountId: result.accountId, disclaimerAcceptedAt, displayName: null, personPending: false };
      } else if (handover?.accountId !== result.accountId) {
        // Eine offene Übergabe eines anderen Kontos, etwa vor einem `401`, gehört nie zu diesem.
        handover = null;
      }
      return result;
    },

    knowsAccount,

    async setUpAccount(input) {
      // Die Übergabe gilt nur für ihr Konto, auch wenn ein anderer Weg als `signIn` angemeldet hat.
      const own = handover !== null && handover.accountId === current?.database.accountId ? handover : null;
      const displayName = input?.displayName ?? (own?.personPending === true ? own.displayName : null);
      if (displayName !== null) {
        const bootstrapped = await auth.bootstrapPerson({ displayName, timeZone: clock.read().timeZone });
        if (bootstrapped.type === 'unreachable') return { type: 'offline' };
        if (bootstrapped.type === 'unauthorized') return { type: 'gesperrt' };
        if (handover !== null) handover = { ...handover, personPending: false };
      }
      const cycle = await sync();
      if (cycle?.pull === 'unauthorized') return { type: 'gesperrt' };
      if (cycle === undefined || (cycle.pull !== 'done' && cycle.pull !== 'nothing_to_do')) return { type: 'offline' };
      return personArrived() ? { type: 'eingerichtet' } : { type: 'name_fehlt' };
    },

    progress: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    acceptDisclaimer() {
      writeDisclaimer(requireDatabase(), clock.read().instant);
    },

    readDraft: () => requireDatabase().read(readOnboardingDraft),

    updateDraft(change) {
      const { instant, localDate } = clock.read();
      return requireDatabase().transaction((tx) => {
        const after = updateOnboardingDraft(tx, change, instant);
        if ('manualBudgetKcal' in change || keepsManualBudget(after, localDate)) return after;
        return updateOnboardingDraft(tx, { manualBudgetKcal: undefined }, instant);
      });
    },

    bodyData: () => requireDatabase().read((tx) => checkBodyData(readOnboardingDraft(tx), clock.read().localDate)),

    confirmBodyData() {
      const { instant, localDate } = clock.read();
      return requireDatabase().transaction((tx): BodyDataResult => {
        const draft = readOnboardingDraft(tx);
        const check = checkBodyData(draft, localDate);
        if (check.type !== 'vollstaendig') return check;
        if (draft.startWeightEntryId === undefined) updateOnboardingDraft(tx, { startWeightEntryId: newId() }, instant);
        return { type: 'bestaetigt' };
      });
    },

    hasPlanToday: () => requireOpened().plan.hasPlanToday(),

    resume() {
      // Die Weiche „`disclaimer_accepted_at` fehlt → Schritt 1“ steht davor in der Route (`progress`). Eine
      // Zielversion gibt es erst nach Schritt 8, also nie ohne Bestätigung; die Reihenfolge aus Abschnitt 9
      // ergibt dasselbe.
      const { database, plan } = requireOpened();
      const { localDate } = clock.read();
      const { step, draft } = database.read((tx) => ({ step: readOnboardingStep(tx), draft: readOnboardingDraft(tx) }));
      if (plan.hasGoalVersion()) return step !== undefined && isSlotStep(step) ? step : 'health';
      const body = checkBodyData(draft, localDate);
      if (body.type === 'minderjaehrig') return 'minderjaehrig';
      if (step === undefined || !bodyDataConfirmed(draft, body)) return 'koerperdaten';
      // Ohne Zielversion ist der Plan noch nicht gespeichert; Schritt 8 ist dann der letzte offene.
      return isSlotStep(step) ? 'wochenplan' : step;
    },

    enterStep(step) {
      const { instant } = clock.read();
      requireDatabase().transaction((tx) => writeOnboardingStep(tx, step, instant));
    },

    hasConfirmedDraft() {
      const { localDate } = clock.read();
      return requireDatabase().read((tx) => {
        const draft = readOnboardingDraft(tx);
        return bodyDataConfirmed(draft, checkBodyData(draft, localDate));
      });
    },

    complete() {
      const { instant } = clock.read();
      try {
        requireDatabase().transaction((tx) => updateOwnPerson(tx, writer, { onboardingStatus: 'abgeschlossen', onboardingCompletedAt: instant }, instant));
        return { type: 'abgeschlossen' };
      } catch (error) {
        onError(error);
        return { type: 'fehlgeschlagen' };
      }
    },

    async savePlan() {
      const { database, plan } = requireOpened();
      const draft = initialPlanDraftOf(database.read(readOnboardingDraft), clock.read().localDate);
      if (draft === null) return { type: 'unvollstaendig' };
      try {
        const saved = await plan.saveInitialPlan(draft);
        if (saved.type === 'gespeichert') return { type: 'gespeichert' };
        if (saved.type === 'ungueltig') return { type: 'unvollstaendig' };
        onError(saved.error);
        return { type: 'fehlgeschlagen' };
      } catch (error) {
        onError(error);
        return { type: 'fehlgeschlagen' };
      }
    },

    opened(database, plan) {
      rememberAccount();
      const entry: { database: LocalDatabase; plan: OnboardingPlan; own: OwnPerson | null } = { database, plan, own: null };
      current = entry;
      publish();
      const stop = database.observe(
        (tx) => {
          const row = readOwnPerson(tx);
          // Die Person kann mit der ersten Seite kommen; der Einstieg steht erst nach der letzten fest.
          if (row === undefined || readLastPullAt(tx) === null) return null;
          return { accountId: row.accountId, disclaimerAccepted: row.disclaimerAcceptedAt !== null };
        },
        (person) => {
          // Der Upsert löst eine neue Meldung aus; erst sie zeigt die bestätigte Person, so dass die Route
          // `onboarding` Schritt 1 nicht kurz aufblitzen lässt.
          if (person !== null && handOver(database, person)) return;
          entry.own = person;
          if (current === entry) publish();
        },
      );
      return () => {
        stop();
        if (current !== entry) return;
        current = null;
        publish();
      };
    },
  };
}

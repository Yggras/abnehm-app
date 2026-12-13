import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { readingOf, type Clock, type ClockReading } from '@abnehm/clock';
import { EntityId, Instant, type DisplayName } from '@abnehm/contracts/base';
import { encouragementMessages } from '@abnehm/contracts/notification-texts';
import { EncouragementKey, ThankEncouragements, thankEncouragementsKey } from '@abnehm/contracts/partner';

import type { ReadContext, TransactionContext } from '../local-db';
import { readDeviceState, writeDeviceState } from '../local-db/device-state';
import { encouragement } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import type { LocalCommand, SyncWriter } from '../sync';

import { activePartner, type ActivePartner } from './coupling-state';
import { encouragementEventTexts } from './texts';
import type { WirEvent } from './wir-events';

// Erhaltene Anfeuerungen in der App (Spezifikation 5, Abschnitte 2 bis 4; #126): die neueste unbedankte des lokalen
// Tags für den Hinweis auf „Heute“ und die Anfeuern-Karte in „Wir“, „Danke“ als Fachbefehl `thankEncouragements`,
// die Anfeuern-Ereignisse für „Neu bei euch“ und das Einmal-Flag des Hinweises auf Mitteilungen. Alles gilt nur in
// der aktiven Kopplung. Ohne React Native, damit Node-Tests laden.

/** Die neueste erhaltene Anfeuerung des lokalen Tags, solange an diesem Tag eine unbedankte liegt. */
export type ReceivedEncouragement = Readonly<{
  senderDisplayName: DisplayName;
  messageKey: EncouragementKey;
  /** Die unbedankten erhaltenen Anfeuerungen des Tags, aufsteigend; ihnen gilt „Danke“. */
  unthankedIds: readonly EntityId[];
}>;

export type ThankOutcome = Readonly<{ type: 'bedankt' }> | Readonly<{ type: 'nichts_offen' }>;

/** Nicht gelöschte Anfeuerungen der aktiven Kopplung, die die eigene Person erhalten (`erhalten`) oder gesendet hat. */
function encouragementsOf(tx: ReadContext, active: ActivePartner, direction: 'erhalten' | 'beide') {
  const own = active.personId;
  return sqliteOf(tx)
    .select({
      id: encouragement.id,
      senderPersonId: encouragement.senderPersonId,
      messageKey: encouragement.messageKey,
      sentAt: encouragement.sentAt,
      thankedAt: encouragement.thankedAt,
    })
    .from(encouragement)
    .where(
      and(
        eq(encouragement.couplingId, active.couplingId),
        isNull(encouragement.deletedAt),
        direction === 'erhalten'
          ? eq(encouragement.recipientPersonId, own)
          : or(eq(encouragement.recipientPersonId, own), eq(encouragement.senderPersonId, own)),
      ),
    )
    .all()
    .map((row) => ({ ...row, sentAt: Instant.parse(row.sentAt), thankedAt: row.thankedAt === null ? null : Instant.parse(row.thankedAt) }));
}

/** Unbedankte erhaltene Anfeuerungen und die neueste erhaltene des lokalen Tags der Ablesung `now`. */
function receivedOn(tx: ReadContext, active: ActivePartner, now: ClockReading) {
  // Der lokale Tag ist der der empfangenden Person: Absendezeitpunkt in ihrer Zone (Spezifikation 5, Abschnitt 3).
  const today = encouragementsOf(tx, active, 'erhalten')
    .filter((row) => readingOf(row.sentAt, now.timeZone).localDate === now.localDate)
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || (a.id < b.id ? -1 : 1));
  return { newest: today.at(-1), unthanked: today.filter((row) => row.thankedAt === null).map((row) => EntityId.parse(row.id)).sort() };
}

/**
 * Inhalt von `top_notice` und der Anfeuern-Karte in „Wir“ (Spezifikation 5, Abschnitte 2 und 3): die neueste
 * erhaltene Anfeuerung des lokalen Tags, sofern an diesem Tag mindestens eine unbedankte erhalten wurde; sonst
 * `null`, ebenso ohne aktive Kopplung. Nach „Danke“ oder mit dem Wechsel des lokalen Tags verschwindet sie.
 */
export function readReceivedToday(tx: ReadContext, now: ClockReading): ReceivedEncouragement | null {
  const active = activePartner(tx);
  if (active === null) return null;
  const { newest, unthanked } = receivedOn(tx, active, now);
  const messageKey = EncouragementKey.safeParse(newest?.messageKey);
  if (unthanked.length === 0 || !messageKey.success) return null;
  return { senderDisplayName: active.partnerDisplayName, messageKey: messageKey.data, unthankedIds: unthanked };
}

/**
 * „Danke ❤️“: bedankt alle unbedankten erhaltenen Anfeuerungen des lokalen Tags sofort lokal und merkt
 * `thankEncouragements` mit ihren IDs vor, in der Transaktion des Aufrufers. Den gültigen Zeitpunkt setzt der Server;
 * der kanonische Datensatz bringt ihn. Kein Push.
 */
export function thankEncouragements(tx: TransactionContext, { writer, clock }: Readonly<{ writer: SyncWriter; clock: Clock }>): ThankOutcome {
  const active = activePartner(tx);
  if (active === null) return { type: 'nichts_offen' };
  const now = clock.read();
  const { unthanked } = receivedOn(tx, active, now);
  if (unthanked.length === 0) return { type: 'nichts_offen' };
  const payload = ThankEncouragements.parse({ encouragementIds: unthanked });
  sqliteOf(tx)
    .update(encouragement)
    .set({ thankedAt: now.instant, updatedAt: now.instant })
    .where(inArray(encouragement.id, payload.encouragementIds))
    .run();
  writer.command(tx, {
    type: 'thankEncouragements',
    businessKey: thankEncouragementsKey(payload.encouragementIds),
    payload,
    knownServerVersion: null,
    affectedRefs: payload.encouragementIds.map((entityId) => ({ entityType: 'encouragement', entityId })),
    referencePaths: [],
  });
  return { type: 'bedankt' };
}

/**
 * Der Fachbefehl für die lokale Befehls-Registry. Erzeugen darf ihn nur `thankEncouragements` oben, das die Kopplung
 * und den lokalen Tag liest. Lehnt der Server dauerhaft ab, etwa nach dem Entkoppeln, gelten die Anfeuerungen wieder
 * als unbedankt: Seine Ablehnung nennt keinen kanonischen Datensatz.
 */
export const thankEncouragementsCommand: LocalCommand<ThankEncouragements> = {
  type: 'thankEncouragements',
  payload: ThankEncouragements,
  referencePaths: [],
  apply() {
    throw new Error('thankEncouragements entsteht nur im Partnerbereich');
  },
  reconcileRejected(tx, operation) {
    const { encouragementIds } = ThankEncouragements.parse(operation.payload);
    sqliteOf(tx).update(encouragement).set({ thankedAt: null }).where(inArray(encouragement.id, encouragementIds)).run();
  },
};

/**
 * Ein Anfeuern-Ereignis für „Neu bei euch“ (Spezifikation 5, Abschnitt 2): „Anna feuert dich an“ und „Du hast Anna
 * angefeuert“ je mit Botschaft, „Anna sagt Danke ❤️“ einmal je Danke-Befehl. Ein Danke-Befehl setzt für alle seine
 * Anfeuerungen denselben Zeitpunkt; daran erkennt die App ihn. Der Server nimmt diesen Zeitpunkt einmal je
 * Push-Anfrage (`push` in `apps/backend/src/sync/sync.ts`). Zwei Danke-Befehle derselben Anfrage zählen deshalb als ein
 * Ereignis; dafür müsste ein zweites Danke entstehen, bevor das erste gesendet ist, für eine erst danach erhaltene
 * Anfeuerung.
 */
export type EncouragementEvent =
  | Readonly<{ type: 'erhalten' | 'gesendet'; id: string; at: Instant; messageKey: EncouragementKey }>
  | Readonly<{ type: 'danke'; id: string; at: Instant }>;

/** Die Anfeuern-Ereignisse der aktiven Kopplung samt Anzeigename des Partners; solo ohne Namen und Ereignisse. */
export type EncouragementEvents = Readonly<{ partnerDisplayName: DisplayName | null; events: readonly EncouragementEvent[] }>;

export const noEncouragementEvents: EncouragementEvents = { partnerDisplayName: null, events: [] };

/** Liest die Anfeuern-Ereignisse der aktiven Kopplung. */
export function readEncouragementEvents(tx: ReadContext): EncouragementEvents {
  const active = activePartner(tx);
  if (active === null) return noEncouragementEvents;
  const events: EncouragementEvent[] = [];
  const thanks = new Set<Instant>();
  for (const row of encouragementsOf(tx, active, 'beide')) {
    const messageKey = EncouragementKey.safeParse(row.messageKey);
    if (!messageKey.success) continue;
    const sent = row.senderPersonId === active.personId;
    events.push({ type: sent ? 'gesendet' : 'erhalten', id: row.id, at: row.sentAt, messageKey: messageKey.data });
    // Nur das Danke des Partners ist ein Ereignis, das eigene nicht.
    if (sent && row.thankedAt !== null) thanks.add(row.thankedAt);
  }
  for (const at of thanks) events.push({ type: 'danke', id: `danke:${at}`, at });
  return { partnerDisplayName: active.partnerDisplayName, events };
}

/** Die Anfeuern-Ereignisse als gemeinsame Ereignisse für „Neu bei euch“ (`wir-events.ts`), mit dem Namen des Partners. */
export function encouragementWirEvents({ partnerDisplayName: name, events }: EncouragementEvents): WirEvent[] {
  if (name === null) return [];
  return events.map((event) => {
    const text =
      event.type === 'danke'
        ? encouragementEventTexts.thanked(name)
        : encouragementEventTexts[event.type === 'erhalten' ? 'received' : 'sent'](name, encouragementMessages[event.messageKey]);
    return { id: `anfeuern:${event.id}`, occurredAt: event.at, icon: 'heart', text };
  });
}

/** Schlüssel des Einmal-Flags im Gerätezustand der Kontodatenbank. */
const permissionHintKey = 'partner.anfeuern_mitteilungshinweis';

/**
 * Ob der einmalige Hinweis auf Mitteilungen ansteht ([#37](https://github.com/Yggras/abnehm-app/issues/37),
 * Abschnitt 9): Eine Anfeuerung ist lokal erhalten, und das Einmal-Flag ist noch nicht gesetzt. Ob er erscheint,
 * entscheidet „Wir“ mit der Erlaubnis.
 */
export function readPermissionHintPending(tx: ReadContext): boolean {
  if (readDeviceState(tx, permissionHintKey) !== undefined) return false;
  const active = activePartner(tx);
  return active !== null && encouragementsOf(tx, active, 'erhalten').length > 0;
}

/** Setzt das Einmal-Flag: Beim ersten Erhalt ist über den Hinweis entschieden, ob er erschien oder nicht. */
export function markPermissionHintDecided(tx: TransactionContext, at: Instant): void {
  writeDeviceState(tx, permissionHintKey, { decidedAt: at }, at);
}

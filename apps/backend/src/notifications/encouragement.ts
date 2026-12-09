import { and, asc, count, eq, inArray, isNull, lt } from 'drizzle-orm';

import type { Clock } from '@abnehm/clock';
import { EntityId, Instant } from '@abnehm/contracts/base';
import { notificationIntentId } from '@abnehm/contracts/notifications';
import {
  EncouragementKey,
  EncouragementRecord,
  encouragementPushStatus,
  SendEncouragement,
  sendEncouragementKey,
  ThankEncouragements,
  thankEncouragementsKey,
} from '@abnehm/contracts/partner';

import { policies } from '../authorization/authorization.ts';
import { changeWriter, updated } from '../coupling/change-writer.ts';
import type { Database } from '../database.ts';
import { couplingMember, encouragement } from '../db/schema/index.ts';
import type { Job } from '../jobs/job-registry.ts';
import { nextServerVersion, recordChange } from '../sync/change-log.ts';
import { CommandRejection, type ServerCommand } from '../sync/commands.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';
import { iso, isoOrNull, serverManaged } from '../sync/registry.ts';
import { canonicalAfterWrite } from '../sync/sync.ts';
import type { FinalStatusObserver } from './push-delivery.ts';

// Anfeuern auf dem Server (Spezifikation 5, Abschnitte 4, 10 und 11; #123). Die Anfeuerung entsteht nur
// über `sendEncouragement`, gedankt wird nur über `thankEncouragements`; ein generisches Update gibt es
// nicht. Die Autorisierung (`encouragement_send`) lässt nur aktive Mitglieder senden und liefert die
// Kopplung samt Partner als Fakten: Der Empfänger kommt allein daraus, nie aus der Nutzlast. Den Push
// stellt der Zusteller aus #142 zu und meldet seinen Endstatus zurück; keine Energiebuchung und keine
// Verbindung zu Tageszielen. Danken (`encouragement_thank`) darf nur der Empfänger, ohne Push (#126); nach
// 30 Tagen setzt ein täglicher Job die Anfeuerung auf Tombstone.

/** Die Anfeuerung im Sync: lesbar für beide aktiven Mitglieder der Kopplung. */
export const encouragementEntity = serverManaged({
  entityType: 'encouragement',
  resource: 'encouragement',
  table: encouragement,
  record: (row) =>
    EncouragementRecord.parse({
      couplingId: row.couplingId,
      senderPersonId: row.senderPersonId,
      recipientPersonId: row.recipientPersonId,
      messageKey: row.messageKey,
      sentAt: iso(row.sentAt),
      localDate: row.localDate,
      timeZone: row.timeZone,
      utcOffsetMinutes: row.utcOffsetMinutes,
      pushStatus: row.pushStatus,
      thankedAt: isoOrNull(row.thankedAt),
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    }),
});

/**
 * Schreibt den Endstatus des `anfeuern`-Intents auf die Anfeuerung zurück (Spezifikation 5, Abschnitt 9);
 * `keine_installation` erscheint dort als `fehlgeschlagen`. Die Änderung bekommt eine Serverversion und
 * kommt per Pull an. Angemeldet am Push-Zusteller (#142).
 */
export const writeBackEncouragementPushStatus: FinalStatusObserver = async (tx, intent) => {
  const [row] = await tx.select({ couplingId: encouragement.couplingId }).from(encouragement).where(eq(encouragement.id, intent.sourceEventId));
  if (row === undefined) return;
  const pushStatus = intent.status === 'keine_installation' ? 'fehlgeschlagen' : intent.status;
  await changeWriter(tx, intent.at)({ entityType: 'encouragement', couplingId: row.couplingId }, async (stamp) => {
    await tx.update(encouragement).set({ pushStatus, ...updated(stamp) }).where(eq(encouragement.id, intent.sourceEventId));
    return intent.sourceEventId;
  });
};

export const sendEncouragementCommand: ServerCommand<SendEncouragement> = {
  type: 'sendEncouragement',
  identity: 'none',
  policy: policies.resource('encouragement_send', 'befehl'),
  payload: SendEncouragement,
  target: (operation) => ({ id: SendEncouragement.parse(operation.payload).encouragementId }),
  canonicalRequest: (operation) => SendEncouragement.parse(operation.payload),
  // Die ID vergibt das Gerät; ein Duplikat ist nur der Retry derselben Anfeuerung.
  duplicate: () => [],
  async execute(tx, { actor, resource, payload, businessKey, at }) {
    if (businessKey !== sendEncouragementKey(payload.encouragementId)) throw new CommandRejection('invalid_payload');
    const messageKey = EncouragementKey.safeParse(payload.messageKey);
    if (!messageKey.success) throw new CommandRejection('unknown_catalog_key');
    // Dieselbe ID ohne verarbeitete Operation desselben Schlüssels gibt es nur bei manipulierter Nutzlast.
    if (resource.exists) throw new CommandRejection('conflict');
    const couplingId = EntityId.parse(resource.couplingId);
    const recipientPersonId = EntityId.parse(resource.partnerPersonId);

    // Die Sperre auf das eigene Mitglied ordnet gleichzeitige Anfeuerungen desselben Absenders, damit
    // nie mehr als drei je Absendertag einen Push bekommen.
    const [sender] = await tx
      .select({ displayName: couplingMember.displayName })
      .from(couplingMember)
      .where(and(eq(couplingMember.couplingId, couplingId), eq(couplingMember.personId, actor.personId)))
      .for('update');
    if (sender === undefined) throw new Error('Absender ist kein Mitglied der Kopplung');
    const [earlier] = await tx
      .select({ total: count() })
      .from(encouragement)
      .where(and(eq(encouragement.senderPersonId, actor.personId), eq(encouragement.localDate, payload.localDate)));
    const receivedAt = Instant.parse(at.toISOString());
    const pushStatus = encouragementPushStatus({ earlierToday: earlier?.total ?? 0, createdAt: payload.createdAt, receivedAt });

    await changeWriter(tx, at)({ entityType: 'encouragement', couplingId }, async (stamp) => {
      await tx.insert(encouragement).values({
        id: payload.encouragementId,
        couplingId,
        senderPersonId: actor.personId,
        recipientPersonId,
        messageKey: messageKey.data,
        sentAt: new Date(payload.createdAt),
        localDate: payload.localDate,
        timeZone: payload.timeZone,
        utcOffsetMinutes: payload.utcOffsetMinutes,
        pushStatus,
        ...stamp,
      });
      return payload.encouragementId;
    });
    if (pushStatus === 'ausstehend') {
      await insertNotificationIntent(tx, {
        intentId: notificationIntentId({ sourceEventId: payload.encouragementId, recipientPersonId, type: 'anfeuern' }),
        sourceEventId: payload.encouragementId,
        recipientPersonId,
        type: 'anfeuern',
        messageKey: 'anfeuern',
        createdAt: receivedAt,
        payload: { senderDisplayName: sender.displayName, encouragementKey: messageKey.data },
      });
    }
    return { changes: [await canonicalAfterWrite(tx, encouragementEntity, payload.encouragementId)], idMappings: [] };
  },
};

export const thankEncouragementsCommand: ServerCommand<ThankEncouragements> = {
  type: 'thankEncouragements',
  identity: 'none',
  policy: policies.resource('encouragement_thank', 'befehl'),
  payload: ThankEncouragements,
  target: (operation) => ({ ids: ThankEncouragements.parse(operation.payload).encouragementIds }),
  // Die Menge zählt, nicht die Reihenfolge; so ist dasselbe Danke von einem zweiten Gerät eine Wiederholung.
  canonicalRequest: (operation) => ({ encouragementIds: [...ThankEncouragements.parse(operation.payload).encouragementIds].sort() }),
  duplicate: () => [],
  async execute(tx, { payload, businessKey, at }) {
    const ids = payload.encouragementIds;
    if (businessKey !== thankEncouragementsKey(ids)) throw new CommandRejection('invalid_payload');
    // Die Sperre ordnet gleichzeitige Danke derselben Person; `thanked_at` entsteht genau einmal, eine schon
    // bedankte Anfeuerung bleibt unverändert. Kein `NotificationIntent`. Alle Anfeuerungen eines Befehls erhalten
    // dasselbe `at`; daran erkennt die App ein Danke-Ereignis (`readEncouragementEvents`). `at` gilt je Push-Anfrage,
    // zwei Danke-Befehle derselben Anfrage teilen es also.
    const open = await tx
      .select({ id: encouragement.id, couplingId: encouragement.couplingId })
      .from(encouragement)
      .where(and(inArray(encouragement.id, ids), isNull(encouragement.thankedAt), isNull(encouragement.deletedAt)))
      .orderBy(asc(encouragement.id))
      .for('update');
    for (const row of open) {
      await changeWriter(tx, at)({ entityType: 'encouragement', couplingId: row.couplingId }, async (stamp) => {
        await tx.update(encouragement).set({ thankedAt: at, ...updated(stamp) }).where(eq(encouragement.id, row.id));
        return row.id;
      });
    }
    const changes = await Promise.all([...ids].sort().map((id) => canonicalAfterWrite(tx, encouragementEntity, id)));
    return { changes, idMappings: [] };
  },
};

/**
 * Aufbewahrung einer Anfeuerung ab ihrem `createdAt` (Spezifikation 5, Abschnitt 4; #36). Das ist der Zeitpunkt auf dem
 * Gerät des Absenders (Abschnitt 10), gespeichert in `sent_at`, nicht der Eingang auf dem Server (`created_at`): Eine
 * offline gesendete Anfeuerung verschwindet sonst später als 30 Tage nach dem Senden.
 */
export const encouragementRetentionMs = 30 * 24 * 60 * 60_000;

/** Abstand der Läufe des Aufbewahrungsjobs: täglich (Spezifikation 5, Abschnitt 4). */
const RETENTION_INTERVAL_MS = 24 * 60 * 60_000;

/**
 * Täglicher Job (Spezifikation 5, Abschnitt 4): setzt jede Anfeuerung, deren `createdAt` (`sent_at`) älter als 30 Tage ist, auf
 * Tombstone. Die Geräte beider Mitglieder entfernen sie beim nächsten Pull; die Tombstones bleiben nach den Regeln
 * von Spezifikation 0 erhalten. Je Anfeuerung eine Transaktion; idempotent, weil er nur nicht gelöschte Zeilen wählt.
 */
export function encouragementRetentionJob({ database, clock }: { database: Database; clock: Clock }): Job {
  async function run() {
    const at = new Date(clock.read().instant);
    const expired = (cutoff: Date) => and(isNull(encouragement.deletedAt), lt(encouragement.sentAt, cutoff));
    const cutoff = new Date(at.getTime() - encouragementRetentionMs);
    const due = await database.db.select({ id: encouragement.id }).from(encouragement).where(expired(cutoff)).orderBy(asc(encouragement.id));
    for (const { id } of due) {
      await database.db.transaction(async (tx) => {
        const [row] = await tx
          .select({ couplingId: encouragement.couplingId })
          .from(encouragement)
          .where(and(eq(encouragement.id, id), expired(cutoff)))
          .for('update');
        if (row === undefined) return;
        const serverVersion = await nextServerVersion(tx);
        await tx.update(encouragement).set({ deletedAt: at, updatedAt: at, serverVersion }).where(eq(encouragement.id, id));
        await recordChange(tx, { position: serverVersion, entityType: 'encouragement', entityId: id, operation: 'delete', couplingId: row.couplingId, createdAt: at });
      });
    }
  }
  return { name: 'anfeuerungen_aufbewahrung', intervalMs: RETENTION_INTERVAL_MS, run };
}

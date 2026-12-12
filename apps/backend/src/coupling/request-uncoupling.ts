import { and, eq } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { notificationIntentId } from '@abnehm/contracts/notifications';
import { RequestUncoupling, requestUncouplingKey } from '@abnehm/contracts/partner';

import { policies } from '../authorization/authorization.ts';
import type { DbExecutor } from '../database.ts';
import { couplingMember } from '../db/schema/index.ts';
import type { SecurityLog } from '../security-log/security-log.ts';
import { CommandRejection, type ServerCommand } from '../sync/commands.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';
import type { Uncoupling, UncouplingResult } from './uncoupling.ts';

// Entkoppeln beantragen (Spezifikation 5, Abschnitte 5, 10 und 11; #130). Ein Mitglied entkoppelt einseitig, ohne
// Zustimmung des Partners. Der Befehl ruft in seiner Transaktion den Entkopplungs-Kern aus #107 auf. Der archiviert
// Kopplung und Insel, beendet offene Aktionen und erzeugt die Revocation-Notices. Nimmt der Kern an, legt der Befehl
// den informierenden Intent `entkopplung` für den Partner an und schreibt die Entkopplung ohne Inhalte ins
// Sicherheitslog (#22). Ist die Kopplung schon archiviert, lautet das Ergebnis `abgelehnt`, dann ohne Intent und
// Logeintrag. Das kanonische Ergebnis sind Aktion und Archivstatus der Kopplung; beides darf die antragstellende
// Person auch danach lesen.

/** Wer entkoppelt: Konto für das Sicherheitslog, Person für die Kopplung. */
export type UncouplingRequester = Readonly<{ accountId: EntityId; personId: EntityId }>;

export type UncouplingRequests = {
  /** Der Fachbefehl für die Befehls-Registry des Syncs. */
  command: ServerCommand<RequestUncoupling>;
  /**
   * Was der Befehl nach der Autorisierung tut, in der Transaktion des Aufrufers: Kern, Intent und Sicherheitslog.
   * Außer dem Befehl nutzt ihn nur der Schritt `entkoppeln` der Seeds (#117), damit es keinen zweiten Weg gibt.
   */
  request(
    tx: DbExecutor,
    request: Readonly<{ requester: UncouplingRequester; couplingId: EntityId; actionId: EntityId; at: Date }>,
  ): Promise<UncouplingResult>;
};

export function createUncouplingRequests({ uncoupling, securityLog }: Readonly<{ uncoupling: Uncoupling; securityLog: SecurityLog }>): UncouplingRequests {
  async function request(
    tx: DbExecutor,
    { requester, couplingId, actionId, at }: Readonly<{ requester: UncouplingRequester; couplingId: EntityId; actionId: EntityId; at: Date }>,
  ): Promise<UncouplingResult> {
    const result = await uncoupling.uncouple(tx, { actionId, couplingId, requesterPersonId: requester.personId, at });
    if (result.status !== 'angenommen') return result;
    // Die Mitglieder samt Anzeigenamen bleiben nach dem Entkoppeln erhalten (#107).
    const [sender] = await tx
      .select({ displayName: couplingMember.displayName })
      .from(couplingMember)
      .where(and(eq(couplingMember.couplingId, couplingId), eq(couplingMember.personId, requester.personId)));
    if (sender === undefined) throw new Error('Entkoppelnde Person ist kein Mitglied der Kopplung');
    const recipientPersonId = result.partnerPersonId;
    await insertNotificationIntent(tx, {
      intentId: notificationIntentId({ sourceEventId: actionId, recipientPersonId, type: 'entkopplung' }),
      sourceEventId: actionId,
      recipientPersonId,
      type: 'entkopplung',
      messageKey: 'entkopplung',
      createdAt: Instant.parse(at.toISOString()),
      payload: { actionId, senderDisplayName: sender.displayName },
    });
    await securityLog.record({ type: 'entkopplung', accountId: requester.accountId, couplingId }, tx);
    return result;
  }

  const command: ServerCommand<RequestUncoupling> = {
    type: 'requestUncoupling',
    identity: 'none',
    policy: policies.resource('uncoupling_request', 'befehl'),
    payload: RequestUncoupling,
    target: (operation) => ({ id: RequestUncoupling.parse(operation.payload).actionId }),
    canonicalRequest: (operation) => RequestUncoupling.parse(operation.payload),
    // Die ID vergibt das Gerät; ein Duplikat ist nur der Retry derselben Entkopplung.
    duplicate: () => [],
    async execute(tx, { actor, resource, payload, businessKey, at }) {
      if (businessKey !== requestUncouplingKey(payload.actionId)) throw new CommandRejection('invalid_payload');
      // Dieselbe ID ohne verarbeitete Operation desselben Schlüssels gibt es nur bei manipulierter Nutzlast.
      if (resource.exists) throw new CommandRejection('conflict');
      const result = await request(tx, {
        requester: { accountId: actor.accountId, personId: actor.personId },
        couplingId: EntityId.parse(resource.couplingId),
        actionId: payload.actionId,
        at,
      });
      return { changes: result.changes, idMappings: [] };
    },
  };

  return { command, request };
}

import { and, eq, ne } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { IslandRole } from '@abnehm/contracts/island';
import { notificationIntentId } from '@abnehm/contracts/notifications';

import { changeWriter, updated } from '../coupling/change-writer.ts';
import type { SharedActionKind } from '../coupling/shared-actions.ts';
import type { DbExecutor } from '../database.ts';
import { couplingMember, island, sharedAction } from '../db/schema/index.ts';
import { CommandRejection } from '../sync/commands.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';

// Rollentausch (Spezifikation 4, Abschnitte 2.5 und 7; #196): Eine Person beantragt ihn, der Partner nimmt an
// oder lehnt ab. Den Rahmen samt Beteiligung, Zurückziehen und Ablehnen liefert `shared-actions.ts` (#107). Bei
// Annahme tauscht der Server beide Rollen in der Transaktion der Entscheidung. Felder behalten ihre Person,
// gebaute Objekte stehen unverändert; Bauen, Platzieren und Einzahlen lesen danach die neue Rolle
// (`playing-role.ts`, `community-projects.ts`).
//
// Höchstens ein offener Tausch je Kopplung (Designwert dieses Tickets, nicht belegt): Zwei angenommene Anträge
// tauschten sonst zweimal, also zurück. Die Sperre auf der Insel ordnet gleichzeitige Anträge und Entscheidungen.

/** Sperrt die Insel der Kopplung; nur eine aktive, also geschlüpfte und nicht archivierte Insel lässt tauschen. */
async function lockActiveIsland(tx: DbExecutor, couplingId: string): Promise<void> {
  const [current] = await tx.select({ state: island.state }).from(island).where(eq(island.couplingId, couplingId)).for('update');
  if (current?.state !== 'aktiv') throw new CommandRejection('conflict');
}

export const roleSwapKind: SharedActionKind<'rollentausch'> = {
  type: 'rollentausch',
  async request(tx, { action, partnerPersonId, at }) {
    await lockActiveIsland(tx, action.couplingId);
    const [other] = await tx
      .select({ id: sharedAction.id })
      .from(sharedAction)
      .where(and(eq(sharedAction.couplingId, action.couplingId), eq(sharedAction.kind, 'rollentausch'), eq(sharedAction.status, 'offen'), ne(sharedAction.id, action.id)))
      .limit(1);
    if (other !== undefined) throw new CommandRejection('conflict');
    const [requester] = await tx
      .select({ displayName: couplingMember.displayName })
      .from(couplingMember)
      .where(and(eq(couplingMember.couplingId, action.couplingId), eq(couplingMember.personId, action.requesterPersonId)));
    if (requester === undefined) throw new Error('Antragsteller ist kein Mitglied der Kopplung');
    await insertNotificationIntent(tx, {
      intentId: notificationIntentId({ sourceEventId: action.id, recipientPersonId: partnerPersonId, type: 'rollen_anfrage' }),
      sourceEventId: action.id,
      recipientPersonId: partnerPersonId,
      type: 'rollen_anfrage',
      messageKey: 'rollen_anfrage.rollentausch',
      createdAt: Instant.parse(at.toISOString()),
      payload: { actionId: action.id, kind: 'rollentausch', senderDisplayName: requester.displayName },
    });
  },
  async accept(tx, { action, at }) {
    await lockActiveIsland(tx, action.couplingId);
    const couplingId = EntityId.parse(action.couplingId);
    const members = await tx
      .select({ id: couplingMember.id, role: couplingMember.role })
      .from(couplingMember)
      .where(eq(couplingMember.couplingId, couplingId))
      .orderBy(couplingMember.id)
      .for('update');
    const [first, second] = members.map((member) => ({ id: member.id, role: IslandRole.parse(member.role) }));
    if (members.length !== 2 || first === undefined || second === undefined) throw new Error('Rollentausch ohne zwei Mitglieder mit Rolle');
    // Je Kopplung ist eine Rolle eindeutig (`coupling_member_role_uq`) und wird je Zeile geprüft; deshalb gibt
    // das erste Mitglied seine Rolle zuerst ab. Jede Zwischenstufe bekommt eine Serverversion, der Pull liefert
    // jedes Mitglied an der Stelle seiner letzten Änderung (`coupling-entities.ts` in der App).
    const write = changeWriter(tx, at);
    const assign = (memberId: string, role: IslandRole | null) =>
      write({ entityType: 'coupling_member', couplingId }, async (stamp) => {
        await tx.update(couplingMember).set({ role, ...updated(stamp) }).where(eq(couplingMember.id, memberId));
        return memberId;
      });
    await assign(first.id, null);
    await assign(second.id, first.role);
    await assign(first.id, second.role);
  },
};

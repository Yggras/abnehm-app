import { eq } from 'drizzle-orm';

import { EntityId } from '@abnehm/contracts/base';

import type { SharedActionKind } from '../coupling/shared-actions.ts';
import { island } from '../db/schema/index.ts';
import { CommandRejection } from '../sync/commands.ts';
import { hatch } from './hatching.ts';
import { notifyRoleRequest } from './role-request.ts';

// Rollenwahl (Spezifikation 4, Abschnitte 2.4 und 7): Eine Person schlägt die Verteilung vor, indem sie
// ihre eigene Rolle wählt; der Partner antwortet. Den Rahmen samt Beteiligung, Zurückziehen und
// Ablehnen liefert `shared-actions.ts` (#107), höchstens eine offene Rollenwahl je Kopplung der partielle
// Unique-Index `shared_action_open_role_choice_uq`: Der zweite gleichzeitige Antrag scheitert mit
// `conflict`. Hier stehen nur die Regeln dieser Art.

/**
 * Die Art `rollenwahl`. Beantragen geht nur, solange die Insel auf die Rollen wartet, und benachrichtigt
 * den Partner in derselben Transaktion (`rollen_anfrage`). Die Annahme ist das Schlüpfen (`hatching.ts`,
 * #184) in der Zone des annehmenden Geräts.
 */
export const roleChoiceKind: SharedActionKind<'rollenwahl'> = {
  type: 'rollenwahl',
  async request(tx, context) {
    const { action } = context;
    // Die Sperre ordnet den Antrag hinter ein gleichzeitiges Schlüpfen derselben Insel.
    const [current] = await tx.select({ state: island.state }).from(island).where(eq(island.couplingId, action.couplingId)).for('share');
    if (current?.state !== 'wartet_auf_rollen') throw new CommandRejection('conflict');
    await notifyRoleRequest(tx, context);
  },
  async accept(tx, { action, partnerPersonId, at, timeZone }) {
    await hatch(tx, {
      couplingId: EntityId.parse(action.couplingId),
      proposerPersonId: EntityId.parse(action.requesterPersonId),
      proposerRole: action.payload.proposerRole,
      partnerPersonId,
      timeZone,
      at,
    });
  },
};

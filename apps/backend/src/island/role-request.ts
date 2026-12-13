import { and, eq } from 'drizzle-orm';

import { Instant } from '@abnehm/contracts/base';
import { notificationIntentId } from '@abnehm/contracts/notifications';

import type { SharedActionContext } from '../coupling/shared-actions.ts';
import type { DbExecutor } from '../database.ts';
import { couplingMember } from '../db/schema/index.ts';
import { insertNotificationIntent } from '../sync/notification-intents.ts';

/** Anzeigename der antragstellenden Person für den Push an den Partner (#196, #198). */
export async function requesterDisplayName(tx: DbExecutor, action: Readonly<{ couplingId: string; requesterPersonId: string }>): Promise<string> {
  const [requester] = await tx
    .select({ displayName: couplingMember.displayName })
    .from(couplingMember)
    .where(and(eq(couplingMember.couplingId, action.couplingId), eq(couplingMember.personId, action.requesterPersonId)));
  if (requester === undefined) throw new Error('Antragsteller ist kein Mitglied der Kopplung');
  return requester.displayName;
}

/**
 * Der Push `rollen_anfrage` an den Partner (Spezifikation 4, Abschnitt 12), in der Transaktion des Antrags. Rollenwahl
 * (#180) und Rollentausch (#196) unterscheidet der Textkatalog über `kind` und den `messageKey`.
 */
export async function notifyRoleRequest(
  tx: DbExecutor,
  { action, partnerPersonId, at }: SharedActionContext<'rollenwahl'> | SharedActionContext<'rollentausch'>,
): Promise<void> {
  const senderDisplayName = await requesterDisplayName(tx, action);
  const kind = action.type;
  await insertNotificationIntent(tx, {
    intentId: notificationIntentId({ sourceEventId: action.id, recipientPersonId: partnerPersonId, type: 'rollen_anfrage' }),
    sourceEventId: action.id,
    recipientPersonId: partnerPersonId,
    type: 'rollen_anfrage',
    messageKey: `rollen_anfrage.${kind}`,
    createdAt: Instant.parse(at.toISOString()),
    payload: { actionId: action.id, kind, senderDisplayName },
  });
}

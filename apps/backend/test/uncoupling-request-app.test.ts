import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';
import { notificationIntentId } from '@abnehm/contracts/notifications';
import { CanonicalRecord, type PushResult } from '@abnehm/contracts/sync';

import { coupling, island, notificationIntent, securityLog, sharedAction } from '../src/db/schema/index.ts';
import { authorizationCases } from './support/authorization.ts';
import { actionIdOf, invitedCouple, roleChoiceRequest } from './support/shared-actions.ts';
import { pullAll, push } from './support/sync.ts';
import { requestUncouplingScenario, uncouplingOp } from './support/uncoupling-request.ts';

// Nachweis für #130 über HTTP und Sync: `requestUncoupling` (Spezifikation 5, Abschnitte 5, 10 und 11). Ein Mitglied
// entkoppelt einseitig und sofort; der Befehl ruft den Entkopplungs-Kern aus #107 auf, legt den Intent `entkopplung`
// für den Partner an und schreibt ins Sicherheitslog. Ist die Kopplung schon archiviert, lautet das Ergebnis
// `abgelehnt`. Vorgemerkt und Zurückziehen ohne Netz prüft `uncoupling-request-sync-app.test.ts` mit der App-Engine.

type Couple = Awaited<ReturnType<typeof invitedCouple>>;

const db = (couple: Couple) => couple.backend.database.db;
const applied = (result: PushResult | undefined) => {
  if (result?.type !== 'applied' && result?.type !== 'already_applied') throw new Error(`Nicht angenommen: ${JSON.stringify(result)}`);
  return result;
};
const actionOf = (result: PushResult | undefined) => applied(result).changes?.find((change) => change.entityType === 'shared_action');
const uncouplings = (couple: Couple) => db(couple).select().from(securityLog).where(eq(securityLog.eventType, 'entkopplung'));
const intents = (couple: Couple) => db(couple).select().from(notificationIntent).where(eq(notificationIntent.type, 'entkopplung'));

describe('requestUncoupling über HTTP und Sync (#130)', { timeout: 30_000 }, () => {
  it('nimmt einseitig und sofort an: Aktion und archivierte Kopplung als kanonisches Ergebnis, ohne Zutun des Partners', async () => {
    const couple = await invitedCouple();
    const operation = uncouplingOp();
    const [result] = await push(couple.backend, couple.anna.device, [operation]);

    const changes = applied(result).changes!.map((change) => CanonicalRecord.parse(change));
    expect(changes.map(({ entityType, entityId, data }) => ({ entityType, entityId, status: data.status }))).toEqual([
      { entityType: 'shared_action', entityId: operation.payload.actionId, status: 'angenommen' },
      { entityType: 'coupling', entityId: couple.couplingId, status: 'archiviert' },
    ]);
    expect(changes[0]!.data).toMatchObject({ type: 'entkoppeln', requesterPersonId: couple.anna.personId, couplingId: couple.couplingId, payload: {} });
    const [archived] = await db(couple).select({ status: coupling.status }).from(coupling).where(eq(coupling.id, couple.couplingId));
    const [archivedIsland] = await db(couple).select({ state: island.state }).from(island).where(eq(island.couplingId, couple.couplingId));
    expect({ coupling: archived?.status, island: archivedIsland?.state }).toEqual({ coupling: 'archiviert', island: 'archiviert' });
  });

  it('legt den informierenden Intent `entkopplung` für den Partner an, mit Annas Namen und ohne Gesundheitsdaten', async () => {
    const couple = await invitedCouple();
    const operation = uncouplingOp();
    await push(couple.backend, couple.anna.device, [operation]);

    const { actionId } = operation.payload;
    expect(await intents(couple)).toEqual([
      expect.objectContaining({
        intentId: notificationIntentId({ sourceEventId: actionId, recipientPersonId: EntityId.parse(couple.philipp.personId), type: 'entkopplung' }),
        sourceEventId: actionId,
        recipientPersonId: couple.philipp.personId,
        messageKey: 'entkopplung',
        payload: { actionId, senderDisplayName: 'Anna' },
        status: 'offen',
      }),
    ]);
  });

  it('schreibt die Entkopplung ohne Inhalte ins Sicherheitslog', async () => {
    const couple = await invitedCouple();
    await push(couple.backend, couple.anna.device, [uncouplingOp()]);

    expect(await uncouplings(couple)).toEqual([
      expect.objectContaining({ eventType: 'entkopplung', accountId: couple.anna.accountId, details: { accountId: couple.anna.accountId, couplingId: couple.couplingId } }),
    ]);
  });

  it('beide Geräte erhalten beim nächsten Pull die Revocation-Notice der Kopplung; die Entkopplung liest nur Anna', async () => {
    const couple = await invitedCouple();
    const operation = uncouplingOp();
    await push(couple.backend, couple.anna.device, [operation]);

    for (const [person, cursor] of [[couple.anna, couple.cursors.anna], [couple.philipp, couple.cursors.philipp]] as const) {
      const { changes } = await pullAll(couple.backend, person.device, cursor);
      const notices = changes.filter((change) => change.entityType === 'revocation_notice').map((change) => CanonicalRecord.parse(change).data);
      expect(notices).toEqual([expect.objectContaining({ recipientPersonId: person.personId, couplingId: couple.couplingId, target: { type: 'kopplung' }, reason: 'entkopplung' })]);
      expect(changes.filter((change) => change.entityType === 'partner_summary' || change.entityType === 'partner_daily_goal_status').every((change) => change.type === 'tombstone')).toBe(true);
      // Der Partner erhält die Aktion nie, nur den Intent (Spezifikation 5, Abschnitt 11).
      expect(changes.some((change) => change.entityId === operation.payload.actionId)).toBe(false);
    }
  });

  it('beendet offene gemeinsame Aktionen über den Kern, ohne den Übergang zu wiederholen', async () => {
    const couple = await invitedCouple();
    const roleChoice = roleChoiceRequest();
    applied((await push(couple.backend, couple.anna.device, [roleChoice]))[0]);
    await push(couple.backend, couple.philipp.device, [uncouplingOp()]);

    const [withdrawn] = await db(couple).select({ status: sharedAction.status }).from(sharedAction).where(eq(sharedAction.id, actionIdOf(roleChoice)));
    expect(withdrawn?.status).toBe('zurueckgezogen');
    // Philipp entkoppelt, also erhält Anna den Intent.
    expect((await intents(couple)).map((intent) => intent.recipientPersonId)).toEqual([couple.anna.personId]);
  });

  it('ist die Kopplung schon archiviert, lautet das Ergebnis `abgelehnt`, ohne zweiten Intent oder Logeintrag', async () => {
    const couple = await invitedCouple();
    // Anna entkoppelt, während Philipps Entkopplung noch offline vorgemerkt ist.
    await push(couple.backend, couple.anna.device, [uncouplingOp()]);
    const late = uncouplingOp();
    const [result] = await push(couple.backend, couple.philipp.device, [late]);

    const action = CanonicalRecord.parse(actionOf(result));
    expect({ entityId: action.entityId, status: action.data.status }).toEqual({ entityId: late.payload.actionId, status: 'abgelehnt' });
    expect(applied(result).changes!.map((change) => CanonicalRecord.parse(change).data.status)).toEqual(['abgelehnt', 'archiviert']);
    expect(await intents(couple)).toHaveLength(1);
    expect(await uncouplings(couple)).toHaveLength(1);
  });

  it('der Retry einer angenommenen Entkopplung erhält ihr Ergebnis erneut, ohne zweiten Übergang', async () => {
    const couple = await invitedCouple();
    const operation = uncouplingOp();
    const [first] = await push(couple.backend, couple.anna.device, [operation]);
    const [retry] = await push(couple.backend, couple.anna.device, [operation]);

    expect(retry).toEqual({ ...applied(first), type: 'already_applied' });
    expect(await intents(couple)).toHaveLength(1);
    expect(await uncouplings(couple)).toHaveLength(1);
  });

  it('lehnt einen falschen fachlichen Schlüssel ab; dieselbe Entkopplung von einem zweiten Gerät ist ein Duplikat', async () => {
    const couple = await invitedCouple();
    const first = uncouplingOp();
    const [wrongKey] = await push(couple.backend, couple.anna.device, [uncouplingOp({}, { businessKey: 'entkoppeln:irgendwas' })]);
    expect(wrongKey).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' } });

    await push(couple.backend, couple.anna.device, [first]);
    const [secondDevice] = await push(couple.backend, couple.anna.device, [uncouplingOp({ actionId: first.payload.actionId })]);
    expect(secondDevice).toMatchObject({ type: 'already_applied' });
    expect(await uncouplings(couple)).toHaveLength(1);
  });

  it('lehnt eine Nutzlast mit Kopplung oder Partner ab: beides bestimmt der Server', async () => {
    const couple = await invitedCouple();
    const [result] = await push(couple.backend, couple.anna.device, [uncouplingOp({ couplingId: couple.couplingId })]);

    expect(result).toMatchObject({ type: 'permanently_rejected', error: { code: 'invalid_payload' } });
    const [active] = await db(couple).select({ status: coupling.status }).from(coupling).where(eq(coupling.id, couple.couplingId));
    expect(active?.status).toBe('aktiv');
  });
});

describe('Autorisierung von requestUncoupling (#98)', { timeout: 30_000 }, () => {
  for (const { name, run } of authorizationCases(requestUncouplingScenario)) it(name, run, 30_000);
});

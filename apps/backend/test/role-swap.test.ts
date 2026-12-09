import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { NotificationIntent } from '@abnehm/contracts/notifications';
import { notificationTexts } from '@abnehm/contracts/notification-texts';

import { couplingMember, notificationIntent } from '../src/db/schema/index.ts';
import type { TestBackend } from './support/app.ts';
import { personWithSession } from './support/authorization.ts';
import { buildOp, builtWorld, fieldKeys, type BuildWorld } from './support/building.ts';
import { coupledWorld, worldStart } from './support/coupled-world.ts';
import { actionIdOf, decideOp, recordsOf, roleSwapRequest, uncoupleAs } from './support/shared-actions.ts';
import { pullAll, push, pushOutcome } from './support/sync.ts';

// Nachweis für #196: die Art `rollentausch` (Spezifikation 4, Abschnitte 2.5 und 7) über Push und Pull der echten
// Hono-App mit isoliertem Postgres und Testuhr. Anna hat Natur, Philipp Bauen (`builtWorld`). Die Einzahlung nach
// dem Tausch belegt `contribute-to-project.test.ts`.

/** Intents des Rollentauschs; die Rollenwahl vor dem Schlüpfen hat ihren eigenen. */
async function intentsOf(backend: TestBackend) {
  const rows = await backend.database.db.select().from(notificationIntent).where(eq(notificationIntent.messageKey, 'rollen_anfrage.rollentausch'));
  return rows.map(({ intentId, sourceEventId, recipientPersonId, type, messageKey, createdAt, payload }) =>
    NotificationIntent.parse({ intentId, sourceEventId, recipientPersonId, type, messageKey, createdAt: createdAt.toISOString(), payload }),
  );
}

/** Rolle je Person, wie Annas Gerät sie per Pull erhält. */
async function rolesSeenBy(world: BuildWorld) {
  const members = Object.values(recordsOf((await pullAll(world.backend, world.anna.device)).changes, 'coupling_member'));
  return Object.fromEntries(members.map(({ personId, role }) => [personId, role]));
}

/** Rolle je Person in Postgres; auch nach der Entkopplung, wenn niemand mehr pullt. */
async function rolesInDb(world: BuildWorld) {
  const members = await world.backend.database.db.select().from(couplingMember).where(eq(couplingMember.couplingId, world.couplingId));
  return Object.fromEntries(members.map(({ personId, role }) => [personId, role]));
}

/** Philipp beantragt den Rollentausch; liefert die ID der Aktion. */
async function requested(world: BuildWorld) {
  const operation = roleSwapRequest();
  if ((await pushOutcome(world.backend, world.philipp.device, operation)) !== 'erlaubt') throw new Error('Antrag fehlgeschlagen');
  return actionIdOf(operation);
}

describe('Rollentausch beantragen und entscheiden', { timeout: 20_000 }, () => {
  it('Tracer Bullet: Philipp beantragt, Anna erfährt es per Push und nimmt an; die Rollen sind getauscht, Felder und Objekte bleiben', async () => {
    const world = await builtWorld();
    const [built] = await push(world.backend, world.philipp.device, [buildOp({ fieldId: world.fieldId(fieldKeys.philippsRollenbereich), blueprintKey: 'laterne' })]);
    expect(built?.type).toBe('applied');
    const before = await pullAll(world.backend, world.anna.device);
    const operation = roleSwapRequest();

    const [request] = await push(world.backend, world.philipp.device, [operation]);

    expect(request).toMatchObject({ type: 'applied', changes: [{ entityType: 'shared_action', data: { type: 'rollentausch', status: 'offen', payload: {} } }] });
    const [intent] = await intentsOf(world.backend);
    expect(intent).toEqual({
      intentId: `${actionIdOf(operation)}:${world.anna.personId}:rollen_anfrage`,
      sourceEventId: actionIdOf(operation),
      recipientPersonId: world.anna.personId,
      type: 'rollen_anfrage',
      messageKey: 'rollen_anfrage.rollentausch',
      createdAt: worldStart.instant,
      payload: { actionId: actionIdOf(operation), kind: 'rollentausch', senderDisplayName: 'Philipp' },
    });
    expect(notificationTexts.renderStored(intent!.messageKey, intent!.payload)).toEqual({
      type: 'rendered',
      text: { title: 'Philipp möchte die Rollen tauschen', body: 'Du entscheidest in „Wir“.' },
    });

    const [decision] = await push(world.backend, world.anna.device, [decideOp(actionIdOf(operation), 'annehmen')]);

    expect(decision).toMatchObject({ type: 'applied', changes: [{ data: { status: 'angenommen', decidedAt: worldStart.instant } }] });
    expect(await rolesSeenBy(world)).toEqual({ [world.philipp.personId]: 'natur', [world.anna.personId]: 'bauen' });
    // Nur die Rollen ändern sich: Felder behalten ihre Person, die Laterne steht unverändert, der Fortschritt bleibt.
    const { changes } = await pullAll(world.backend, world.anna.device, before.cursor);
    expect([...new Set(changes.map((change) => change.entityType))].sort()).toEqual(['coupling_member', 'shared_action']);
    expect(await intentsOf(world.backend)).toHaveLength(1);
  });

  it('Platzierung nach dem Tausch: im Rollenbereich gilt die neue Rolle, die alte Laterne bleibt stehen', async () => {
    const world = await builtWorld();
    const rollenbereich = world.fieldId(fieldKeys.philippsRollenbereich);
    await push(world.backend, world.philipp.device, [buildOp({ fieldId: rollenbereich, blueprintKey: 'laterne' })]);
    await push(world.backend, world.anna.device, [decideOp(await requested(world), 'annehmen')]);
    const daneben = world.fieldId('grundinsel:4:1');

    const [bauen, natur] = await push(world.backend, world.philipp.device, [
      buildOp({ fieldId: daneben, blueprintKey: 'holzweg' }),
      buildOp({ fieldId: daneben, blueprintKey: 'blumenwiese' }),
    ]);

    expect(bauen).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
    expect(natur).toMatchObject({ type: 'applied' });
    const objects = Object.values(recordsOf((await pullAll(world.backend, world.philipp.device)).changes, 'island_object'));
    expect(objects.map(({ catalogKey, fieldId }) => [catalogKey, fieldId]).sort()).toEqual([['blumenwiese', daneben], ['laterne', rollenbereich]]);
  });

  it('ablehnen: die Rollen bleiben, Philipp kann danach erneut beantragen', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);

    const [declined] = await push(world.backend, world.anna.device, [decideOp(actionId, 'ablehnen')]);

    expect(declined).toMatchObject({ type: 'applied', changes: [{ data: { status: 'abgelehnt' } }] });
    expect(await rolesSeenBy(world)).toEqual({ [world.philipp.personId]: 'bauen', [world.anna.personId]: 'natur' });
    expect(await pushOutcome(world.backend, world.philipp.device, roleSwapRequest())).toBe('erlaubt');
  });

  it('zurückziehen: der Antrag endet, Anna nimmt danach nichts mehr an, die Rollen bleiben', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);

    const [withdrawn] = await push(world.backend, world.philipp.device, [decideOp(actionId, 'zurueckziehen')]);
    const [accepted] = await push(world.backend, world.anna.device, [decideOp(actionId, 'annehmen')]);

    expect(withdrawn).toMatchObject({ type: 'applied', changes: [{ data: { status: 'zurueckgezogen' } }] });
    expect(accepted).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
    expect(await rolesSeenBy(world)).toEqual({ [world.philipp.personId]: 'bauen', [world.anna.personId]: 'natur' });
  });

  it('ein zweiter Tausch tauscht zurück', async () => {
    const world = await builtWorld();
    await push(world.backend, world.anna.device, [decideOp(await requested(world), 'annehmen')]);
    await push(world.backend, world.anna.device, [decideOp(await requested(world), 'annehmen')]);

    expect(await rolesSeenBy(world)).toEqual({ [world.philipp.personId]: 'bauen', [world.anna.personId]: 'natur' });
  });

  it('höchstens ein offener Tausch je Kopplung: ein zweiter Antrag, auch der des Partners, scheitert mit conflict', async () => {
    const world = await builtWorld();
    await requested(world);

    expect(await push(world.backend, world.anna.device, [roleSwapRequest()])).toMatchObject([{ type: 'permanently_rejected', error: { code: 'conflict' } }]);
    expect(await push(world.backend, world.philipp.device, [roleSwapRequest()])).toMatchObject([{ type: 'permanently_rejected', error: { code: 'conflict' } }]);
    expect(await intentsOf(world.backend)).toHaveLength(1);
  });

  it('gleichzeitige Anträge beider Personen: genau einer bleibt offen', async () => {
    const world = await builtWorld();

    const [[vonPhilipp], [vonAnna]] = await Promise.all([
      push(world.backend, world.philipp.device, [roleSwapRequest()]),
      push(world.backend, world.anna.device, [roleSwapRequest()]),
    ]);

    expect([vonPhilipp!.type, vonAnna!.type].sort()).toEqual(['applied', 'permanently_rejected']);
    expect(await intentsOf(world.backend)).toHaveLength(1);
  });

  it('beantragen geht nur bei aktiver Insel: vor dem Schlüpfen conflict, ohne Push', async () => {
    const world = await coupledWorld();

    expect(await push(world.backend, world.philipp.device, [roleSwapRequest()])).toMatchObject([{ type: 'permanently_rejected', error: { code: 'conflict' } }]);
    expect(await intentsOf(world.backend)).toEqual([]);
  });
});

describe('Autorisierung des Rollentauschs', { timeout: 20_000 }, () => {
  it('fremde Person: weder beantragen auf fremder Insel noch entscheiden noch zurückziehen', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);
    const stranger = (await personWithSession(world.backend, 'fremd@example.test')).device;

    expect(await pushOutcome(world.backend, stranger, decideOp(actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, stranger, decideOp(actionId, 'zurueckziehen'))).toBe('verweigert');
    // Ohne Kopplung gibt es keine Insel, auf der die Person tauschen könnte.
    expect(await pushOutcome(world.backend, stranger, roleSwapRequest())).toBe('verweigert');
    expect(await rolesSeenBy(world)).toEqual({ [world.philipp.personId]: 'bauen', [world.anna.personId]: 'natur' });
  });

  it('Antragsteller entscheidet selbst: verweigert, die Gegenprobe des Partners gelingt', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);

    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'ablehnen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'annehmen'))).toBe('erlaubt');
  });

  it('Partner zieht zurück: verweigert, die Gegenprobe des Antragstellers gelingt', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);

    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'zurueckziehen'))).toBe('erlaubt');
  });

  it('archivierte Kopplung: weder beantragen noch über den vorher offenen Antrag entscheiden; die Rollen bleiben', async () => {
    const world = await builtWorld();
    const actionId = await requested(world);
    await uncoupleAs(world.backend, { couplingId: world.couplingId, requesterPersonId: world.anna.personId });

    expect(await pushOutcome(world.backend, world.philipp.device, roleSwapRequest())).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await rolesInDb(world)).toEqual({ [world.philipp.personId]: 'bauen', [world.anna.personId]: 'natur' });
  });
});

import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';
import { sharedActionRequestKey } from '@abnehm/contracts/island';

import { islandObject } from '../src/db/schema/index.ts';
import { authorizationCases } from './support/authorization.ts';
import { buildAs, fieldKeys } from './support/building.ts';
import { worldStart } from './support/coupled-world.ts';
import { giftOp, giftRequested, giftWorld } from './support/deco-gift.ts';
import {
  actionIdOf,
  decideOp,
  invitedCouple as setup,
  recordsOf,
  requestOp,
  roleChoiceRequest,
  sharedActionCommandScenarios,
  sharedActionWorld,
  uncoupleWorld,
} from './support/shared-actions.ts';
import { pullAll, push, pushOutcome } from './support/sync.ts';

// Nachweis für #107: der Rahmen gemeinsamer Aktionen (Spezifikation 0, Abschnitt 9) über Push und Pull
// der echten Hono-App. Als Art dient die Rollenwahl aus Spezifikation 4 (#180), die ohne geschlüpfte Insel
// auskommt; die Atomarität zeigt ein Deko-Geschenk (#198). Der Rahmen selbst kennt keine Art.

describe('Gemeinsame Aktion beantragen und entscheiden', () => {
  it('Tracer Bullet: Anna beantragt eine Rollenwahl, Philipp nimmt an, und die Zustandsänderung kommt mit der Entscheidung', async () => {
    const { backend, anna, philipp, couplingId, cursors } = await setup();
    const request = roleChoiceRequest('bauen');
    const actionId = actionIdOf(request);

    const [requested] = await push(backend, anna.device, [request]);
    expect(requested).toMatchObject({
      type: 'applied',
      changes: [{ type: 'record', entityType: 'shared_action', entityId: actionId, data: { status: 'offen', requesterPersonId: anna.personId } }],
    });
    expect(recordsOf((await pullAll(backend, philipp.device, cursors.philipp)).changes, 'shared_action')).toEqual({
      [actionId]: {
        id: actionId,
        couplingId,
        requesterPersonId: anna.personId,
        type: 'rollenwahl',
        payload: { proposerRole: 'bauen' },
        status: 'offen',
        createdAt: worldStart.instant,
        decidedAt: null,
      },
    });

    const [decided] = await push(backend, philipp.device, [decideOp(actionId, 'annehmen', { timeZone: 'America/New_York' })]);
    expect(decided).toMatchObject({ type: 'applied', changes: [{ entityId: actionId, data: { status: 'angenommen', decidedAt: worldStart.instant } }] });

    const seenByAnna = (await pullAll(backend, anna.device, cursors.anna)).changes;
    expect(recordsOf(seenByAnna, 'shared_action')[actionId]).toMatchObject({ status: 'angenommen' });
    const roles = Object.values(recordsOf(seenByAnna, 'coupling_member')).map(({ personId, role }) => [personId, role]);
    expect(Object.fromEntries(roles)).toEqual({ [anna.personId]: 'bauen', [philipp.personId]: 'natur' });
    // Die Art erhält die Zone des annehmenden Geräts, nicht die der Person.
    expect(Object.values(recordsOf(seenByAnna, 'island'))).toEqual([expect.objectContaining({ state: 'aktiv', timeZone: 'America/New_York' })]);
  });

  it('geht genau einmal von offen in einen Endzustand; jede weitere Entscheidung ändert nichts', async () => {
    const { backend, anna, philipp } = await setup();
    const request = roleChoiceRequest();
    const actionId = actionIdOf(request);
    await push(backend, anna.device, [request]);
    const declined = decideOp(actionId, 'ablehnen');
    const [first] = await push(backend, philipp.device, [declined]);
    expect(first).toMatchObject({ type: 'applied', changes: [{ data: { status: 'abgelehnt' } }] });

    const [withdrawn] = await push(backend, anna.device, [decideOp(actionId, 'zurueckziehen')]);
    const [acceptedAfterwards] = await push(backend, philipp.device, [decideOp(actionId, 'annehmen')]);
    const [retry] = await push(backend, philipp.device, [declined]);

    expect(withdrawn).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
    expect(acceptedAfterwards).toMatchObject({ type: 'permanently_rejected', error: { code: 'operation_conflict' } });
    expect(retry).toEqual({ ...first, type: 'already_applied' });
    const { changes } = await pullAll(backend, anna.device);
    expect(recordsOf(changes, 'shared_action')[actionId]).toMatchObject({ status: 'abgelehnt' });
    expect(Object.values(recordsOf(changes, 'coupling_member')).map((member) => member.role)).toEqual([null, null]);
  });

  it('lässt den Antragsteller zurückziehen; danach nimmt der Partner nichts mehr an', async () => {
    const { backend, anna, philipp } = await setup();
    const request = roleChoiceRequest();
    await push(backend, anna.device, [request]);

    const [withdrawn] = await push(backend, anna.device, [decideOp(actionIdOf(request), 'zurueckziehen')]);
    const [accepted] = await push(backend, philipp.device, [decideOp(actionIdOf(request), 'annehmen')]);

    expect(withdrawn).toMatchObject({ type: 'applied', changes: [{ data: { status: 'zurueckgezogen' } }] });
    expect(accepted).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
  });
});

describe('Autorisierung', () => {
  for (const [command, scenario] of Object.entries(sharedActionCommandScenarios)) {
    describe(command, () => {
      for (const testCase of authorizationCases({ ...scenario, command })) it(testCase.name, testCase.run, 20_000);
    });
  }

  it('Antragsteller entscheidet selbst: verweigert, die Gegenprobe des Partners gelingt', async () => {
    const world = await sharedActionWorld();

    expect(await pushOutcome(world.backend, world.anna.device, decideOp(world.actionId, 'annehmen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(world.actionId, 'ablehnen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(world.actionId, 'ablehnen'))).toBe('erlaubt');
  });

  it('Partner zieht zurück: verweigert, die Gegenprobe des Antragstellers gelingt', async () => {
    const world = await sharedActionWorld();

    expect(await pushOutcome(world.backend, world.philipp.device, decideOp(world.actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(world.actionId, 'zurueckziehen'))).toBe('erlaubt');
  });

  it('nach der Entkopplung: weder beantragen noch entscheiden, auch nicht über eine vorher offene Aktion', async () => {
    const world = await sharedActionWorld();
    await uncoupleWorld(world);

    for (const decision of ['annehmen', 'ablehnen'] as const) {
      expect(await pushOutcome(world.backend, world.philipp.device, decideOp(world.actionId, decision))).toBe('verweigert');
    }
    expect(await pushOutcome(world.backend, world.anna.device, decideOp(world.actionId, 'zurueckziehen'))).toBe('verweigert');
    expect(await pushOutcome(world.backend, world.anna.device, roleChoiceRequest())).toBe('verweigert');
  });
});

describe('Atomarität', { timeout: 20_000 }, () => {
  it('scheitert die Zustandsänderung der Annahme, bleibt die Aktion offen und nichts davon bestehen', async () => {
    // Ein echtes Geschenk (#198), dessen Stück vor der Annahme am Fachbefehl vorbei auf ein Feld gerückt ist: Die Art
    // lehnt die Annahme dann ab, nachdem der Rahmen die Entscheidung schon geschrieben hat.
    const world = await giftWorld();
    const actionId = await giftRequested(world);
    await world.backend.database.db.update(islandObject).set({ fieldId: world.fieldId(fieldKeys.philippsEcke) }).where(eq(islandObject.id, world.decoId));

    const [accepted] = await push(world.backend, world.anna.device, [decideOp(actionId, 'annehmen')]);

    expect(accepted).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
    const { changes } = await pullAll(world.backend, world.philipp.device);
    expect(recordsOf(changes, 'shared_action')[actionId]).toMatchObject({ status: 'offen', decidedAt: null });
    expect(recordsOf(changes, 'island_object')[world.decoId]).toMatchObject({ ownerPersonId: world.philipp.personId });
    expect(Object.values(recordsOf(changes, 'island_event')).filter((event) => event.type === 'deko_geschenkt')).toEqual([]);
    // Offen heißt: Anna kann weiterhin ablehnen.
    expect((await push(world.backend, world.anna.device, [decideOp(actionId, 'ablehnen')]))[0]?.type).toBe('applied');
  });

  it('lehnt die Art einen Antrag ab, entsteht keine Aktion', async () => {
    const world = await giftWorld();
    const laterne = await buildAs(world, world.philipp.device, { fieldId: world.fieldId(fieldKeys.philippsEcke) });

    const [requested] = await push(world.backend, world.philipp.device, [giftOp(laterne, 'laterne')]);

    expect(requested).toMatchObject({ type: 'permanently_rejected', error: { code: 'conflict' } });
    const actions = Object.values(recordsOf((await pullAll(world.backend, world.philipp.device)).changes, 'shared_action'));
    expect(actions.map((action) => action.type)).toEqual(['rollenwahl']);
  });

  it('lehnt Entkoppeln, eine falsche Nutzlast der Art und einen fremden Schlüssel als ungültig ab', async () => {
    const { backend, anna } = await setup();
    const id = () => EntityId.parse(randomUUID());
    const raw = (payload: object) => ({ ...roleChoiceRequest(), payload: { actionId: id(), ...payload } }) as never;

    const results = await push(backend, anna.device, [
      raw({ type: 'entkoppeln', payload: {} }),
      raw({ type: 'rollentausch', payload: { proposerRole: 'bauen' } }),
      requestOp({ actionId: id(), type: 'rollenwahl', payload: { proposerRole: 'bauen' } }, { businessKey: sharedActionRequestKey(id()) }),
    ]);

    expect(results.map((result) => (result.type === 'permanently_rejected' ? result.error.code : result.type))).toEqual([
      'invalid_payload',
      'invalid_payload',
      'invalid_payload',
    ]);
    expect(recordsOf((await pullAll(backend, anna.device)).changes, 'shared_action')).toEqual({});
  });
});

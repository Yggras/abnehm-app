import { randomUUID } from 'node:crypto';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, TimeZone } from '@abnehm/contracts/base';
import {
  sharedActionDecisionKey,
  sharedActionRequestKey,
  type IslandRole,
  type RequestSharedAction,
  type SharedActionDecision,
} from '@abnehm/contracts/island';
import { currentSyncSchemaVersion, type CanonicalChange, type OutboxOperation } from '@abnehm/contracts/sync';

import { policies } from '../../src/authorization/authorization.ts';
import { createTestBackend, type TestBackend } from './app.ts';
import type { Device } from './auth-client.ts';
import { httpOutcome, personWithSession, resourceProbe, type AuthorizationScenario } from './authorization.ts';
import { coupleByInvitation, coupledWorld, otherCouple, worldStart, type CoupledWorld, type WorldPerson } from './coupled-world.ts';
import { pullAll, pushOutcome } from './sync.ts';

// Gemeinsame Aktionen in Tests (#107): Push-Operationen der beiden Fachbefehle und die Negativtest-Szenarien für
// `registeredCommandCases`. Rollenwahl (#180), Rollentausch (#196) und Deko schenken (#198) meldet `createBackend`
// selbst an; Tests des Rahmens nutzen die Rollenwahl, weil sie ohne geschlüpfte Insel auskommt.

type CommandOperation = Extract<OutboxOperation, { businessKey: string }>;

const createdAt = Instant.parse('2026-10-14T12:00:00.000Z');

export function requestOp(request: RequestSharedAction, overrides: { operationId?: string; businessKey?: string } = {}): CommandOperation {
  return {
    type: 'requestSharedAction',
    operationId: EntityId.parse(overrides.operationId ?? randomUUID()),
    businessKey: overrides.businessKey ?? sharedActionRequestKey(request.actionId),
    payload: request,
    knownServerVersion: null,
    schemaVersion: currentSyncSchemaVersion,
    createdAt,
  };
}

/** Antrag eines Rollentauschs mit neuer ID; beantragen lässt er sich nur auf einer geschlüpften Insel. */
export const roleSwapRequest = () => requestOp({ actionId: EntityId.parse(randomUUID()), type: 'rollentausch', payload: {} });

/** Antrag einer Rollenwahl mit neuer ID: Die beantragende Person wählt `proposerRole`, ihre Annahme ist das Schlüpfen. */
export const roleChoiceRequest = (proposerRole: IslandRole = 'bauen') =>
  requestOp({ actionId: EntityId.parse(randomUUID()), type: 'rollenwahl', payload: { proposerRole } });

/** Die ID der Aktion eines Antrags aus `requestOp`. */
export const actionIdOf = (operation: CommandOperation) => EntityId.parse(operation.payload.actionId);

export function decideOp(
  actionId: string,
  decision: SharedActionDecision,
  overrides: { operationId?: string; businessKey?: string; timeZone?: string } = {},
): CommandOperation {
  const id = EntityId.parse(actionId);
  return {
    type: 'decideSharedAction',
    operationId: EntityId.parse(overrides.operationId ?? randomUUID()),
    businessKey: overrides.businessKey ?? sharedActionDecisionKey(id),
    payload: { actionId: id, decision, timeZone: TimeZone.parse(overrides.timeZone ?? worldStart.timeZone) },
    knownServerVersion: null,
    schemaVersion: currentSyncSchemaVersion,
    createdAt,
  };
}

export type SharedActionWorld = CoupledWorld & { actor: Device; actionId: EntityId };

/** Gekoppelte Welt mit einer offenen Rollenwahl, die Anna beantragt hat. */
export async function sharedActionWorld(): Promise<SharedActionWorld> {
  const world = await coupledWorld();
  return { ...world, actor: world.anna.device, actionId: await requested(world, world.anna) };
}

async function requested(world: CoupledWorld, requester: WorldPerson) {
  const operation = roleChoiceRequest();
  if ((await pushOutcome(world.backend, requester.device, operation)) !== 'erlaubt') throw new Error('Antrag fehlgeschlagen');
  return actionIdOf(operation);
}

/** Entkoppeln über den Kern in eigener Transaktion, wie `requestUncoupling` (#130), aber ohne Intent und Sicherheitslog. */
export function uncoupleAs(
  backend: TestBackend,
  { couplingId, requesterPersonId, actionId = randomUUID(), at = new Date(worldStart.instant) }: { couplingId: string; requesterPersonId: string; actionId?: string; at?: Date },
) {
  return backend.database.db.transaction((tx) =>
    backend.uncoupling.uncouple(tx, {
      actionId: EntityId.parse(actionId),
      couplingId: EntityId.parse(couplingId),
      requesterPersonId: EntityId.parse(requesterPersonId),
      at,
    }),
  );
}

/** Anna entkoppelt; danach hat keine Person mehr Zugriff auf die Inhalte der Kopplung. */
export const uncoupleWorld = (world: CoupledWorld) => uncoupleAs(world.backend, { couplingId: world.couplingId, requesterPersonId: world.anna.personId });

/**
 * Anna und Philipp, gekoppelt über die echte Einladung, mit dem Cursor nach dem ersten Pull; der materialisiert
 * auch den Partner-Tageszielstatus beider Personen. Alle Arten meldet `createBackend` selbst an (#180, #196, #198).
 */
export async function invitedCouple() {
  const backend = await createTestBackend({ clock: createTestClock(worldStart) });
  const anna = await personWithSession(backend, 'anna@example.test', 'Anna');
  const philipp = await personWithSession(backend, 'philipp@example.test', 'Philipp');
  const { couplingId } = await coupleByInvitation(backend, anna.device, philipp.device);
  const cursors = { anna: (await pullAll(backend, anna.device)).cursor, philipp: (await pullAll(backend, philipp.device)).cursor };
  return { backend, anna, philipp, couplingId: EntityId.parse(couplingId), cursors };
}

const probe = (world: SharedActionWorld, entity: 'shared_action_request' | 'shared_action_decision') =>
  resourceProbe(world.backend, policies.resource(entity, 'lesen'))(world.actor, { id: world.actionId }).then(httpOutcome);

/** Negativtest-Szenarien beider Fachbefehle für `registeredCommandCases`. */
export const sharedActionCommandScenarios = {
  requestSharedAction: {
    policy: policies.resource('shared_action_request', 'befehl'),
    // Annas Rollenwahl ist zurückgezogen; höchstens eine offene Rollenwahl je Kopplung, die Gegenprobe ist ein neuer Antrag.
    arrange: async () => {
      const world = await sharedActionWorld();
      if ((await pushOutcome(world.backend, world.anna.device, decideOp(world.actionId, 'zurueckziehen'))) !== 'erlaubt') throw new Error('Zurückziehen fehlgeschlagen');
      return world;
    },
    attempt: (world: SharedActionWorld, device: Device) => pushOutcome(world.backend, device, roleChoiceRequest()),
    // Die ID einer Aktion des anderen Paars.
    manipulierte_id: async (world: SharedActionWorld) => {
      const other = await otherCouple(world);
      const actionId = await requested(other, other.anna);
      return pushOutcome(world.backend, world.actor, requestOp({ actionId, type: 'rollenwahl', payload: { proposerRole: 'bauen' } }));
    },
    entkopplung: async (world: SharedActionWorld) => void (await uncoupleWorld(world)),
    verbotene_operation: (world: SharedActionWorld) => probe(world, 'shared_action_request'),
  },
  decideSharedAction: {
    policy: policies.resource('shared_action_decision', 'befehl'),
    arrange: async () => {
      const world = await sharedActionWorld();
      return { ...world, actor: world.philipp.device };
    },
    attempt: (world: SharedActionWorld, device: Device) => pushOutcome(world.backend, device, decideOp(world.actionId, 'annehmen')),
    manipulierte_id: async (world: SharedActionWorld) => {
      const other = await otherCouple(world);
      return pushOutcome(world.backend, world.actor, decideOp(await requested(other, other.anna), 'annehmen'));
    },
    entkopplung: async (world: SharedActionWorld) => void (await uncoupleWorld(world)),
    verbotene_operation: (world: SharedActionWorld) => probe(world, 'shared_action_decision'),
  },
} satisfies Record<
  string,
  AuthorizationScenario<SharedActionWorld, 'ohne_sitzung' | 'fremde_person' | 'manipulierte_id' | 'entkopplung' | 'verbotene_operation'>
>;

/** Die Datensätze einer Entität aus einem Pull, je ID der Inhalt. */
export function recordsOf(changes: readonly CanonicalChange[], entityType: string): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    changes.flatMap((change) => (change.type === 'record' && change.entityType === entityType ? [[change.entityId, change.data]] : [])),
  );
}

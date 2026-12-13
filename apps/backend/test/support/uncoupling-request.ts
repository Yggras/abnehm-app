import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { requestUncouplingKey } from '@abnehm/contracts/partner';
import { currentSyncSchemaVersion, type OutboxOperation } from '@abnehm/contracts/sync';

import { policies } from '../../src/authorization/authorization.ts';
import { sharedAction } from '../../src/db/schema/index.ts';
import type { Device } from './auth-client.ts';
import { httpOutcome, type AuthorizationScenario } from './authorization.ts';
import { coupledWorld, otherCouple, worldStart, type CoupledWorld } from './coupled-world.ts';
import { pushOutcome, pushRaw } from './sync.ts';

// Entkoppeln in Server-Tests (#130): die Push-Operation `requestUncoupling` samt ihrem Negativtest-Szenario für
// `registeredCommandCases`.

type CommandOperation = Extract<OutboxOperation, { businessKey: string }>;

/** `requestUncoupling` mit neuer Aktions-ID; `payload` ergänzt oder überschreibt Felder, auch unzulässige. */
export function uncouplingOp(
  payload: Record<string, unknown> = {},
  overrides: { operationId?: string; businessKey?: string } = {},
): CommandOperation & { payload: { actionId: EntityId } } {
  const full = { actionId: EntityId.parse(randomUUID()), ...payload } as { actionId: EntityId };
  return {
    type: 'requestUncoupling',
    operationId: EntityId.parse(overrides.operationId ?? randomUUID()),
    businessKey: overrides.businessKey ?? requestUncouplingKey(full.actionId),
    payload: full,
    knownServerVersion: null,
    schemaVersion: currentSyncSchemaVersion,
    createdAt: Instant.parse(worldStart.instant),
  };
}

export type UncouplingWorld = CoupledWorld & { actor: Device };

/**
 * Negativtest-Szenario für `registeredCommandCases`: Anna entkoppelt. Die positive Gegenprobe ist eine angenommene
 * Entkopplung. Die Dimension `entkopplung` entfällt (`ownerOnly`), weil ein Mitglied einer archivierten Kopplung
 * `abgelehnt` erhält statt `forbidden` (#107).
 */
export const requestUncouplingScenario = {
  policy: policies.resource('uncoupling_request', 'befehl'),
  command: 'requestUncoupling',
  arrange: async (): Promise<UncouplingWorld> => {
    const world = await coupledWorld();
    return { ...world, actor: world.anna.device };
  },
  // Die Gegenprobe entkoppelt. Die Verweigerungen danach hängen nicht am Zustand der Kopplung.
  attempt: (world: UncouplingWorld, device: Device) => pushOutcome(world.backend, device, uncouplingOp()),
  // Die ID der Entkopplung des anderen Paars: Sie gehört einer fremden Person in einer fremden Kopplung.
  manipulierte_id: async (world: UncouplingWorld) => {
    const other = await otherCouple(world);
    const theirs = uncouplingOp();
    if ((await pushOutcome(world.backend, other.anna.device, theirs)) !== 'erlaubt') throw new Error('Entkopplung des anderen Paars fehlgeschlagen');
    return pushOutcome(world.backend, world.actor, uncouplingOp({ actionId: theirs.payload.actionId }));
  },
  // Nur der Fachbefehl: Ein generisches Upsert einer Entkopplung lehnt der Sync ab; es entsteht keine Aktion.
  verbotene_operation: async (world: UncouplingWorld) => {
    const actionId = EntityId.parse(randomUUID());
    const reply = await pushRaw(world.backend, world.actor, [{
      type: 'upsert_entity', operationId: EntityId.parse(randomUUID()), entityType: 'shared_action', entityId: actionId,
      payload: { couplingId: world.couplingId, requesterPersonId: world.anna.personId, type: 'entkoppeln', payload: {}, status: 'angenommen' },
      knownServerVersion: null, schemaVersion: currentSyncSchemaVersion, createdAt: Instant.parse(worldStart.instant),
    }]);
    if (reply.status !== 200) return httpOutcome(reply);
    const [result] = (reply.body as { results: { type: string; error?: { code: string } }[] }).results;
    const [action] = await world.backend.database.db.select().from(sharedAction).where(eq(sharedAction.id, actionId));
    if (action !== undefined) return 'unerwartet: Entkopplung angelegt' as const;
    return result?.error?.code === 'forbidden' ? 'verweigert' : (`unerwartet: ${JSON.stringify(result)}` as const);
  },
} satisfies AuthorizationScenario<UncouplingWorld, 'ohne_sitzung' | 'fremde_person' | 'manipulierte_id' | 'verbotene_operation'>;

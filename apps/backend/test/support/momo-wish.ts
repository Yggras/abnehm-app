import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { EntityId, Instant } from '@abnehm/contracts/base';
import { DressMomo, dressMomoKey, type MomoSlot } from '@abnehm/contracts/island';
import { MomoWishDetails } from '@abnehm/contracts/island-records';
import { currentSyncSchemaVersion, type OutboxOperation } from '@abnehm/contracts/sync';

import { policies } from '../../src/authorization/authorization.ts';
import { islandEvent, islandEventState, momoAccessory } from '../../src/db/schema/index.ts';
import type { Device } from './auth-client.ts';
import { httpOutcome, resourceProbe, type AuthorizationScenario } from './authorization.ts';
import { buildAs, builtWorld, fieldKeys, otherHatchedPair, type BuildWorld } from './building.ts';
import type { WorldPerson } from './coupled-world.ts';
import { claimOp } from './island-events.ts';
import { uncoupleAs } from './shared-actions.ts';
import { pullAll, push, pushOutcome } from './sync.ts';

// Momos Wunsch und Momo ankleiden in Server-Tests (#206): die Wünsche der Insel lesen, einen Wunsch erfüllen
// und abholen, die Push-Operation `dressMomo` und das Negativtest-Szenario für `registeredCommandCases`.

type CommandOperation = Extract<OutboxOperation, { businessKey: string }>;

export const dayMs = 24 * 60 * 60 * 1000;

/** Momos Wunsch, wie der Server ihn gespeichert hat, samt Stand der zuständigen Person. */
export type MomoWish = Readonly<{
  eventId: EntityId;
  stateId: EntityId;
  occasionKey: string;
  status: string;
  responsiblePersonId: string;
  details: MomoWishDetails;
}>;

/** Alle Wünsche Momos auf der Insel in Laufnummer-Reihenfolge. */
export async function momoWishesOf(world: Pick<BuildWorld, 'backend' | 'islandId'>): Promise<MomoWish[]> {
  const rows = await world.backend.database.db
    .select({ event: islandEvent, stateId: islandEventState.id })
    .from(islandEvent)
    .innerJoin(islandEventState, eq(islandEventState.islandEventId, islandEvent.id))
    .where(and(eq(islandEvent.islandId, world.islandId), eq(islandEvent.type, 'momos_wunsch')));
  return rows
    .map(({ event, stateId }) => ({
      eventId: EntityId.parse(event.id),
      stateId: EntityId.parse(stateId),
      occasionKey: event.occasionKey,
      status: event.status,
      responsiblePersonId: event.responsiblePersonId!,
      details: MomoWishDetails.parse(event.reward),
    }))
    .sort((a, b) => Number(a.occasionKey.split(':')[1]) - Number(b.occasionKey.split(':')[1]));
}

/** Der einzige Wunsch Momos der Insel; Tests nach dem ersten Pull. */
export async function onlyWish(world: Pick<BuildWorld, 'backend' | 'islandId'>): Promise<MomoWish> {
  const [wish, ...rest] = await momoWishesOf(world);
  if (wish === undefined || rest.length > 0) throw new Error(`Genau ein Wunsch Momos erwartet, nicht ${rest.length + (wish === undefined ? 0 : 1)}`);
  return wish;
}

/** Accessoire-Schlüssel im Schrank der Insel. */
export async function wardrobeOf(world: Pick<BuildWorld, 'backend' | 'islandId'>): Promise<string[]> {
  const rows = await world.backend.database.db.select({ key: momoAccessory.catalogKey }).from(momoAccessory).where(eq(momoAccessory.islandId, world.islandId));
  return rows.map((row) => row.key).sort();
}

export function dressOp(
  dress: Partial<DressMomo> & Pick<DressMomo, 'islandId' | 'slot' | 'accessoryKey'>,
  { operationId, businessKey, createdAt }: { operationId?: string; businessKey?: string; createdAt?: string } = {},
): CommandOperation & { payload: DressMomo } {
  const payload = DressMomo.parse({ commandId: EntityId.parse(randomUUID()), ...dress });
  return {
    type: 'dressMomo',
    operationId: EntityId.parse(operationId ?? randomUUID()),
    businessKey: businessKey ?? dressMomoKey(payload.commandId),
    payload,
    knownServerVersion: null,
    schemaVersion: currentSyncSchemaVersion,
    createdAt: Instant.parse(createdAt ?? '2026-10-14T12:00:00.000Z'),
  } as CommandOperation & { payload: DressMomo };
}

/** Kleidet Momo über einen Push, der gelingen muss. */
export async function dressAs(world: Pick<BuildWorld, 'backend' | 'islandId'>, device: Device, slot: MomoSlot, accessoryKey: string | null) {
  const [result] = await push(world.backend, device, [dressOp({ islandId: world.islandId, slot, accessoryKey })]);
  if (result?.type !== 'applied') throw new Error(`Ankleiden fehlgeschlagen: ${JSON.stringify(result)}`);
  return result;
}

/**
 * `builtWorld` nach dem ersten Pull: Philipp hat Momos ersten Wunsch, erfüllt ihn mit einer Laterne in seiner
 * Ecke und holt das Accessoire ab. Die Uhr steht danach eine Minute später.
 */
export async function wardrobeWorld() {
  const world = await builtWorld();
  await pullAll(world.backend, world.actor);
  world.clock.advanceBy(60_000);
  const wish = await onlyWish(world);
  await claimWish(world, world.philipp, wish);
  const [accessory] = await wardrobeOf(world);
  return { ...world, wish, accessory: accessory! };
}

export type WardrobeWorld = Awaited<ReturnType<typeof wardrobeWorld>>;

/** Erfüllt einen Wunsch mit einer Laterne in der eigenen Ecke und holt ihn ab; beides muss gelingen. */
export async function claimWish(world: Pick<BuildWorld, 'backend' | 'fieldId'>, person: WorldPerson, wish: MomoWish, fieldKey: string = fieldKeys.philippsEcke) {
  await buildAs(world, person.device, { fieldId: world.fieldId(fieldKey), blueprintKey: 'laterne' });
  const [claimed] = await push(world.backend, person.device, [claimOp(wish.stateId)]);
  if (claimed?.type !== 'applied') throw new Error(`Abholen fehlgeschlagen: ${JSON.stringify(claimed)}`);
  return claimed;
}

/** Negativtest-Szenario für `dressMomo`: das eigene Accessoire anlegen als Gegenprobe; eine fremde Insel. */
export const dressMomoScenario = {
  policy: policies.resource('island', 'befehl'),
  arrange: wardrobeWorld,
  attempt: (world: WardrobeWorld, device: Device) => pushOutcome(world.backend, device, dressOp({ islandId: world.islandId, slot: 'kopf', accessoryKey: null })),
  manipulierte_id: async (world: WardrobeWorld) => {
    const other = await otherHatchedPair(world);
    return pushOutcome(world.backend, world.actor, dressOp({ islandId: other.islandId, slot: 'kopf', accessoryKey: null }));
  },
  entkopplung: async (world: WardrobeWorld) => void (await uncoupleAs(world.backend, { couplingId: world.couplingId, requesterPersonId: world.anna.personId })),
  verbotene_operation: (world: WardrobeWorld) => resourceProbe(world.backend, policies.resource('island', 'upsert'))(world.actor, { id: world.islandId }).then(httpOutcome),
} satisfies AuthorizationScenario<WardrobeWorld, 'ohne_sitzung' | 'fremde_person' | 'manipulierte_id' | 'entkopplung' | 'verbotene_operation'>;

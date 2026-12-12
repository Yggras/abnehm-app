import { randomUUID } from 'node:crypto';

import { EntityId } from '@abnehm/contracts/base';
import type { IslandObjectOrigin } from '@abnehm/contracts/island-records';

import { changeWriter } from '../../src/coupling/change-writer.ts';
import { islandObject } from '../../src/db/schema/index.ts';
import { builtWorld, type BuildWorld } from './building.ts';
import type { WorldPerson } from './coupled-world.ts';
import { actionIdOf, requestOp } from './shared-actions.ts';
import { pushOutcome } from './sync.ts';

// Deko schenken in Server-Tests (#198): Deko im Lager einer Person, wie sie ein Besucherwunsch oder eine Challenge
// hineinlegt, und die Push-Operation des Antrags `deko_schenken`.

/** Legt ein Stück ins Lager der Person, mit Serverversion, damit es im Pull ankommt; liefert seine ID. */
export async function storeDeko(
  world: Pick<BuildWorld, 'backend' | 'clock' | 'couplingId' | 'islandId'>,
  person: Pick<WorldPerson, 'personId'>,
  { catalogKey = 'muschel', origin = 'besucher' }: Readonly<{ catalogKey?: string; origin?: IslandObjectOrigin }> = {},
): Promise<EntityId> {
  const id = EntityId.parse(randomUUID());
  const at = new Date(world.clock.read().instant);
  await world.backend.database.db.transaction((tx) =>
    changeWriter(tx, at)({ entityType: 'island_object', couplingId: world.couplingId }, async (stamp) => {
      await tx.insert(islandObject).values({
        id,
        islandId: world.islandId,
        couplingId: world.couplingId,
        ownerPersonId: person.personId,
        catalogKey,
        origin,
        level: 1,
        fieldId: null,
        ...stamp,
      });
      return id;
    }),
  );
  return id;
}

/** Antrag `deko_schenken` für ein Stück mit neuer Aktions-ID. */
export const giftOp = (islandObjectId: EntityId, decoKey = 'muschel') =>
  requestOp({ actionId: EntityId.parse(randomUUID()), type: 'deko_schenken', payload: { islandObjectId, decoKey } });

/** `builtWorld` mit einer Muschel in Philipps Lager; Philipp hat Bauen, Anna Natur. */
export async function giftWorld() {
  const world = await builtWorld();
  return { ...world, decoId: await storeDeko(world, world.philipp) };
}

export type GiftWorld = Awaited<ReturnType<typeof giftWorld>>;

/** Philipp verschenkt seine Muschel; der Antrag muss gelingen. Liefert die ID der Aktion. */
export async function giftRequested(world: GiftWorld): Promise<EntityId> {
  const operation = giftOp(world.decoId);
  if ((await pushOutcome(world.backend, world.philipp.device, operation)) !== 'erlaubt') throw new Error('Antrag fehlgeschlagen');
  return actionIdOf(operation);
}

import { and, eq } from 'drizzle-orm';

import { EntityId } from '@abnehm/contracts/base';
import { DressMomo, dressMomoKey } from '@abnehm/contracts/island';
import { momoOutfitId } from '@abnehm/contracts/island-records';
import { indexCatalog } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';

import { policies } from '../authorization/authorization.ts';
import { changeWriter, updated } from '../coupling/change-writer.ts';
import type { DbExecutor } from '../database.ts';
import { island, momoAccessory, momoOutfit } from '../db/schema/index.ts';
import { CommandRejection, type ServerCommand } from '../sync/commands.ts';
import { canonicalAfterWrite } from '../sync/sync.ts';
import { momoOutfitEntity } from './island-entities.ts';

// Momo ankleiden auf dem Server (Spezifikation 4, Abschnitte 2.3 und 6; Spezifikation 0, Abschnitt 8; #206).
// Die Autorisierung (`island`) lässt nur aktive Mitglieder der Kopplung zu, der die Insel gehört; eine
// archivierte Kopplung ist damit verboten. Hier prüft der Server, dass die Insel geschlüpft ist und das
// Accessoire der Insel gehört und zur Stelle passt. Es gilt Last-Write-Wins in Server-Eingangsreihenfolge:
// Jede gültige Änderung überschreibt die Ausstattung der Stelle, ohne nach einer bekannten Version zu fragen.
// Die Zeile je Insel und Stelle legt der erste Befehl unter `momoOutfitId` an, auf Gerät und Server gleich.

const catalog = indexCatalog(gameCatalog);

/**
 * Lehnt ab und nennt die kanonische Ausstattung der Stelle; hat noch niemand die Stelle angezogen, nennt die
 * Ablehnung keine, und das Gerät verwirft seine vorgemerkte Zeile (`reconcileRejected`).
 */
async function refuse(tx: DbExecutor, outfitId: EntityId, code: 'conflict' | 'unknown_catalog_key' = 'conflict'): Promise<never> {
  const [existing] = await tx.select({ id: momoOutfit.id }).from(momoOutfit).where(eq(momoOutfit.id, outfitId));
  throw new CommandRejection(code, existing === undefined ? null : await canonicalAfterWrite(tx, momoOutfitEntity, outfitId));
}

export const dressMomoCommand: ServerCommand<DressMomo> = {
  type: 'dressMomo',
  identity: 'none',
  policy: policies.resource('island', 'befehl'),
  payload: DressMomo,
  target: (operation) => ({ id: DressMomo.parse(operation.payload).islandId }),
  canonicalRequest: (operation) => DressMomo.parse(operation.payload),
  // Ein Duplikat ist nur der Retry derselben Änderung.
  duplicate: () => [],
  async execute(tx, { resource, payload, businessKey, at }) {
    if (businessKey !== dressMomoKey(payload.commandId)) throw new CommandRejection('invalid_payload');
    const couplingId = EntityId.parse(resource.couplingId);
    const outfitId = momoOutfitId(payload.islandId, payload.slot);
    const [current] = await tx.select({ state: island.state }).from(island).where(eq(island.id, payload.islandId));
    if (current?.state !== 'aktiv') return refuse(tx, outfitId);
    if (payload.accessoryKey !== null) {
      const accessory = catalog.find('accessoire', payload.accessoryKey);
      if (accessory.type !== 'found') return refuse(tx, outfitId, 'unknown_catalog_key');
      if (accessory.entry.slot !== payload.slot) return refuse(tx, outfitId);
      const [owned] = await tx
        .select({ id: momoAccessory.id })
        .from(momoAccessory)
        .where(and(eq(momoAccessory.islandId, payload.islandId), eq(momoAccessory.catalogKey, payload.accessoryKey)));
      if (owned === undefined) return refuse(tx, outfitId);
    }

    await changeWriter(tx, at)({ entityType: 'momo_outfit', couplingId }, async (stamp) => {
      await tx
        .insert(momoOutfit)
        .values({ id: outfitId, islandId: payload.islandId, couplingId, slot: payload.slot, accessoryKey: payload.accessoryKey, ...stamp })
        .onConflictDoUpdate({ target: momoOutfit.id, set: { accessoryKey: payload.accessoryKey, ...updated(stamp) } });
      return outfitId;
    });
    return { changes: [await canonicalAfterWrite(tx, momoOutfitEntity, outfitId)], idMappings: [] };
  },
};

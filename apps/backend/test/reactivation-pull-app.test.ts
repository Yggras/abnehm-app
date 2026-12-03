import { asc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { island, islandEvent, islandField } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { coupleByInvitation } from './support/coupled-world.ts';
import { gamePhone, hatchedPhones, islandOf, type GamePhone } from './support/game-phones.ts';
import { uncoupleAs } from './support/shared-actions.ts';

// Nachweis für #352 auf echten Geräten: Engine und Adapter der App auf echtem SQLite (better-sqlite3) gegen
// die echte Hono-App mit Postgres. Entkoppeln und Reaktivieren ändern die Inselzeile, nachdem Felder und
// Momos erster Wunsch (#206) entstanden sind. Ein Erst-Pull danach bekommt die Insel trotzdem vor den
// Zeilen, die auf sie verweisen. Kleine Seiten verteilen Felder und Insel auf verschiedene Seiten.

const pageSize = 50;

const islandRows = (phone: GamePhone) =>
  phone.database.read((tx) => ({
    island: sqliteOf(tx).select({ id: island.id, state: island.state, serverVersion: island.serverVersion }).from(island).all(),
    fields: sqliteOf(tx).select({ id: islandField.id }).from(islandField).orderBy(asc(islandField.id)).all(),
    events: sqliteOf(tx)
      .select({ id: islandEvent.id, type: islandEvent.type, serverVersion: islandEvent.serverVersion })
      .from(islandEvent)
      .orderBy(asc(islandEvent.id))
      .all(),
  }));

describe('Erst-Pull nach der Reaktivierung App ↔ Backend', { timeout: 90_000 }, () => {
  it('ein neues Gerät übernimmt Insel, Felder und Momos Wunsch, obwohl die Inselzeile danach geändert wurde', async () => {
    const world = await hatchedPhones({ syncPullPageSize: pageSize });
    const { backend, philipp, anna, annasPhone } = world;
    const { couplingId } = islandOf(annasPhone).progress;
    await uncoupleAs(backend, { couplingId, requesterPersonId: anna.personId });
    expect(await coupleByInvitation(backend, philipp.device, anna.device)).toEqual({ couplingId, reactivated: true });

    const annasNewPhone = await gamePhone(backend, anna.accountId, anna.device);
    await annasNewPhone.sync();
    await annasPhone.sync();

    const pulled = islandRows(annasNewPhone);
    expect(pulled.island).toEqual([expect.objectContaining({ state: 'aktiv' })]);
    expect(pulled.fields.length).toBeGreaterThan(pageSize);
    const wish = pulled.events.find((event) => event.type === 'momos_wunsch');
    expect(wish).toBeDefined();
    // Die Voraussetzung des Fehlers: Die Inselzeile ist jünger als das Ereignis, das auf sie verweist.
    expect(BigInt(pulled.island[0]!.serverVersion!)).toBeGreaterThan(BigInt(wish!.serverVersion!));
    // Dasselbe wie auf dem Gerät, das die Insel seit dem Schlüpfen kennt.
    expect(pulled).toEqual(islandRows(annasPhone));
  });
});

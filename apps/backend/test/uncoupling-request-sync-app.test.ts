import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { seedIds, seedManifests } from '@abnehm/contracts/seeds';

import { readCouplingState } from '../../mobile/src/partner/coupling-state.ts';
import { sharedAction as localAction } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { coupling, notificationIntent } from '../src/db/schema/index.ts';
import { seeded, type SeedPhone } from './support/seed-world.ts';

// Nachweis für #130 mit der echten App-Engine auf SQLite gegen die echte Hono-App mit Postgres (Szenario `gekoppelt`):
// Anna beendet die Kopplung. Ohne Sync ist die Entkopplung nur vorgemerkt und lässt sich zurückziehen; der Server
// kennt sie nicht, Philipp sieht Annas Daten weiter. Mit dem nächsten Sync nimmt der Server sofort an. Danach haben
// beide Geräte keine Partnerdaten mehr und sind solo.

const state = (phone: SeedPhone) =>
  phone.database.read((tx) => ({
    coupling: readCouplingState(tx).type,
    actions: sqliteOf(tx).select({ kind: localAction.kind, status: localAction.status }).from(localAction).where(eq(localAction.kind, 'entkoppeln')).all(),
  }));

describe('Entkoppeln App ↔ Backend (#130)', { timeout: 60_000 }, () => {
  it('ohne Sync vorgemerkt und zurückziehbar; mit Sync sofort angenommen, danach sind beide Geräte solo', async () => {
    const world = await seeded(seedManifests.gekoppelt);
    const anna = world.phones['anna-android']!;
    const philipp = world.phones['philipp-iphone']!;
    const db = world.backend.database.db;
    const couplingStatus = async () => (await db.select({ status: coupling.status }).from(coupling).where(eq(coupling.id, seedIds.coupling.philippAnna)))[0]?.status;
    expect(philipp.partner().summaries.length).toBeGreaterThan(0);

    // Vorgemerkt: lokal `offen`, der Server kennt nichts, Philipp sieht Annas Daten noch.
    expect(anna.uncouple()).toBe('vorgemerkt');
    expect(state(anna)).toEqual({ coupling: 'coupled', actions: [{ kind: 'entkoppeln', status: 'offen' }] });
    expect(anna.pendingUncoupling()).toMatchObject({ withdrawable: true });
    await philipp.sync();
    expect(await couplingStatus()).toBe('aktiv');
    expect(philipp.partner().summaries.length).toBeGreaterThan(0);

    // Zurückziehen entfernt Aktion und Operation; der nächste Sync sendet nichts.
    expect(anna.withdrawUncoupling()).toBe('zurueckgezogen');
    expect(state(anna)).toEqual({ coupling: 'coupled', actions: [] });
    await anna.sync();
    expect(anna.pushedOperations().some((operation) => operation.type === 'requestUncoupling')).toBe(false);
    expect(await couplingStatus()).toBe('aktiv');

    // Erneut beendet und gesendet: Der Server nimmt sofort an, ohne dass Philipp etwas tut.
    expect(anna.uncouple()).toBe('vorgemerkt');
    await anna.sync();
    expect(await couplingStatus()).toBe('archiviert');
    expect(state(anna)).toEqual({ coupling: 'solo', actions: [{ kind: 'entkoppeln', status: 'angenommen' }] });
    expect(anna.partner()).toEqual({ partner: null, dailyGoalStatus: null, summaries: [] });
    expect(await db.select({ recipient: notificationIntent.recipientPersonId }).from(notificationIntent).where(eq(notificationIntent.type, 'entkopplung'))).toEqual([
      { recipient: seedIds.person.philipp },
    ]);

    // Philipps nächster Pull: Partnercache leer, solo; die Entkopplung selbst erhält er nie.
    await philipp.sync();
    expect(state(philipp)).toEqual({ coupling: 'solo', actions: [] });
    expect(philipp.partner()).toEqual({ partner: null, dailyGoalStatus: null, summaries: [] });
  });
});

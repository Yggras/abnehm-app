import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';
import { challengeDecoId, challengeRequirementId } from '@abnehm/contracts/island-records';

import { challenge, challengeRequirement, energyBooking, islandEvent, islandObject, notificationIntent } from '../src/db/schema/index.ts';
import type { TestBackend } from './support/app.ts';
import type { Device } from './support/auth-client.ts';
import { activeWorld, challengeIdOf, decideOp, endOp, fulfil, onlyThursday, proposeOp, type ChallengeWorld } from './support/challenges.ts';
import { recordsOf, uncoupleAs } from './support/shared-actions.ts';
import { pullAll, push } from './support/sync.ts';

// Nachweis für #211: Erfolg, Ablauf und Ende einer gemeinsamen Challenge (Spezifikation 4, Abschnitt 10) über
// Push und Pull der echten Hono-App mit isoliertem Postgres, Testuhr und dem `PlanReader`-Fake. Gezählt werden
// die Tageszielerfüllungen aus #105; die Challenge läuft ab der Annahme am Mittwoch, 14.10.2026, 12:00 UTC,
// bis Mittwoch, 21.10.2026, 12:00 UTC. Jeden Tag mit Wasserziel verlangt „Gut getrunken“ 6 von beiden.

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const endsAt = '2026-10-21T12:00:00.000Z';
const firstSixDays = ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19'];

async function challengeRow(backend: TestBackend, challengeId: string) {
  const [row] = await backend.database.db.select().from(challenge).where(eq(challenge.id, challengeId));
  return row!;
}

async function intentTypes(backend: TestBackend) {
  const rows = await backend.database.db.select().from(notificationIntent).orderBy(notificationIntent.createdAt, notificationIntent.intentId);
  return rows.map((row) => ({ type: row.type, recipientPersonId: row.recipientPersonId, payload: row.payload }));
}

async function challengeEvents(backend: TestBackend) {
  const rows = await backend.database.db.select().from(islandEvent).orderBy(islandEvent.occurredAt);
  return rows.filter((row) => row.type.startsWith('challenge_')).map(({ type, occasionKey, occurredAt }) => ({ type, occasionKey, occurredAt: occurredAt.toISOString() }));
}

async function decoOf(backend: TestBackend, personId: string) {
  const rows = await backend.database.db
    .select()
    .from(islandObject)
    .where(and(eq(islandObject.ownerPersonId, personId), eq(islandObject.origin, 'challenge')));
  return rows.map(({ catalogKey, fieldId, level }) => ({ catalogKey, fieldId, level }));
}

/** Was eine Person per Pull über die Challenge und ihre eigenen Teilzeilen erfährt. */
async function pulled(backend: TestBackend, device: Device) {
  const { changes } = await pullAll(backend, device);
  return {
    challenges: recordsOf(changes, 'challenge'),
    requirements: recordsOf(changes, 'challenge_requirement'),
    tombstones: changes.filter((change) => change.type === 'tombstone' && change.entityType === 'challenge_requirement').map((change) => change.entityId),
  };
}

async function rejectionOf(backend: TestBackend, device: Device, operation: Parameters<typeof push>[2][number]) {
  const [result] = await push(backend, device, [operation]);
  return result?.type === 'permanently_rejected' ? result.error.code : result?.type;
}

/** Philipp hat seine sechs Wasserziele erfüllt, Anna fünf; die Uhr steht auf Dienstag, 20.10., 12:00 UTC. */
async function almostDone(): Promise<ChallengeWorld> {
  const world = await activeWorld();
  world.clock.advanceBy(6 * day);
  await fulfil(world, world.philipp, firstSixDays);
  await fulfil(world, world.anna, firstSixDays.slice(0, 5));
  return world;
}

describe('Erfolg', { timeout: 60_000 }, () => {
  it('Tracer Bullet: Mit Annas letztem Wasserziel ist „Gut getrunken“ geschafft; beide finden die Challenge-Deko im Lager', async () => {
    const { backend, philipp, anna, challengeId } = await almostDone();
    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'aktiv', commonStage: 'fast_geschafft' });

    const [result] = await fulfil({ backend }, anna, ['2026-10-19']);
    // Die Antwort bringt Anna die Challenge, ihre beendete Teilzeile und ihre Deko gleich mit.
    expect(result).toMatchObject({ type: 'applied' });
    const changes = (result?.type === 'applied' ? result.changes : undefined) ?? [];
    expect(recordsOf(changes, 'challenge')[challengeId]).toMatchObject({
      status: 'geschafft',
      endedAt: '2026-10-20T12:00:00.000Z',
      commonStage: 'geschafft',
      challengeDecoKey: 'trinkbrunnen',
    });
    expect(changes).toContainEqual(expect.objectContaining({ type: 'tombstone', entityId: challengeRequirementId(challengeId, EntityId.parse(anna.personId)) }));
    expect(recordsOf(changes, 'island_object')[challengeDecoId(challengeId, EntityId.parse(anna.personId))]).toMatchObject({
      ownerPersonId: anna.personId,
      catalogKey: 'trinkbrunnen',
      origin: 'challenge',
      fieldId: null,
    });

    // Jede Person bekommt die Deko einmal ins eigene Lager.
    for (const person of [philipp, anna]) expect(await decoOf(backend, person.personId)).toEqual([{ catalogKey: 'trinkbrunnen', fieldId: null, level: 1 }]);
    // Dazu das gemeinsame Ereignis und der Push an beide; Ablauf und Abbruch kennen keinen.
    expect(await challengeEvents(backend)).toEqual([
      { type: 'challenge_gestartet', occasionKey: `challenge:${challengeId}:gestartet`, occurredAt: '2026-10-14T12:00:00.000Z' },
      { type: 'challenge_geschafft', occasionKey: `challenge:${challengeId}:geschafft`, occurredAt: '2026-10-20T12:00:00.000Z' },
    ]);
    const success = (await intentTypes(backend)).filter((intent) => intent.type === 'challenge_erfolg');
    expect(success.map((intent) => intent.recipientPersonId).sort()).toEqual([philipp.personId, anna.personId].sort());
    expect(success.map((intent) => intent.payload)).toEqual([
      { challengeId, templateKey: 'gut_getrunken' },
      { challengeId, templateKey: 'gut_getrunken' },
    ]);
  });

  it('bringt keine Energie, kein Level und keinen sonstigen Spielvorteil: nur die Gutschriften der Tagesziele', async () => {
    const { backend, anna } = await almostDone();
    await fulfil({ backend }, anna, ['2026-10-19']);

    const bookings = await backend.database.db.select().from(energyBooking);
    expect(bookings.map((booking) => booking.type)).toEqual(Array.from({ length: 12 }, () => 'daily_goal_credit'));
  });

  it('wertet bei jedem Push neu aus: Die gemeinsame Stufe wächst, ohne den Stand des Partners zu verraten', async () => {
    const { backend, clock, philipp, anna, challengeId } = await activeWorld();
    clock.advanceBy(6 * day);
    await fulfil({ backend }, philipp, firstSixDays.slice(0, 3));
    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'aktiv', commonStage: 'gestartet' });

    await fulfil({ backend }, philipp, firstSixDays.slice(3));
    const annas = await pulled(backend, anna.device);
    expect(annas.challenges[challengeId]).toMatchObject({ status: 'aktiv', commonStage: 'gut_unterwegs' });
    // Anna liest nur ihre eigene Teilzeile, nie Philipps Anteil.
    expect(Object.values(annas.requirements)).toEqual([expect.objectContaining({ personId: anna.personId, requiredCount: 6 })]);
  });

  it('zählt nur Erfüllungen des Bausteins im Zeitraum [Start, Ende), andere Bausteine und frühere Tage nicht', async () => {
    const { backend, clock, philipp, challengeId } = await activeWorld();
    clock.advanceBy(6 * day);
    // Vor dem Start erfüllt, und eine Sporteinheit: beides zählt für „Gut getrunken“ nicht.
    await fulfil({ backend }, philipp, ['2026-10-13'], { completedAt: () => '2026-10-14T11:59:59.999Z' });
    await fulfil({ backend }, philipp, ['2026-10-14'], { baustein: 'sporteinheit' });
    await fulfil({ backend }, philipp, firstSixDays.slice(1));

    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'aktiv', commonStage: 'gestartet' });
  });

  it('gilt auch bei gleichzeitigen letzten Erfüllungen beider genau einmal', async () => {
    const world = await activeWorld({ plan: onlyThursday });
    world.clock.advanceBy(2 * day);
    await Promise.all([fulfil(world, world.philipp, ['2026-10-15']), fulfil(world, world.anna, ['2026-10-15'])]);

    expect(await challengeRow(world.backend, world.challengeId)).toMatchObject({ status: 'geschafft', commonStage: 'geschafft' });
    for (const person of [world.philipp, world.anna]) expect(await decoOf(world.backend, person.personId)).toHaveLength(1);
    expect((await intentTypes(world.backend)).filter((intent) => intent.type === 'challenge_erfolg')).toHaveLength(2);
  });

  it('gibt jeder Person die Deko der Vorlage auch bei Wiederholung erneut ins Lager', async () => {
    const world = await activeWorld({ plan: onlyThursday });
    const { backend, clock, philipp, anna } = world;
    clock.advanceBy(32 * hour);
    await fulfil(world, philipp, ['2026-10-15']);
    await fulfil(world, anna, ['2026-10-15']);
    expect(await challengeRow(backend, world.challengeId)).toMatchObject({ status: 'geschafft' });

    // Donnerstagabend, 20:00 UTC: neue Challenge mit derselben Vorlage, gezählt ab ihrer Annahme.
    const again = proposeOp('gut_getrunken');
    await push(backend, anna.device, [again]);
    await push(backend, philipp.device, [decideOp(challengeIdOf(again), 'annehmen')]);
    clock.advanceBy(7 * day - hour);
    await fulfil(world, philipp, ['2026-10-22']);
    await fulfil(world, anna, ['2026-10-22']);

    expect(await challengeRow(backend, challengeIdOf(again))).toMatchObject({ status: 'geschafft', challengeDecoKey: 'trinkbrunnen' });
    for (const person of [philipp, anna]) expect(await decoOf(backend, person.personId)).toHaveLength(2);
  });
});

describe('Ende ohne Erfolg', { timeout: 60_000 }, () => {
  it('Ablauf mit Testuhr: Der Pull schreibt `abgelaufen` idempotent fest, mit der erreichten Stufe und ohne Push', async () => {
    const { backend, clock, philipp, anna, challengeId } = await activeWorld();
    clock.advanceBy(6 * day);
    await fulfil({ backend }, philipp, firstSixDays);
    await fulfil({ backend }, anna, firstSixDays.slice(0, 2));
    const intentsBefore = await intentTypes(backend);

    clock.advanceBy(day - 1);
    expect((await pulled(backend, anna.device)).challenges[challengeId]).toMatchObject({ status: 'aktiv' });

    clock.advanceBy(1);
    const { cursor } = await pullAll(backend, anna.device);
    const expired = await challengeRow(backend, challengeId);
    expect(expired).toMatchObject({ status: 'abgelaufen', endedAt: new Date(endsAt), commonStage: 'gut_unterwegs', challengeDecoKey: null });
    expect((await pulled(backend, philipp.device)).challenges[challengeId]).toMatchObject({ status: 'abgelaufen', endedAt: endsAt, commonStage: 'gut_unterwegs' });

    // Ein weiterer Pull ändert nichts mehr; Deko und Push gibt es nicht.
    clock.advanceBy(hour);
    expect(recordsOf((await pullAll(backend, anna.device, cursor)).changes, 'challenge')).toEqual({});
    expect(await challengeRow(backend, challengeId)).toEqual(expired);
    expect(await intentTypes(backend)).toEqual(intentsBefore);
    expect(await decoOf(backend, anna.personId)).toEqual([]);
    expect((await challengeEvents(backend)).map((event) => event.type)).toEqual(['challenge_gestartet', 'challenge_abgelaufen']);
  });

  it('verspäteter Sync nach dem Ende: Eine Erfüllung aus dem Zeitraum, die der Server erst danach kennt, zählt nicht', async () => {
    const { backend, clock, anna, challengeId } = await almostDone();

    // Annas sechstes Wasserziel war am Montag erfüllt, kommt aber erst nach dem Ende beim Server an.
    clock.advanceBy(day + hour);
    await fulfil({ backend }, anna, ['2026-10-19']);

    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'abgelaufen', endedAt: new Date(endsAt), commonStage: 'fast_geschafft' });
    expect(await decoOf(backend, anna.personId)).toEqual([]);
    expect((await intentTypes(backend)).map((intent) => intent.type)).not.toContain('challenge_erfolg');
  });

  it('`endChallenge` durch eine Person: `beendet` mit der erreichten Stufe, neutral und ohne Push', async () => {
    const { backend, clock, philipp, anna, challengeId } = await activeWorld();
    clock.advanceBy(6 * day);
    await fulfil({ backend }, philipp, firstSixDays);
    const intentsBefore = await intentTypes(backend);

    const [result] = await push(backend, anna.device, [endOp(challengeId)]);
    expect(result).toMatchObject({ type: 'applied' });
    expect(await challengeRow(backend, challengeId)).toMatchObject({
      status: 'beendet',
      endedAt: new Date('2026-10-20T12:00:00.000Z'),
      commonStage: 'gut_unterwegs',
      challengeDecoKey: null,
    });
    expect(await intentTypes(backend)).toEqual(intentsBefore);
    expect((await challengeEvents(backend)).map((event) => event.type)).toEqual(['challenge_gestartet', 'challenge_beendet']);

    // Beendet ist beendet: kein zweites Ende, auch nicht durch den Partner; danach kann jede Person neu vorschlagen.
    expect(await rejectionOf(backend, philipp.device, endOp(challengeId))).toBe('conflict');
    expect(await rejectionOf(backend, philipp.device, proposeOp('aktive_woche'))).toBe('applied');
  });

  it('ein offener Vorschlag lässt sich nicht beenden', async () => {
    const world = await activeWorld();
    await push(world.backend, world.anna.device, [endOp(world.challengeId)]);
    const vorschlag = proposeOp('aktive_woche');
    await push(world.backend, world.philipp.device, [vorschlag]);

    expect(await rejectionOf(world.backend, world.anna.device, endOp(challengeIdOf(vorschlag)))).toBe('conflict');
  });

  it('nach Ablauf lässt sich die Challenge nicht mehr beenden, auch vor dem nächsten Pull', async () => {
    const { backend, clock, anna, challengeId } = await activeWorld();
    clock.advanceBy(7 * day);

    expect(await rejectionOf(backend, anna.device, endOp(challengeId))).toBe('conflict');
    // Den Ablauf schreibt der nächste Pull fest, nicht der abgelehnte Befehl.
    await pullAll(backend, anna.device);
    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'abgelaufen', endedAt: new Date(endsAt) });
  });

  it('Entkoppeln beendet eine laufende Challenge neutral als `beendet`, ohne Push', async () => {
    const { backend, couplingId, anna, challengeId } = await activeWorld();
    const intentsBefore = await intentTypes(backend);
    await uncoupleAs(backend, { couplingId, requesterPersonId: anna.personId });

    expect(await challengeRow(backend, challengeId)).toMatchObject({ status: 'beendet', commonStage: 'gestartet' });
    expect((await intentTypes(backend)).filter((intent) => intent.type.startsWith('challenge'))).toEqual(intentsBefore.filter((intent) => intent.type.startsWith('challenge')));
  });
});

describe('Teilzeilen nach dem Ende', { timeout: 60_000 }, () => {
  for (const [name, end] of [
    ['geschafft', async (world: ChallengeWorld) => void (await fulfil(world, world.anna, ['2026-10-19']))],
    ['abgelaufen', async (world: ChallengeWorld) => void world.clock.advanceBy(day)],
    ['beendet', async (world: ChallengeWorld) => void (await push(world.backend, world.philipp.device, [endOp(world.challengeId)]))],
  ] as const) {
    it(`${name}: Beide Teilzeilen werden Löschmarkierungen ohne Nutzlast; es bleiben Vorlage, Zeitraum, Ergebnis und Stufe`, async () => {
      const world = await almostDone();
      await end(world);
      const { backend, philipp, anna, challengeId } = world;

      for (const person of [philipp, anna]) {
        const own = await pulled(backend, person.device);
        expect(own.requirements).toEqual({});
        expect(own.tombstones).toEqual([challengeRequirementId(challengeId, EntityId.parse(person.personId))]);
        expect(own.challenges[challengeId]).toMatchObject({ templateKey: 'gut_getrunken', startedAt: '2026-10-14T12:00:00.000Z', endsAt, status: name });
      }
      const rows = await backend.database.db.select().from(challengeRequirement).where(eq(challengeRequirement.challengeId, challengeId));
      expect(rows.map(({ requiredCount, deletedAt }) => ({ requiredCount, deleted: deletedAt !== null }))).toEqual([
        { requiredCount: null, deleted: true },
        { requiredCount: null, deleted: true },
      ]);
    });
  }
});

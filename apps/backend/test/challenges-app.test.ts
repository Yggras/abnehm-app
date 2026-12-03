import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { challengeRequirement, islandObject } from '../../mobile/src/local-db/schema/index.ts';
import { sqliteOf } from '../../mobile/src/local-db/sqlite.ts';
import { challenge } from '../src/db/schema/index.ts';
import { everyDay, onlyThursday, testWeeklyPlans, threeSportDays } from './support/challenges.ts';
import { insertDailyGoals } from './support/daily-goals.ts';
import { coupleByInvitation, worldStart } from './support/coupled-world.ts';
import { gamePhones, type GamePhone } from './support/game-phones.ts';

// Nachweis für #210 auf zwei Geräten: der Spieldienst der App (Vorschlag, Annahme, Ablehnung, Rückzug und
// Verfall) mit Engine, Outbox und Adaptern auf echtem SQLite (better-sqlite3) gegen die echte Hono-App mit
// Postgres. Server und Geräte lesen die Wochenpläne über denselben `PlanReader`-Fake. Challenge-Befehle
// sind offline nur vorgemerkt; „Wir“ folgt den lokalen Daten.

const hour = 60 * 60 * 1000;

/** Wartet, bis die asynchrone Vorschau des eigenen Anteils ihren Beitrag gemeldet hat. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Philipp und Anna mit je einem Gerät, gekoppelt und auf dem Stand des Servers. Philipp plant jeden Tag alle
 * gezählten Bausteine, Anna Sport an drei Tagen und nie „Ernährung erfasst“; Server und Geräte kennen
 * dieselben Pläne.
 */
async function couple() {
  const plans = testWeeklyPlans();
  const world = await gamePhones({ planReader: plans.planReader, phonePlanReader: plans.reader });
  plans.set(world.philipp.personId, everyDay);
  plans.set(world.anna.personId, threeSportDays);
  await coupleByInvitation(world.backend, world.philipp.device, world.anna.device);
  await world.philippsPhone.sync();
  await world.annasPhone.sync();
  return { ...world, plans };
}

function proposalOn(phone: GamePhone) {
  const stage = phone.challenges();
  if (stage.type !== 'vorschlag') throw new Error(`Kein offener Challenge-Vorschlag: ${JSON.stringify(stage)}`);
  return stage.proposal;
}

const challengeCards = (phone: GamePhone) => {
  const state = phone.wir();
  return state.type === 'ready' ? state.data.filter((contribution) => contribution.type === 'challenge') : [];
};

describe('Challenges App ↔ Backend', () => {
  it('Tracer Bullet: Philipp schlägt „Gut getrunken“ vor, Anna sieht einen antwortbedürftigen Beitrag und nimmt an', async () => {
    const { philippsPhone, annasPhone } = await couple();
    expect(philippsPhone.challenges()).toMatchObject({ type: 'frei', partnerDisplayName: 'Anna' });

    // Offline nur vorgemerkt: Philipp sieht seinen Vorschlag, Anna und „Wir“ noch nichts.
    philippsPhone.offline();
    expect(philippsPhone.game.proposeChallenge('gut_getrunken')).toBe('vorgemerkt');
    expect(proposalOn(philippsPhone)).toMatchObject({ by: 'self', templateKey: 'gut_getrunken', proposedAt: null });
    expect(philippsPhone.game.proposeChallenge('aktive_woche')).toBe('nicht_moeglich');
    expect(philippsPhone.outbox()).toHaveLength(1);
    await settled();
    expect(challengeCards(philippsPhone)).toEqual([]);

    philippsPhone.online();
    await philippsPhone.sync();
    await annasPhone.sync();
    await settled();
    const vorschlag = proposalOn(annasPhone);
    expect(vorschlag).toMatchObject({ by: 'partner', proposedAt: worldStart.instant, expiresAt: '2026-10-16T12:00:00.000Z', accepted: false });
    // Für Anna ein antwortbedürftiger Beitrag mit ihrem eigenen Anteil (jeden Tag Wasserziel: 6), für Philipp „Vorschlag gesendet“.
    expect(challengeCards(annasPhone)).toEqual([
      {
        type: 'challenge',
        id: vorschlag.challengeId,
        dataAsOf: worldStart.instant,
        action: { actionId: 'wir.answer_challenge', target: { type: 'challenge.detail', challengeId: vorschlag.challengeId } },
        challengeId: vorschlag.challengeId,
        templateKey: 'gut_getrunken',
        status: 'vorgeschlagen',
        proposedBySelf: false,
        ownCount: 0,
        ownRequired: 6,
        stage: 'gestartet',
        endsAt: '2026-10-16T12:00:00.000Z',
      },
    ]);
    expect(challengeCards(philippsPhone)).toEqual([expect.objectContaining({ proposedBySelf: true, ownRequired: 6, action: expect.objectContaining({ actionId: 'wir.open_challenge' }) })]);

    // Philipp kann seinen eigenen Vorschlag nicht annehmen, Anna ihn nicht zurückziehen.
    expect(philippsPhone.game.acceptChallenge(vorschlag.challengeId)).toBe('nicht_moeglich');
    expect(annasPhone.game.withdrawChallenge(vorschlag.challengeId)).toBe('nicht_moeglich');

    expect(annasPhone.game.acceptChallenge(vorschlag.challengeId)).toBe('vorgemerkt');
    await settled();
    expect(proposalOn(annasPhone)).toMatchObject({ accepted: true });
    expect(challengeCards(annasPhone)).toEqual([]);
    await annasPhone.sync();
    await philippsPhone.sync();

    expect(annasPhone.challenges()).toMatchObject({ type: 'aktiv', templateKey: 'gut_getrunken', startedAt: worldStart.instant, endsAt: '2026-10-21T12:00:00.000Z', ownRequired: 6 });
    expect(philippsPhone.challenges()).toMatchObject({ type: 'aktiv', challengeId: vorschlag.challengeId, ownRequired: 6 });
    expect(philippsPhone.game.proposeChallenge('aktive_woche')).toBe('nicht_moeglich');
  });

  it('ein zweiter Vorschlag verfällt mit der Testuhr nach 48 Stunden, neutral und ohne Spuren auf „Wir“', async () => {
    const { backend, clock, philippsPhone, annasPhone } = await couple();
    annasPhone.game.proposeChallenge('aktive_woche');
    await annasPhone.sync();
    await philippsPhone.sync();
    const { challengeId } = proposalOn(philippsPhone);

    for (const testClock of [clock, philippsPhone.clock, annasPhone.clock]) testClock.advanceBy(48 * hour);
    // Lokal ist der Vorschlag ab seiner Frist nicht mehr offen, schon vor dem Pull.
    expect(philippsPhone.game.acceptChallenge(challengeId)).toBe('nicht_moeglich');
    await philippsPhone.sync();
    await annasPhone.sync();
    await settled();

    expect(philippsPhone.challenges()).toMatchObject({ type: 'frei' });
    expect(annasPhone.challenges()).toMatchObject({ type: 'frei' });
    expect(challengeCards(philippsPhone)).toEqual([]);
    const [row] = await backend.database.db.select({ status: challenge.status }).from(challenge).where(eq(challenge.id, challengeId));
    expect(row).toEqual({ status: 'verfallen' });
    expect(philippsPhone.game.proposeChallenge('gut_getrunken')).toBe('vorgemerkt');
  });

  it('ablehnen und zurückziehen: der Vorschlag ist sofort weg, danach kann jede Person neu vorschlagen', async () => {
    const { philippsPhone, annasPhone } = await couple();
    philippsPhone.game.proposeChallenge('gut_getrunken');
    await philippsPhone.sync();
    await annasPhone.sync();

    expect(annasPhone.game.declineChallenge(proposalOn(annasPhone).challengeId)).toBe('vorgemerkt');
    expect(annasPhone.challenges()).toMatchObject({ type: 'frei' });
    await annasPhone.sync();
    await philippsPhone.sync();
    expect(philippsPhone.challenges()).toMatchObject({ type: 'frei' });

    expect(annasPhone.game.proposeChallenge('aktive_woche')).toBe('vorgemerkt');
    // Ein nur vorgemerkter Vorschlag lässt sich nicht zurückziehen; erst der bestätigte.
    expect(annasPhone.game.withdrawChallenge(proposalOn(annasPhone).challengeId)).toBe('nicht_moeglich');
    await annasPhone.sync();
    expect(annasPhone.game.withdrawChallenge(proposalOn(annasPhone).challengeId)).toBe('vorgemerkt');
    await annasPhone.sync();
    await philippsPhone.sync();
    expect(philippsPhone.challenges()).toMatchObject({ type: 'frei' });
  });

  it('passt die Vorlage nicht zu Annas Wochenplan, lehnt der Server Philipps Vorschlag ab, und er verschwindet samt Vormerkung', async () => {
    const { backend, philippsPhone, annasPhone } = await couple();

    // Anna sieht die Vorschau selbst: „Ernährung im Blick“ ist bei ihr an keinem Tag geplant.
    expect((await annasPhone.game.challengeShares()).ernaehrung_im_blick).toEqual({ type: 'passt_nicht' });
    expect((await annasPhone.game.challengeShares()).aktive_woche).toEqual({ type: 'passt', required: 3, planned: 3, possible: 3 });
    // Philipp kennt Annas Plan nicht; erst der Server lehnt ab.
    expect(philippsPhone.game.proposeChallenge('ernaehrung_im_blick')).toBe('vorgemerkt');
    await philippsPhone.sync();

    expect(philippsPhone.outbox()).toEqual([]);
    // Den Grund nennt der Server; das Gerät merkt sich die Vorlage für heute und zeigt den Hinweis.
    expect(philippsPhone.challenges()).toMatchObject({ type: 'frei', unfitToday: ['ernaehrung_im_blick'] });
    expect(await backend.database.db.select().from(challenge)).toEqual([]);
    await annasPhone.sync();
    expect(annasPhone.challenges()).toMatchObject({ type: 'frei' });
  });
});

// Nachweis für #211 auf zwei Geräten: der eigene Stand lokal sofort wirksam, Ende und Erfolg über den Sync,
// Löschmarkierungen der Teilzeilen auf echtem SQLite und der Verlauf.
describe('Laufende Challenge App ↔ Backend (#211)', { timeout: 60_000 }, () => {
  /** Philipps „Gut getrunken“, von Anna angenommen; beide Geräte auf dem Stand. */
  async function running(world: Awaited<ReturnType<typeof couple>>) {
    world.philippsPhone.game.proposeChallenge('gut_getrunken');
    await world.philippsPhone.sync();
    await world.annasPhone.sync();
    const { challengeId } = proposalOn(world.annasPhone);
    world.annasPhone.game.acceptChallenge(challengeId);
    await world.annasPhone.sync();
    await world.philippsPhone.sync();
    return challengeId;
  }

  /** Server und Gerät kennen dieselben drei Tagesziele des Tags, das erste davon ein Wasserziel. */
  async function waterGoal(world: Awaited<ReturnType<typeof couple>>, phone: GamePhone, personId: string, localDate: string) {
    phone.materialize(await insertDailyGoals(world.backend, personId, localDate, { bausteine: ['wasserziel', 'gewogen', 'sporteinheit'] }));
  }

  it('der eigene Stand ist lokal sofort wirksam, auch offline; den Stand des Partners sieht niemand', async () => {
    const world = await couple();
    const { philipp, philippsPhone, annasPhone } = world;
    const challengeId = await running(world);
    expect(philippsPhone.challenges()).toMatchObject({ type: 'aktiv', challengeId, proposedBySelf: true, ownCount: 0, ownRequired: 6, stage: 'gestartet', over: false });

    await waterGoal(world, philippsPhone, philipp.personId, '2026-10-14');
    philippsPhone.offline();
    philippsPhone.drink(philipp.personId, '2026-10-14');

    // Ohne Netz: Philipps Stand ist sofort 1 von 6, auf „Wir“ ebenso.
    expect(philippsPhone.challenges()).toMatchObject({ type: 'aktiv', ownCount: 1, ownRequired: 6, stage: 'gestartet' });
    await settled();
    expect(challengeCards(philippsPhone)).toEqual([
      {
        type: 'challenge',
        id: challengeId,
        dataAsOf: worldStart.instant,
        action: { actionId: 'wir.open_challenge', target: { type: 'challenge.detail', challengeId } },
        challengeId,
        templateKey: 'gut_getrunken',
        status: 'aktiv',
        proposedBySelf: true,
        ownCount: 1,
        ownRequired: 6,
        stage: 'gestartet',
        endsAt: '2026-10-21T12:00:00.000Z',
      },
    ]);

    philippsPhone.online();
    await philippsPhone.sync();
    await annasPhone.sync();
    await settled();
    // Anna sieht ihren eigenen Stand und die gemeinsame Stufe, nie Philipps Zahl.
    expect(annasPhone.challenges()).toMatchObject({ type: 'aktiv', proposedBySelf: false, ownCount: 0, ownRequired: 6, stage: 'gestartet' });
    expect(challengeCards(annasPhone)).toEqual([expect.objectContaining({ status: 'aktiv', proposedBySelf: false, ownCount: 0, ownRequired: 6 })]);
  });

  it('„Challenge beenden“ ist offline vorgemerkt; mit dem Sync ist sie beendet, die Teilzeile leer und das Ergebnis im Verlauf', async () => {
    const world = await couple();
    const { philippsPhone, annasPhone } = world;
    const challengeId = await running(world);

    annasPhone.offline();
    expect(annasPhone.game.endChallenge(challengeId)).toBe('vorgemerkt');
    expect(annasPhone.challenges()).toMatchObject({ type: 'aktiv', ending: true });
    expect(annasPhone.game.endChallenge(challengeId)).toBe('nicht_moeglich');
    await settled();
    expect(challengeCards(annasPhone)).toEqual([]);

    annasPhone.online();
    await annasPhone.sync();
    await philippsPhone.sync();
    for (const phone of [annasPhone, philippsPhone]) {
      expect(phone.challenges()).toMatchObject({ type: 'frei' });
      expect(phone.history()).toEqual([
        {
          challengeId,
          templateKey: 'gut_getrunken',
          startedAt: worldStart.instant,
          endsAt: '2026-10-21T12:00:00.000Z',
          endedAt: worldStart.instant,
          outcome: 'beendet',
          stage: 'gestartet',
          decoKey: null,
        },
      ]);
      // Die Löschmarkierung leert den festgeschriebenen Anteil auch lokal.
      expect(phone.database.read((tx) => sqliteOf(tx).select().from(challengeRequirement).all())).toEqual([
        expect.objectContaining({ challengeId, requiredCount: null, deletedAt: worldStart.instant }),
      ]);
    }
  });

  it('Tracer Bullet: Beide erfüllen ihr Wasserziel; mit Annas Push ist „Gut getrunken“ geschafft, und beide finden die Deko im Lager', async () => {
    const world = await couple();
    const { clock, plans, philipp, anna, philippsPhone, annasPhone } = world;
    // Wasserziel nur am Donnerstag: Jede Person braucht ein erfülltes Wasserziel.
    plans.set(philipp.personId, onlyThursday);
    plans.set(anna.personId, onlyThursday);
    const challengeId = await running(world);
    for (const phone of [philippsPhone, annasPhone]) expect(phone.challenges()).toMatchObject({ ownRequired: 1 });

    // Donnerstag, 15.10., 12:00 UTC auf Server und Geräten.
    for (const each of [clock, philippsPhone.clock, annasPhone.clock]) each.advanceBy(24 * hour);
    await waterGoal(world, philippsPhone, philipp.personId, '2026-10-15');
    await waterGoal(world, annasPhone, anna.personId, '2026-10-15');
    philippsPhone.drink(philipp.personId, '2026-10-15');
    await philippsPhone.sync();
    await annasPhone.sync();
    expect(annasPhone.challenges()).toMatchObject({ type: 'aktiv', ownCount: 0, stage: 'gut_unterwegs' });

    annasPhone.drink(anna.personId, '2026-10-15');
    await annasPhone.sync();
    await philippsPhone.sync();
    for (const phone of [philippsPhone, annasPhone]) {
      expect(phone.challenges()).toMatchObject({ type: 'frei' });
      expect(phone.history()).toEqual([
        expect.objectContaining({ challengeId, outcome: 'geschafft', stage: 'geschafft', decoKey: 'trinkbrunnen', endedAt: '2026-10-15T12:00:00.000Z' }),
      ]);
      const deko = phone.database.read((tx) => sqliteOf(tx).select().from(islandObject).all()).filter((row) => row.origin === 'challenge');
      expect(deko.map(({ ownerPersonId, catalogKey, fieldId }) => ({ ownerPersonId, catalogKey, fieldId })).sort((a, b) => a.ownerPersonId.localeCompare(b.ownerPersonId))).toEqual(
        [philipp.personId, anna.personId].sort().map((ownerPersonId) => ({ ownerPersonId, catalogKey: 'trinkbrunnen', fieldId: null })),
      );
    }
  });
});

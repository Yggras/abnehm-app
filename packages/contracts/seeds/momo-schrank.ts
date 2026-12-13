import { momoWishOccasionKey } from '@abnehm/game-rules/events';

import { EntityId } from '../src/base.ts';
import { islandEventId, islandEventStateId, MomoWishDetails } from '../src/island-records.ts';
import { buildSeedState, type SeedEntity } from './build.ts';
import { gekoppeltExtensions, gekoppeltParts, withDecoGiftIntent } from './gekoppelt.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedManifest } from './manifest.ts';

// Szenario `momo-schrank` (Spezifikation 4, Abschnitte 6 und 9; #206), mit denselben IDs, derselben Uhr und
// derselben Zone wie `gekoppelt`: Philipp hat seit dem Schlüpfen Momos ersten Wunsch, noch nicht erfüllt. Er
// wünscht sich die Muschelkette. Der Schrank ist leer. Philipp stellt ein Objekt neu in seine Ecke, holt die
// Kette ab und legt sie Momo im Schrank an; Annas Gerät zeigt Momo nach ihrem Sync damit (Gerätelauf und
// Impeccable-Kritik). Ein Sync ändert sonst nichts: Die Besucher von heute füllen schon den Tagesdeckel, und der
// nächste Wunsch ist erst 14 Inseltage nach dem ersten fällig. Philipp bekommt den ersten Wunsch, weil im Seed
// keine angenommene Rollenwahl liegt und dann die kleinere Personen-ID beginnt. Alle Werte sind erfunden.

const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const couplingId = seedIds.coupling.philippAnna;
const islandId = EntityId.parse(seedIds.island.philippAnna);

/** Beim ersten Pull nach dem Schlüpfen am Abend des 1. Oktober (`gekoppelt` schlüpft um 18:40 UTC). */
const wishedAt = '2026-10-01T18:45:00.000Z';

/** Momos erster Wunsch für Philipp samt seinem Ereignisstand, wie der Ereignisgenerator sie anlegt. */
function momoWishEntities(): SeedEntity[] {
  const occasionKey = momoWishOccasionKey(1);
  const eventId = islandEventId(islandId, occasionKey);
  const details = MomoWishDetails.parse({ wish: { type: 'objekt_in_ecke' }, reward: { type: 'accessoire', key: 'muschelkette' } });
  return [
    {
      table: 'island_event',
      entityType: 'island_event',
      couplingId,
      row: {
        id: eventId,
        island_id: islandId,
        coupling_id: couplingId,
        type: 'momos_wunsch',
        template_key: null,
        responsible_person_id: philipp,
        occasion_key: occasionKey,
        status: 'offen',
        reward: details,
        occurred_at: wishedAt,
        created_at: wishedAt,
        updated_at: wishedAt,
        deleted_at: null,
      },
    },
    {
      table: 'island_event_state',
      entityType: 'island_event_state',
      ownerPersonId: philipp,
      row: {
        id: islandEventStateId(eventId, EntityId.parse(philipp)),
        island_event_id: eventId,
        person_id: philipp,
        seen_at: null,
        claimed_at: null,
        created_at: wishedAt,
        updated_at: wishedAt,
        deleted_at: null,
      },
    },
  ];
}

// Mit dem Intent von Annas offenem Deko-Geschenk wie in `gekoppelt` (#198).
const momoSchrankState = withDecoGiftIntent(
  buildSeedState({
    parts: [...gekoppeltParts, { area: 'spiel', entities: momoWishEntities() }],
    createdAt: seedClock.instant,
    devices: {
      [seedInstallations.philippIphone.key]: { personId: philipp, cursor: 'latest' },
      [seedInstallations.annaAndroid.key]: { personId: anna, cursor: 'latest' },
    },
  }),
);

export const momoSchrankManifest = SeedManifest.parse({
  formatVersion: 1,
  scenario: 'momo-schrank',
  revision: 1,
  clock: seedClock,
  localDates: seedDays,
  catalogVersion: null,
  accounts: [seedAccounts.philipp, seedAccounts.anna],
  installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
  initial: momoSchrankState,
  // Ein Sync ändert nichts; den Wunsch erfüllt erst Philipp am Gerät.
  steps: [
    { type: 'sync', installation: seedInstallations.philippIphone.key },
    { type: 'sync', installation: seedInstallations.annaAndroid.key },
  ],
  target: momoSchrankState,
  extensions: gekoppeltExtensions,
});

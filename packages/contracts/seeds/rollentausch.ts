import { EntityId } from '../src/base.ts';
import { notificationIntentId } from '../src/notifications.ts';
import { buildSeedState } from './build.ts';
import { gekoppeltExtensions, gekoppeltParts, withDecoGiftIntent } from './gekoppelt.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedManifest, type SeedState } from './manifest.ts';
import { seedCreated as created } from './rows.ts';

// Szenario `rollentausch-offen` (Spezifikation 4, Abschnitte 2.5 und 7; #196), mit denselben IDs, derselben Uhr
// und derselben Zone wie `gekoppelt`: Philipp hat heute Morgen den Rollentausch beantragt, Anna muss antworten.
// Philipps iPhone zeigt im Momo-Sheet „Vorschlag gesendet“, Annas Android die Karte auf „Wir“; ihre Annahme tauscht
// die Rollen (Gerätelauf und Impeccable-Kritik). Der Intent an Anna liegt auf dem Server, wie der Antrag ihn anlegt.
// Alle Werte sind erfunden.

const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const couplingId = seedIds.coupling.philippAnna;
const actionId = seedIds.sharedAction.philippsRollentausch;
const requestedAt = '2026-10-14T07:30:00.000Z';

const state = buildSeedState({
  parts: [
    ...gekoppeltParts,
    {
      area: 'spiel',
      entities: [
        {
          table: 'shared_action',
          entityType: 'shared_action',
          couplingId,
          row: {
            id: actionId,
            coupling_id: couplingId,
            kind: 'rollentausch',
            requester_person_id: philipp,
            payload: {},
            status: 'offen',
            decided_at: null,
            ...created(requestedAt),
          },
        },
      ],
    },
  ],
  createdAt: seedClock.instant,
  devices: {
    [seedInstallations.philippIphone.key]: { personId: philipp, cursor: 'latest' },
    [seedInstallations.annaAndroid.key]: { personId: anna, cursor: 'latest' },
  },
});

// Wie in `gekoppelt` liegt der Intent von Annas Deko-Geschenk schon auf dem Server (#198).
const withGift = withDecoGiftIntent(state);

const rollentauschOffenState: SeedState = {
  ...withGift,
  server: {
    ...withGift.server,
    notification_intent: [
      ...(withGift.server.notification_intent ?? []),
      {
        intent_id: notificationIntentId({ sourceEventId: EntityId.parse(actionId), recipientPersonId: EntityId.parse(anna), type: 'rollen_anfrage' }),
        source_event_id: actionId,
        recipient_person_id: anna,
        type: 'rollen_anfrage',
        message_key: 'rollen_anfrage.rollentausch',
        payload: { actionId, kind: 'rollentausch', senderDisplayName: 'Philipp' },
        status: 'offen',
        created_at: requestedAt,
        status_changed_at: requestedAt,
      },
    ],
  },
};

export const rollentauschOffenManifest = SeedManifest.parse({
  formatVersion: 1,
  scenario: 'rollentausch-offen',
  revision: 1,
  clock: seedClock,
  localDates: seedDays,
  catalogVersion: null,
  accounts: [seedAccounts.philipp, seedAccounts.anna],
  installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
  initial: rollentauschOffenState,
  // Ein Sync ändert nichts: Der Antrag ist offen, beide Geräte sind auf dem Stand.
  steps: [
    { type: 'sync', installation: seedInstallations.philippIphone.key },
    { type: 'sync', installation: seedInstallations.annaAndroid.key },
  ],
  target: rollentauschOffenState,
  extensions: gekoppeltExtensions,
});

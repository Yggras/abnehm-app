/// <reference types="expo-router/build/ts-declarations/expect" />
import { randomUUID } from 'node:crypto';

import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import * as ExpoHaptics from 'expo-haptics';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, Animated, ScrollView } from 'react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, ServerVersion, TimeZone, type SyncCursor } from '@abnehm/contracts/base';
import type { NotificationPermission } from '@abnehm/contracts/notifications';
import { seedClock, seedIds, seedManifests } from '@abnehm/contracts/seeds';
import type { CanonicalChange } from '@abnehm/contracts/sync';
import type * as DeviceSession from '../session/device-session';

import { ClockProvider } from '../clock/clock-context';
import { withDeviceConfig } from '../design/testing/device-config';
import { createLocalDatabases } from '../local-db/local-databases';
import { createNotifications, type AppNotifications } from '../notifications';
import { MessageHostProvider } from '../shell/MessageHost';
import { createTodayRegistry } from '../shell/today-registry';
import { TodayContent } from '../shell/TodayScreen';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createSyncEngine, createSyncRegistry, createSyncWriter, foundationSyncEntities, type SyncTransport } from '../sync';
import { pendingOperations } from '../sync/outbox';
import { createFakeNotificationPort, type FakeNotificationPort } from '../test-capabilities/notifications';
import { seedLocalDatabase } from '../test-capabilities/seed/local-seed';
import { appPartner, createPartner, encouragementEntity, type ReceivedView } from '.';
import { withoutPartnerPhotos } from './testing/fake-partner-photos';

// Nachweis für #126 am gerenderten Bildschirm: der Hinweis `top_notice` auf „Heute“ über die Heute-Registry, die
// Anfeuern-Karte in „Wir“ mit „Danke ❤️“, die Anfeuern-Ereignisse in „Neu bei euch“ und der einmalige Hinweis auf
// Mitteilungen in beiden Erlaubniszuständen. Darunter liegen der echte Partnerbereich, die echte Sync-Engine und eine
// mit `gekoppelt` geseedete SQLite-Datei: Anna hat Philipp heute um 11:30 Uhr „Gemeinsam für Momo 🐣“ geschickt,
// Philipp ihr dreimal. Erlaubnis und Systemeinstellungen kommen aus dem Fake des Mitteilungs-Ports.

jest.setTimeout(30_000);
jest.mock('../session/use-session-gate', () => jest.requireActual('../session/testing/test-gate'));
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));
jest.mock('../session/device-session', () => ({
  ...jest.requireActual<typeof DeviceSession>('../session/device-session'),
  deviceNotifications: () => mockNotifications,
}));
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  performAndroidHapticsAsync: jest.fn(async () => undefined),
}));

let mockNotifications: AppNotifications;
let port: FakeNotificationPort;

const appDir = 'src/app';
const cleanups: (() => void)[] = [];
// „Bewegung reduzieren“ ist aus, solange ein Test nichts anderes vorgibt. Das Preset hält dafür ein Mock bereit; dessen
// Antwort setzt jeder Test neu, weil `mockRestore` eines Spies darauf sie entfernt (`withDeviceConfig`).
beforeEach(() => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest.mocked(AccessibilityInfo.addEventListener).mockReturnValue({ remove: () => undefined } as ReturnType<typeof AccessibilityInfo.addEventListener>);
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const ANNA = seedIds.person.anna;
const PHILIPP = seedIds.person.philipp;
const COUPLING = seedIds.coupling.philippAnna;
const start = { instant: Instant.parse(seedClock.instant), timeZone: TimeZone.parse(seedClock.timeZone) };
const sentByPhilipp = seedIds.encouragement.philippHeute;

let version = 2_000_000;
const next = () => ServerVersion.parse(String(++version));

/** Öffnet Philipps iPhone mit `gekoppelt`, echter Outbox und Sync-Engine; die Erlaubnis steht auf `permission`. */
async function openPhilipp(permission: NotificationPermission = 'granted') {
  port = createFakeNotificationPort({ permission });
  mockNotifications = createNotifications({ port, onError: (error) => { throw error; } });
  await act(async () => { await mockNotifications.refresh(); });
  const clock = createTestClock(start);
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const database = await databases.open('konto_a');
  seedLocalDatabase(database, seedManifests.gekoppelt, 'philipp-iphone');
  const pages: CanonicalChange[][] = [];
  const transport: SyncTransport = {
    push: async () => ({ type: 'unavailable' }),
    pull: async () => ({ type: 'ok', body: { changes: pages.shift() ?? [], next: { type: 'complete', cursor: String(version) as SyncCursor } } }),
  };
  const registry = createSyncRegistry([...foundationSyncEntities, encouragementEntity]);
  const newId = () => EntityId.parse(randomUUID());
  const engine = createSyncEngine({ database, registry, transport, clock, installationId: newId() });
  const ticks = new Set<() => void>();
  const partner = createPartner({ ...withoutPartnerPhotos,
    database, clock, sync: () => engine.sync(), writer: createSyncWriter({ registry, clock, newId }), newId,
    // Ohne Spiel-Beiträge: „Neu bei euch“ zeigt dann nur die Anfeuern-Ereignisse.
    wirContributions: { subscribe: (listener) => { listener({ type: 'ready', data: [] }); return () => undefined; } },
    observeOnline: () => () => undefined,
    refresh: (update) => { ticks.add(update); return () => ticks.delete(update); },
  });
  const release = appPartner.opened(partner);
  cleanups.push(() => {
    release();
    databases.lock();
    files.remove();
  });
  return {
    partner,
    clock,
    outbox: () => database.read((tx) => pendingOperations(tx, 100)),
    async pull(changes: CanonicalChange[]) {
      pages.push(changes);
      await act(async () => { await engine.sync(); });
    },
    /** Lässt Zeit vergehen und stößt den Minutentakt an. */
    async advanceMinutes(minutes: number) {
      clock.advanceBy(minutes * 60_000);
      await act(async () => { for (const tick of ticks) tick(); });
    },
  };
}

/** „Heute“ mit dem Beitrag `top_notice` des Partnerbereichs über die Heute-Registry. */
async function renderToday(philipp: Awaited<ReturnType<typeof openPhilipp>>) {
  const registry = createTodayRegistry();
  registry.register('partner', 'top_notice', philipp.partner.topNotice);
  await render(<ClockProvider clock={philipp.clock}><MessageHostProvider><TodayContent registry={registry} /></MessageHostProvider></ClockProvider>);
}

/** Anna hat für Philipps Anfeuerungen mit einem Befehl gedankt; so bringt sie der Pull. */
function annasThanks(ids: readonly string[], thankedAt: string): CanonicalChange[] {
  return ids.map((id, index) => ({
    type: 'record', entityType: 'encouragement', entityId: EntityId.parse(id), serverVersion: next(),
    data: {
      couplingId: COUPLING, senderPersonId: PHILIPP, recipientPersonId: ANNA,
      messageKey: (['du_schaffst_das', 'ich_denk_an_dich', 'stark_heute'] as const)[index], sentAt: start.instant,
      localDate: '2026-10-14', timeZone: start.timeZone, utcOffsetMinutes: 120, pushStatus: 'zugestellt', thankedAt,
      createdAt: start.instant, updatedAt: thankedAt,
    },
  }));
}

const anfeuernCard = () => within(screen.getByTestId('wir-anfeuern'));

/** Der aktuelle Stand der Quelle `received` des Partnerbereichs. */
function currentReceived(philipp: Awaited<ReturnType<typeof openPhilipp>>): ReceivedView | undefined {
  let current: ReceivedView | undefined;
  philipp.partner.received.subscribe((view) => { current = view; })();
  return current;
}

describe('Hinweis auf „Heute“ über die Heute-Registry', () => {
  it('zeigt „Anna feuert dich an“ mit der Botschaft auf partner-soft und öffnet „Wir“ mit Fokus', async () => {
    const philipp = await openPhilipp();
    await renderToday(philipp);

    const notice = await screen.findByRole('button', { name: 'Anna feuert dich an: Gemeinsam für Momo 🐣. Ansehen' });
    expect(within(notice).getByText('Anna feuert dich an · Gemeinsam für Momo 🐣')).toBeOnTheScreen();
    expect(notice).toHaveStyle({ backgroundColor: '#F9E4D5' });
  });

  it('verschwindet nach „Danke“: Die Shell lässt den leeren Slot weg', async () => {
    const philipp = await openPhilipp();
    await renderToday(philipp);
    expect(await screen.findByTestId('today-slot-top_notice')).toBeOnTheScreen();

    await act(async () => { philipp.partner.thank(); });

    expect(screen.queryByTestId('today-slot-top_notice')).toBeNull();
  });

  it('verschwindet mit dem Wechsel des lokalen Tags', async () => {
    const philipp = await openPhilipp();
    await renderToday(philipp);
    expect(await screen.findByTestId('today-slot-top_notice')).toBeOnTheScreen();

    // 14.10. 14:00 Uhr → 15.10. 0:01 Uhr in Berlin.
    await philipp.advanceMinutes(10 * 60 + 1);

    expect(screen.queryByTestId('today-slot-top_notice')).toBeNull();
  });

  it('der Tipp öffnet „Wir“ mit Fokus auf die erhaltene Anfeuerung', async () => {
    const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
    const philipp = await openPhilipp();
    await renderToday(philipp);

    await userEvent.press(await screen.findByRole('button', { name: /^Anna feuert dich an/ }));

    expect(navigate).toHaveBeenCalledWith({ pathname: '/partner', params: { focus: 'received_encouragement' } });
    navigate.mockRestore();
  });
});

describe('Fokus auf die erhaltene Anfeuerung', () => {
  it('„Wir“ scrollt die Anfeuern-Karte in den Blick; danach ist der Fokus aus der Route genommen', async () => {
    await openPhilipp();
    // Das Jest-Mock von `ScrollView` trägt `scrollTo` als Mock auf dem Prototyp.
    const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
    scrollTo.mockClear();
    await renderRouter(appDir, { initialUrl: '/partner?focus=received_encouragement' });
    expect(screen).toHaveSearchParams({ focus: 'received_encouragement' });

    await act(async () => {
      fireEvent(await screen.findByTestId('anfeuern-karte-lage'), 'layout', { nativeEvent: { layout: { x: 0, y: 640, width: 360, height: 280 } } });
    });

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 624 }));
    expect(screen).toHaveSearchParams({});
  });

  it('ohne Fokus bleibt „Wir“ oben', async () => {
    await openPhilipp();
    const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
    scrollTo.mockClear();
    await renderRouter(appDir, { initialUrl: '/partner' });

    await act(async () => {
      fireEvent(await screen.findByTestId('anfeuern-karte-lage'), 'layout', { nativeEvent: { layout: { x: 0, y: 640, width: 360, height: 280 } } });
    });

    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('Anfeuern-Karte in „Wir“', () => {
  it('zeigt die neueste erhaltene Anfeuerung von heute mit „Danke ❤️“ unter „Anfeuern“', async () => {
    await openPhilipp();
    await renderRouter(appDir, { initialUrl: '/partner' });

    const card = within(await screen.findByTestId('wir-anfeuern'));
    expect(card.getByRole('button', { name: 'Anfeuern' })).toBeOnTheScreen();
    expect(card.getByLabelText('Anna feuert dich an: Gemeinsam für Momo 🐣')).toBeOnTheScreen();
    expect(card.getByRole('button', { name: 'Anna Danke sagen' })).toHaveTextContent('Danke ❤️');
  });

  it('„Danke ❤️“ merkt thankEncouragements vor, bestätigt in der Karte und löst keine Haptik aus', async () => {
    const philipp = await openPhilipp();
    await renderRouter(appDir, { initialUrl: '/partner' });

    await userEvent.press(await screen.findByRole('button', { name: 'Anna Danke sagen' }));

    expect(philipp.outbox()).toEqual([
      expect.objectContaining({ type: 'thankEncouragements', payload: { encouragementIds: [seedIds.encouragement.annaHeute] } }),
    ]);
    expect(anfeuernCard().queryByRole('button', { name: 'Anna Danke sagen' })).toBeNull();
    expect(anfeuernCard().getByText('Du hast Anna Danke gesagt')).toBeOnTheScreen();
    for (const haptic of [ExpoHaptics.impactAsync, ExpoHaptics.notificationAsync, ExpoHaptics.selectionAsync, ExpoHaptics.performAndroidHapticsAsync]) {
      expect(haptic).not.toHaveBeenCalled();
    }
  });

  describe('Bewegung beim Danke', () => {
    it('das Herz federt', async () => {
      await openPhilipp();
      const spring = jest.spyOn(Animated, 'spring');
      await renderRouter(appDir, { initialUrl: '/partner' });

      await userEvent.press(await screen.findByRole('button', { name: 'Anna Danke sagen' }));

      expect(spring).toHaveBeenCalled();
      spring.mockRestore();
    });
  });

  describe('Bewegung reduzieren', () => {
    withDeviceConfig('reduzierte-bewegung');

    it('ersetzt die Feder durch eine kurze Überblendung', async () => {
      await openPhilipp();
      const spring = jest.spyOn(Animated, 'spring');
      const timing = jest.spyOn(Animated, 'timing');
      await renderRouter(appDir, { initialUrl: '/partner' });

      await userEvent.press(await screen.findByRole('button', { name: 'Anna Danke sagen' }));

      expect(spring).not.toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: expect.any(Number) }));
      spring.mockRestore();
      timing.mockRestore();
    });
  });
});

describe('Anfeuern-Ereignisse in „Neu bei euch“', () => {
  it('zeigt erhaltene und gesendete Anfeuerungen mit Botschaft und je Danke-Befehl „Anna sagt Danke ❤️“', async () => {
    const philipp = await openPhilipp();
    await renderRouter(appDir, { initialUrl: '/partner' });
    const news = () => within(screen.getByTestId('wir-neu-bei-euch'));
    expect(await screen.findByTestId('wir-neu-bei-euch')).toBeOnTheScreen();
    expect(news().getByText('Anna feuert dich an · Gemeinsam für Momo 🐣')).toBeOnTheScreen();
    expect(news().getByText('Du hast Anna angefeuert · Stark heute! 🎉')).toBeOnTheScreen();

    // Anna dankt mit einem Befehl für alle drei; „Neu bei euch“ zeigt das einmal.
    await philipp.pull(annasThanks(sentByPhilipp, '2026-10-14T12:05:00.000Z'));
    await philipp.advanceMinutes(10);

    expect(news().getAllByText('Anna sagt Danke ❤️')).toHaveLength(1);
  });
});

describe('Einmaliger Hinweis auf Mitteilungen', () => {
  it('unentschieden: „Mitteilungen erlauben“ öffnet den Erklär-Bildschirm', async () => {
    await openPhilipp('undetermined');
    await renderRouter(appDir, { initialUrl: '/partner' });

    const hint = within(await screen.findByTestId('wir-mitteilungshinweis'));
    expect(hint.getByText('Erlaube Mitteilungen, damit dich Anfeuerungen von Anna auch bei geschlossener App erreichen.')).toBeOnTheScreen();
    await userEvent.press(hint.getByRole('button', { name: 'Mitteilungen erlauben' }));

    expect(screen).toHavePathname('/notifications/permission');
  });

  it('erscheint einmalig: Das Einmal-Flag ist gesetzt, der Hinweis bleibt nur für diesen Besuch stehen', async () => {
    const philipp = await openPhilipp('undetermined');
    expect(currentReceived(philipp)).toMatchObject({ permissionHintPending: true });
    await renderRouter(appDir, { initialUrl: '/partner' });

    expect(await screen.findByTestId('wir-mitteilungshinweis')).toBeOnTheScreen();
    expect(currentReceived(philipp)).toMatchObject({ permissionHintPending: false });
  });

  it('verweigert: „In den Systemeinstellungen erlauben“ öffnet die Systemeinstellungen', async () => {
    await openPhilipp('denied');
    await renderRouter(appDir, { initialUrl: '/partner' });
    await act(async () => undefined);

    const hint = within(await screen.findByTestId('wir-mitteilungshinweis'));
    await userEvent.press(hint.getByRole('button', { name: 'In den Systemeinstellungen erlauben' }));

    expect(port.settingsOpened()).toBe(1);
  });

  it('erlaubt: kein Hinweis, und das Einmal-Flag ist trotzdem gesetzt', async () => {
    const philipp = await openPhilipp('granted');
    await renderRouter(appDir, { initialUrl: '/partner' });

    expect(await screen.findByTestId('wir-anfeuern')).toBeOnTheScreen();
    expect(screen.queryByTestId('wir-mitteilungshinweis')).toBeNull();
    expect(currentReceived(philipp)).toMatchObject({ permissionHintPending: false });
  });
});

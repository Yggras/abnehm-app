/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import type * as React from 'react';

import { createTestClock } from '@abnehm/clock/testing';
import { Instant, TimeZone } from '@abnehm/contracts/base';
import { seedManifests } from '@abnehm/contracts/seeds';

import { hitArea } from '../design/testing/hit-area';
import { textScale } from '../design/tokens';
import type * as DeviceSession from '../session/device-session';
import { createOnboardingDevice, type OnboardingDevice } from './testing/harness';

// Anmeldung außerhalb des Onboardings (#140) mit dem echten `src/app`: der Anmeldebildschirm im Zustand
// `ohne_sitzung`, wenn auf dem Gerät schon ein Konto angemeldet war, und die erneute Anmeldung im Zustand
// `gesperrt` nach einem `401`. Das echte Auth-Modul (#97) spricht den Fake-Server an, der Fehler-Adapter
// aus #112 schaltet das Netz ab; die Sitzungs-Weiche folgt der Person in der echten Kontodatenbank.

const appDir = 'src/app';
jest.setTimeout(30_000);

let mockDevice: OnboardingDevice;
jest.mock('../session/use-session-gate', () => ({
  useSessionGate: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof React>('react');
    return useSyncExternalStore(mockDevice.gate.subscribe, mockDevice.gate.get);
  },
}));
jest.mock('../session/device-session', () => ({
  ...jest.requireActual<typeof DeviceSession>('../session/device-session'),
  deviceOnboarding: () => mockDevice.onboarding,
  deviceAccount: () => mockDevice.account,
  appClock: mockClock,
}));
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const mockClock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });
const clock = mockClock;
const anna = { email: 'anna@example.test', password: 'momo-insel-testpasswort', displayName: 'Anna' };
const user = userEvent.setup();

beforeEach(async () => {
  mockDevice = createOnboardingDevice(clock);
  await mockDevice.session.auth.checkSession();
});
afterEach(() => mockDevice.cleanup());

/** Philipp aus `solo` mit abgeschlossenem Onboarding; gibt die Zugangsdaten zurück. */
function addPhilipp() {
  return mockDevice.addSeededAccount(seedManifests['solo'], 'philipp-iphone');
}

/** Meldet ein Konto an, holt seinen Stand und meldet es auf dem Gerät wieder ab, wie nach „Abmelden“. */
async function signedInBefore(credentials: { email: string; password: string }) {
  await mockDevice.session.auth.signIn(credentials);
  await mockDevice.onboarding.setUpAccount();
  await mockDevice.session.revocations.forgetSession();
}

async function openApp(header: string) {
  await renderRouter(appDir, { initialUrl: '/' });
  return screen.findByRole('header', { name: header });
}

async function fill(label: string, value: string) {
  await user.type(screen.getByLabelText(label), value);
}

async function signIn(credentials: { email: string; password: string }) {
  await fill('E-Mail-Adresse', credentials.email);
  await fill('Passwort', credentials.password);
  await user.press(screen.getByRole('button', { name: 'Anmelden' }));
}

async function expectToday() {
  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(mockDevice.gate.get()).toBe('today');
}

describe('Erststart und erneuter Start ohne Sitzung', () => {
  it('beim allerersten Start beginnt das Onboarding bei Schritt 1, auch wenn das Konto anderswo existiert', async () => {
    addPhilipp();
    await mockDevice.addAccount(anna);

    expect(await openApp('Willkommen bei Gemeinsam leichter')).toBeOnTheScreen();
    expect(screen).toHavePathname('/sitzung');
    expect(screen.queryByRole('button', { name: 'Zurück' })).toBeNull();
  });

  it('war schon ein Konto angemeldet, zeigt die App den Anmeldebildschirm mit E-Mail und Passwort, ohne Fortschritt', async () => {
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);

    expect(await openApp('Anmelden')).toBeOnTheScreen();
    expect(screen).toHavePathname('/sitzung');
    expect(screen.getByLabelText('E-Mail-Adresse')).toBeOnTheScreen();
    expect(screen.getByLabelText('Passwort')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Anzeigename')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zurück' })).toBeNull();
  });

  it('„Neues Konto anlegen“ führt zu Schritt 1, und „Zurück“ dort wieder zum Anmeldebildschirm', async () => {
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);
    await openApp('Anmelden');

    await user.press(screen.getByRole('button', { name: 'Neues Konto anlegen' }));

    expect(await screen.findByRole('header', { name: 'Willkommen bei Gemeinsam leichter' })).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'Fortschritt der Einrichtung' })).toHaveAccessibilityValue({ text: 'Schritt 1 von 11' });
    await user.press(screen.getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByRole('header', { name: 'Anmelden' })).toBeOnTheScreen();
  });

  it('nach dem Abmelden über das Abmeldemodul erscheint der Anmeldebildschirm', async () => {
    await mockDevice.addAccount(anna);
    await mockDevice.session.auth.signIn(anna);
    await mockDevice.onboarding.setUpAccount();
    await openApp('Willkommen bei Gemeinsam leichter');
    expect(screen).toHavePathname('/onboarding');

    await act(async () => {
      expect(await mockDevice.account.logout.logout()).toEqual({ type: 'logged_out' });
    });

    expect(await screen.findByRole('header', { name: 'Anmelden' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/sitzung');
  });
});

describe('Anmeldung aus `ohne_sitzung`', () => {
  it('nach der Anmeldung übernimmt die Weiche: Einrichtung, danach „Heute“ bei abgeschlossenem Onboarding', async () => {
    // Vorher war Anna auf dem Gerät angemeldet; Philipps Kontodatenbank entsteht erst jetzt.
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);
    const philipp = addPhilipp();
    await openApp('Anmelden');
    const gates: unknown[] = [];
    const stop = mockDevice.gate.subscribe(() => gates.push(mockDevice.gate.get()));

    await signIn(philipp);

    await expectToday();
    stop();
    expect(gates).toEqual(['bootstrap_ausstehend', 'today']);
    expect(mockDevice.ownPerson()).toEqual(expect.objectContaining({ displayName: 'Philipp', onboardingStatus: 'abgeschlossen' }));
  });

  it('bei offenem Onboarding geht es ins Onboarding; ohne Bestätigung des Hinweises bei Schritt 1', async () => {
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);
    await openApp('Anmelden');

    await signIn(anna);

    expect(await screen.findByRole('header', { name: 'Willkommen bei Gemeinsam leichter' })).toBeOnTheScreen();
    await waitFor(() => expect(screen).toHavePathname('/onboarding'));
    expect(mockDevice.gate.get()).toBe('onboarding');
  });

  it('falsche E-Mail und falsches Passwort zeigen denselben Satz, der nichts über die Adresse verrät', async () => {
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);
    await openApp('Anmelden');

    await signIn({ email: 'niemand@example.test', password: anna.password });
    const unknownEmail = await screen.findByText('E-Mail-Adresse oder Passwort stimmen nicht.');
    expect(unknownEmail).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('E-Mail-Adresse'));
    await user.clear(screen.getByLabelText('Passwort'));
    await signIn({ email: anna.email, password: 'falsch-falsch-falsch' });

    expect(await screen.findByText('E-Mail-Adresse oder Passwort stimmen nicht.')).toBeOnTheScreen();
    expect(screen).toHavePathname('/sitzung');
    expect(mockDevice.gate.get()).toBe('ohne_sitzung');
  });

  it('ohne Netz: „Für dein Konto brauchst du kurz Internet“, und „Anmelden“ versucht es erneut', async () => {
    const philipp = addPhilipp();
    await signedInBefore(philipp);
    await openApp('Anmelden');
    mockDevice.faults.set({ transport: 'offline' });

    await signIn(philipp);

    expect(await screen.findByText('Für dein Konto brauchst du kurz Internet')).toBeOnTheScreen();
    mockDevice.faults.set({ transport: 'ok' });
    await user.press(screen.getByRole('button', { name: 'Anmelden' }));
    await expectToday();
  });
});

describe('Erneute Anmeldung nach `401` (`gesperrt`)', () => {
  /** Philipp ist angemeldet und auf „Heute“; dann lehnt der Server seine Sitzung ab. */
  async function lockedOut() {
    const philipp = addPhilipp();
    await mockDevice.session.auth.signIn(philipp);
    await mockDevice.onboarding.setUpAccount();
    await renderRouter(appDir, { initialUrl: '/' });
    await expectToday();

    await act(async () => {
      await mockDevice.revokeSession();
    });

    expect(await screen.findByRole('header', { name: 'Bitte melde dich erneut an' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/sitzung');
    expect(mockDevice.gate.get()).toBe('gesperrt');
    return philipp;
  }

  it('bietet die erneute Anmeldung an, ohne Daten des Kontos zu zeigen', async () => {
    await lockedOut();

    expect(screen.getByText(/Deine Sitzung ist abgelaufen/)).toBeOnTheScreen();
    expect(screen.getByLabelText('E-Mail-Adresse')).toBeOnTheScreen();
    expect(screen.getByLabelText('Passwort')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeOnTheScreen();
    expect(screen.queryByText(/Philipp/)).toBeNull();
    expect(mockDevice.ownPerson()).toBeUndefined();
  });

  it('dasselbe Konto: Die App öffnet seine erhaltene Kontodatenbank und kehrt zur Weiche zurück', async () => {
    const philipp = await lockedOut();
    const callsBefore = mockDevice.server.calls().length;

    await signIn(philipp);

    await expectToday();
    expect(mockDevice.ownPerson()).toEqual(expect.objectContaining({ displayName: 'Philipp', onboardingStatus: 'abgeschlossen' }));
    // Ohne Einrichtung und ohne neue Person: nur die Anmeldung selbst.
    expect(mockDevice.server.calls().slice(callsBefore)).toEqual(['POST /v1/auth/sign-in/email']);
  });

  it('ein anderes Konto sieht nie Daten des vorigen', async () => {
    await mockDevice.addAccount(anna);
    await lockedOut();

    await signIn(anna);

    expect(await screen.findByRole('header', { name: 'Willkommen bei Gemeinsam leichter' })).toBeOnTheScreen();
    await waitFor(() => expect(screen).toHavePathname('/onboarding'));
    expect(mockDevice.ownPerson()).toEqual(expect.objectContaining({ displayName: 'Anna' }));
    expect(screen.queryByText(/Philipp/)).toBeNull();
    expect(mockDevice.outbox()).toEqual([]);
  });

  it('falsche Zugangsdaten und fehlendes Netz zeigen dieselben Hinweise wie beim Anmelden', async () => {
    const philipp = await lockedOut();

    await signIn({ email: philipp.email, password: 'falsch-falsch-falsch' });
    expect(await screen.findByText('E-Mail-Adresse oder Passwort stimmen nicht.')).toBeOnTheScreen();

    mockDevice.faults.set({ transport: 'offline' });
    await user.press(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByText('Für dein Konto brauchst du kurz Internet')).toBeOnTheScreen();
    expect(mockDevice.gate.get()).toBe('gesperrt');
  });
});

describe('Zugänglichkeit', () => {
  async function expectAccessible() {
    const controls = screen.queryAllByRole('button');
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.map((control) => ({ name: control.props.accessibilityLabel as string, ...hitArea(control) })).filter(({ width, height }) => width < 48 || height < 48)).toEqual([]);
    for (const label of ['E-Mail-Adresse', 'Passwort']) expect(hitArea(screen.getByLabelText(label)).height).toBeGreaterThanOrEqual(48);
    // Wie im Komponentenkatalog: bis Faktor 2,0, enger nur die begrenzten Stile des Design-Systems.
    const limits = new Set<number>([textScale.max, ...Object.values(textScale.limit)]);
    for (const text of screen.queryAllByText(/[\s\S]*/, { includeHiddenElements: true })) {
      expect(text.props.allowFontScaling).not.toBe(false);
      expect(limits).toContain(text.props.maxFontSizeMultiplier);
    }
  }

  it('Anmeldebildschirm: deutsche Namen, 48-dp-Aktionen, Schrift bis Faktor 2,0', async () => {
    await mockDevice.addAccount(anna);
    await signedInBefore(anna);
    await openApp('Anmelden');
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Neues Konto anlegen' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Passwort anzeigen' })).toBeOnTheScreen();
    await expectAccessible();

    await signIn({ email: anna.email, password: 'falsch-falsch-falsch' });
    await screen.findByText('E-Mail-Adresse oder Passwort stimmen nicht.');
    await expectAccessible();
  });

  it('Sperrzustand: deutsche Namen, 48-dp-Aktionen, Schrift bis Faktor 2,0', async () => {
    const philipp = addPhilipp();
    await mockDevice.session.auth.signIn(philipp);
    await mockDevice.onboarding.setUpAccount();
    await mockDevice.revokeSession();

    expect(await openApp('Bitte melde dich erneut an')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeOnTheScreen();
    await expectAccessible();

    mockDevice.faults.set({ transport: 'offline' });
    await signIn(philipp);
    await screen.findByText('Für dein Konto brauchst du kurz Internet');
    await expectAccessible();
  });
});

afterAll(async () => {
  await act(async () => {});
});

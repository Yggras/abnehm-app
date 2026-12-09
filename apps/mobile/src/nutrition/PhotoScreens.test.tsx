/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, fireEvent, screen, userEvent, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import type * as React from 'react';
import { Dimensions, StyleSheet, type TextStyle, type View } from 'react-native';

import { EntityId, Instant, TimeZone } from '@abnehm/contracts/base';
import type { PhotoAnalysisErrorCode } from '@abnehm/contracts/nutrition';
import { seedClock, seedManifests } from '@abnehm/contracts/seeds';

import { testCapabilities } from '../build-capabilities';
import { textScale, type as typeTokens } from '../design';
import { hitArea } from '../design/testing/hit-area';
import { createLocalDatabases } from '../local-db/local-databases';
import { mealPhoto, nutritionEntry } from '../local-db/schema';
import { sqliteOf } from '../local-db/sqlite';
import { expoNotificationPort } from '../notifications/expo-port';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { createSyncRegistry, createSyncWriter } from '../sync';
import type { FakeNotificationPort } from '../test-capabilities/notifications';
import { seedLocalDatabase } from '../test-capabilities/seed/local-seed';
import { appNutrition, createNutrition, foodFavoriteEntity, mealPhotoEntity, nutritionEntryEntity, ownFoodEntity, type PhotoAnalysisOutcome } from '.';
import { fakePhotoAnalysis, fakePhotoAnalysisResult, fakePhotoDraftId, type FakePhotoAnalysis } from './testing/fake-photo-analysis';
import type * as TestCatalogModule from './testing/test-catalog';
import { withoutNetwork } from './testing/without-network';

// Nachweis für #163 am gerenderten Bildschirm: „Foto aufnehmen“ im Hinzufügen-Bildschirm mit dem echten Verzeichnis
// `src/app`, dem echten Ernährungsmodul über einer mit `solo` geseedeten SQLite-Datei und dem Fake der Fotoanalyse.
// Die Kamera ist eine Attrappe von expo-camera mit steuerbarer Freigabe und Aufnahme; das echte Kamerabild und das
// Verkleinern prüft der Gerätelauf. Geprüft werden Skelett-Ansicht, Fotoentwurf mit Umbenennen, Menge, Löschen,
// Ergänzen, Ersetzen und Live-Summen, „Mahlzeit hinzufügen“, „Verwerfen“, jeder Fehlertext, „Braucht Internet“,
// deutsche zugängliche Namen, 48 dp und Schriftfaktor 2,0.

jest.setTimeout(30_000);
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));
jest.mock('../session/use-session-gate', () => jest.requireActual('../session/testing/test-gate'));
jest.mock('expo-sqlite', () => {
  const { createContext, createElement, useContext } = jest.requireActual<typeof React>('react');
  const { openTestCatalog } = jest.requireActual<typeof TestCatalogModule>('./testing/test-catalog');
  const catalog = openTestCatalog();
  const context = createContext<unknown>(null);
  return {
    openDatabaseSync: () => ({ getAllSync: () => [{ version: 'test-1' }], closeSync: () => {} }),
    SQLiteProvider: ({ children }: { children: React.ReactNode }) => createElement(context.Provider, { value: { getAllSync: catalog.database.all } }, children),
    useSQLiteContext: () => useContext(context),
  };
});

/** Zustand der Kamera-Attrappe: Freigabe, Antwort im Systemdialog, Bereitschaft und Aufnahmen. */
const mockCamera = {
  status: 'undetermined' as 'undetermined' | 'granted' | 'denied',
  canAskAgain: true,
  answer: 'granted' as 'granted' | 'denied',
  requests: 0,
  taken: 0,
  failTake: false,
};
jest.mock('expo-camera', () => {
  const { createElement, useEffect, useImperativeHandle, useState } = jest.requireActual<typeof React>('react');
  const { View: MockView } = jest.requireActual<{ View: typeof View }>('react-native');
  const response = () => ({ status: mockCamera.status, granted: mockCamera.status === 'granted', canAskAgain: mockCamera.canAskAgain, expires: 'never' });
  return {
    useCameraPermissions() {
      const [permission, setPermission] = useState(response);
      const request = async () => {
        mockCamera.requests += 1;
        mockCamera.status = mockCamera.answer;
        mockCamera.canAskAgain = mockCamera.answer === 'granted';
        setPermission(response());
        return response();
      };
      return [permission, request];
    },
    CameraView(props: { ref?: React.Ref<unknown>; onCameraReady?: () => void; accessibilityLabel?: string }) {
      useImperativeHandle(props.ref, () => ({
        async takePictureAsync() {
          mockCamera.taken += 1;
          if (mockCamera.failTake) throw new Error('Kamera nicht bereit');
          return { uri: 'file:///cache/Camera/teller.jpg', width: 4032, height: 3024, format: 'jpg' };
        },
      }));
      // eslint-disable-next-line react-hooks/exhaustive-deps -- wie die echte Kamera: einmal bereit nach dem Einhängen
      useEffect(() => props.onCameraReady?.(), []);
      return createElement(MockView, { testID: 'kamera', accessible: true, accessibilityLabel: props.accessibilityLabel });
    },
  };
});

/** Dateien der Attrappe von expo-file-system: das Testfoto der Testfähigkeiten landet hier statt im Cache. */
const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    uri: string;
    constructor(directory: { uri: string }, name: string) {
      this.uri = `${directory.uri}${name}`;
    }
    create() {
      mockFiles.set(this.uri, '');
    }
    async write(content: string) {
      mockFiles.set(this.uri, content);
    }
  },
}));

const appDir = 'src/app';
const user = userEvent.setup();
const cleanups: (() => void)[] = [];
beforeEach(() => Object.assign(mockCamera, { status: 'undetermined', canAskAgain: true, answer: 'granted', requests: 0, taken: 0, failTake: false }));
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const settingsOpened = () => (expoNotificationPort as FakeNotificationPort).settingsOpened();

let ids = 0;

/** Hinzufügen-Bildschirm des Abendessens über `solo`, mit dem Fake der Fotoanalyse und bekanntem Netzstand. */
async function openCapture({ analysis = fakePhotoAnalysis(), online = true }: { analysis?: FakePhotoAnalysis; online?: boolean | null } = {}) {
  const clock = testCapabilities!.clock;
  clock.fix({ instant: Instant.parse(seedClock.instant), timeZone: TimeZone.parse(seedClock.timeZone) });
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  const database = await databases.open('konto_a');
  seedLocalDatabase(database, seedManifests.solo, 'philipp-iphone');
  const newId = () => EntityId.parse(`10000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`);
  const nutrition = createNutrition({ ...withoutNetwork,
    database, clock, newId,
    writer: createSyncWriter({ registry: createSyncRegistry([nutritionEntryEntity, ownFoodEntity, foodFavoriteEntity, mealPhotoEntity]), clock, newId }),
    persistence: { reevaluateDailyGoals() {} },
    observeOnline: (listener) => {
      if (online !== null) listener(online);
      return () => {};
    },
    photoAnalysis: analysis,
  });
  const release = appNutrition.opened(nutrition);
  cleanups.push(() => {
    release();
    databases.lock();
    files.remove();
    clock.release();
  });
  await renderRouter(appDir, { initialUrl: '/capture/food?meal=abendessen&localDate=2026-10-14' });
  await screen.findByTestId('platz-foto');
  const dinner = () => database.read((tx) => sqliteOf(tx).select().from(nutritionEntry).all()).filter((row) => row.meal === 'abendessen' && row.deletedAt === null);
  return {
    analysis,
    nutrition,
    dinner,
    photos: () => database.read((tx) => sqliteOf(tx).select().from(mealPhoto).all()),
  };
}

const takePhoto = async () => {
  await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));
  await user.press(await screen.findByRole('button', { name: 'Auslösen' }));
};

/** Bis der Fotoentwurf steht. */
async function openDraft(options?: Parameters<typeof openCapture>[0]) {
  const opened = await openCapture(options);
  await takePhoto();
  await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen');
  return opened;
}

const row = (name: RegExp | string) => screen.getByRole('button', { name });
const sheet = () => screen.getByTestId('sheet');
const total = () => screen.getByTestId('fotoentwurf-summe');
const footer = () => screen.getByTestId('screen-footer');
const scroll = () => screen.getByTestId('screen-scroll');

describe('KI-Foto: Aufnahme und Analyse (#163)', () => {
  it('„Foto aufnehmen“ öffnet direkt die Kamera, fragt die Freigabe einmal und zeigt während der Analyse ein Skelett ohne Momo', async () => {
    const analysis = fakePhotoAnalysis();
    const release = analysis.hold();
    await openCapture({ analysis });

    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));
    expect(await screen.findByLabelText('Kamerabild für das Foto')).toBeOnTheScreen();
    expect(mockCamera.requests).toBe(1);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Auslösen' }));
    expect(await screen.findByLabelText('Foto wird analysiert')).toBeOnTheScreen();
    expect(screen.queryByTestId(/momo/i)).not.toBeOnTheScreen();
    expect(analysis.analyzed).toEqual([{ uri: 'file:///cache/Camera/teller.jpg', width: 4032, height: 3024 }]);

    await act(async () => release());
    expect(await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen')).toBeOnTheScreen();
    expect(mockCamera.taken).toBe(1);
  });

  it('eine erteilte Freigabe fragt nicht noch einmal', async () => {
    mockCamera.status = 'granted';
    await openCapture();
    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));
    expect(await screen.findByRole('button', { name: 'Auslösen' })).toBeOnTheScreen();
    expect(mockCamera.requests).toBe(0);
  });

  it('abgelehnte Freigabe: kein Kamerabild, dafür der Weg zu den Systemeinstellungen', async () => {
    mockCamera.answer = 'denied';
    await openCapture();
    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));

    expect(await screen.findByText('Die Kamera ist für die App ausgeschaltet. Erlaube sie in den Einstellungen oder such das Essen.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Kamerabild für das Foto')).not.toBeOnTheScreen();
    const before = settingsOpened();
    await user.press(screen.getByRole('button', { name: 'Einstellungen öffnen' }));
    expect(settingsOpened()).toBe(before + 1);

    await user.press(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByTestId('platz-foto')).toBeOnTheScreen();
  });

  it('ohne Netz ist „Foto aufnehmen“ deaktiviert, mit dem Grund und dem Weg zu Suche und eigenem Lebensmittel', async () => {
    const { analysis } = await openCapture({ online: false });
    const photo = screen.getByRole('button', { name: /^Foto aufnehmen/ });

    expect(photo).toBeDisabled();
    expect(within(screen.getByTestId('platz-foto')).getByText('Braucht Internet. Such das Essen oder leg es selbst an.')).toBeOnTheScreen();
    await user.press(photo);
    expect(screen.queryByLabelText('Kamerabild für das Foto')).not.toBeOnTheScreen();
    expect(analysis.analyzed).toEqual([]);
    expect(screen.getByLabelText('Lebensmittel suchen')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Eigenes Lebensmittel anlegen' })).toBeOnTheScreen();
  });

  it('in Test-Artefakten ersetzt ein per Link hinterlegtes Testfoto die Kamera, ohne Freigabe', async () => {
    const { analysis } = await openCapture();
    testCapabilities!.redirectSystemPath('abnehmapp-dev://foto?aufnahme=testbild');
    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));

    expect(await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen')).toBeOnTheScreen();
    expect(analysis.analyzed).toEqual([{ uri: 'file:///cache/testfoto_aufnahme-1.jpg', width: 1600, height: 1200 }]);
    expect(mockFiles.get('file:///cache/testfoto_aufnahme-1.jpg')).toMatch(/^\/9j\//);
    expect(mockCamera.requests).toBe(0);
    expect(mockCamera.taken).toBe(0);

    // Höchstens einmal: Das nächste Foto kommt wieder aus der Kamera.
    await user.press(screen.getByRole('button', { name: 'Verwerfen' }));
    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));
    expect(await screen.findByRole('button', { name: 'Auslösen' })).toBeOnTheScreen();
  });

  it('solange der Netzstand unbekannt ist, bleibt „Foto aufnehmen“ bedienbar', async () => {
    await openCapture({ online: null });
    expect(screen.getByRole('button', { name: 'Foto aufnehmen' })).not.toBeDisabled();
  });
});

describe('KI-Foto: Fehlertexte mit Lösungsweg (#163)', () => {
  const cases: readonly (readonly [string, PhotoAnalysisOutcome, string, 'problem' | 'neutral'])[] = [
    ['photo_invalid_image', { type: 'rejected', code: 'photo_invalid_image' }, 'Das Foto ließ sich nicht verarbeiten. Nimm es noch einmal auf oder such das Essen.', 'problem'],
    ['photo_no_food_detected', { type: 'rejected', code: 'photo_no_food_detected' }, 'Auf dem Foto ist kein Essen zu erkennen. Fotografier den Teller von oben oder such das Essen.', 'neutral'],
    ['photo_analysis_failed', { type: 'rejected', code: 'photo_analysis_failed' }, 'Die Analyse hat nicht geklappt. Nimm ein neues Foto auf oder such das Essen.', 'problem'],
    [
      'photo_analysis_limit_reached',
      { type: 'rejected', code: 'photo_analysis_limit_reached' },
      // Tageslimit oder noch laufende Analyse: derselbe Code des Servers.
      'Gerade läuft noch eine Analyse, oder für heute sind alle verbraucht. Versuch es gleich noch einmal, sonst morgen; bis dahin such das Essen oder leg es selbst an.',
      'neutral',
    ],
    [
      'photo_analysis_unavailable',
      { type: 'rejected', code: 'photo_analysis_unavailable' },
      'Die Analyse ist gerade nicht erreichbar. Versuch es gleich mit einem neuen Foto oder such das Essen.',
      'problem',
    ],
    ['offline', { type: 'offline' }, 'Braucht Internet. Such das Essen oder leg es selbst an.', 'neutral'],
    ['failed', { type: 'failed' }, 'Das hat nicht geklappt. Nimm ein neues Foto auf oder such das Essen.', 'problem'],
  ];

  it.each(cases)('%s zeigt einen deutschen Text mit Lösungsweg', async (_, outcome, text, tone) => {
    const analysis = fakePhotoAnalysis();
    analysis.respond(outcome);
    await openCapture({ analysis });
    await takePhoto();

    const notice = await screen.findByTestId(`hinweis-${tone}`);
    expect(within(notice).getByText(text)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Lebensmittel suchen' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Eigenes Lebensmittel anlegen' })).toBeOnTheScreen();
  });

  it('jeder Fehlercode der Analyse hat einen Text', () => {
    const codes: readonly PhotoAnalysisErrorCode[] = ['photo_invalid_image', 'photo_no_food_detected', 'photo_analysis_failed', 'photo_analysis_limit_reached', 'photo_analysis_unavailable'];
    expect(cases.map(([key]) => key)).toEqual(expect.arrayContaining([...codes]));
  });

  it('die Lösungswege führen zu neuem Foto, Suche und eigenem Lebensmittel', async () => {
    const analysis = fakePhotoAnalysis();
    const failed = { type: 'rejected', code: 'photo_analysis_failed' } as const;
    analysis.respond(failed, failed, failed);
    await openCapture({ analysis });
    await takePhoto();

    await user.press(await screen.findByRole('button', { name: 'Neues Foto aufnehmen' }));
    await user.press(await screen.findByRole('button', { name: 'Auslösen' }));
    expect(analysis.analyzed).toHaveLength(2);

    await user.press(await screen.findByRole('button', { name: 'Lebensmittel suchen' }));
    expect(screen.getByTestId('platz-foto')).toBeOnTheScreen();

    await takePhoto();
    await user.press(await screen.findByRole('button', { name: 'Eigenes Lebensmittel anlegen' }));
    expect(await screen.findByRole('header', { name: 'Eigenes Lebensmittel anlegen' })).toBeOnTheScreen();
  });

  it('ein abgelaufener Entwurf wird ohne Foto gespeichert und sagt das (photo_draft_expired)', async () => {
    const analysis = fakePhotoAnalysis();
    analysis.respond({ type: 'ok', value: { ...fakePhotoAnalysisResult, expiresAt: Instant.parse('2026-10-14T11:59:00.000Z') } });
    await openDraft({ analysis });

    expect(within(screen.getByTestId('hinweis-neutral')).getByText('Der Entwurf ist abgelaufen. Die Mahlzeit wird ohne Foto gespeichert.')).toBeOnTheScreen();
  });

  it('scheitert die Aufnahme selbst, zeigt die Kamera einen Lösungsweg', async () => {
    mockCamera.failTake = true;
    const { analysis } = await openCapture();
    await takePhoto();

    expect(await screen.findByText('Das Foto ließ sich nicht aufnehmen. Versuch es noch einmal oder such das Essen.')).toBeOnTheScreen();
    expect(analysis.analyzed).toEqual([]);
  });
});

describe('KI-Foto: Fotoentwurf (#163)', () => {
  it('zeigt den Hinweis ohne Konfidenzwerte, die Bestandteile mit Name, Menge und kcal und die Gesamtsumme', async () => {
    await openDraft();

    expect(row('Abendessen: Bratkartoffeln, 180 g, 270 kcal, KI-Schätzung')).toBeOnTheScreen();
    expect(row('Abendessen: Spiegelei, 60 g, 110 kcal, KI-Schätzung')).toBeOnTheScreen();
    expect(row('Abendessen: Apfelschorle, 330 ml, 83 kcal, KI-Schätzung')).toBeOnTheScreen();
    expect(within(total()).getByText('463 kcal')).toBeOnTheScreen();
    expect(within(total()).getByText('Eiweiß 12 g · Kohlenhydrate 52 g · Fett 22 g')).toBeOnTheScreen();
    expect(screen.queryByText(/%|Konfidenz|sicher/)).not.toBeOnTheScreen();
  });

  it('Menge ändern skaliert linear, die Summe rechnet sofort neu', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Bratkartoffeln/));

    await user.clear(within(sheet()).getByLabelText('Menge'));
    await user.type(within(sheet()).getByLabelText('Menge'), '270');
    expect(within(sheet()).getByText('405 kcal')).toBeOnTheScreen();
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));

    expect(row('Abendessen: Bratkartoffeln, 270 g, 405 kcal, KI-Schätzung')).toBeOnTheScreen();
    expect(within(total()).getByText('598 kcal')).toBeOnTheScreen();
  });

  it('eine ungültige Menge bleibt mit Lösungsweg stehen', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Spiegelei/));
    await user.clear(within(sheet()).getByLabelText('Menge'));
    await user.type(within(sheet()).getByLabelText('Menge'), '6000');
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));

    const tooMuch = 'Höchstens 5.000 g je Eintrag. Teile größere Mengen auf mehrere Einträge auf.';
    expect(within(sheet()).getByText(tooMuch, { includeHiddenElements: true })).toBeOnTheScreen();
    expect(within(sheet()).getByLabelText('Menge')).toHaveProp('accessibilityHint', `Fehler: ${tooMuch}`);
    expect(row('Abendessen: Spiegelei, 60 g, 110 kcal, KI-Schätzung')).toBeOnTheScreen();
  });

  it('umbenennen ändert den Namen; ein leerer Name bleibt mit Lösungsweg stehen', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Apfelschorle/));

    await user.clear(within(sheet()).getByLabelText('Name'));
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));
    expect(within(sheet()).getByLabelText('Name')).toHaveProp('accessibilityHint', 'Fehler: Gib einen Namen ein, etwa „Apfelschorle“.');

    await user.type(within(sheet()).getByLabelText('Name'), 'Apfelsaftschorle');
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));
    expect(row('Abendessen: Apfelsaftschorle, 330 ml, 83 kcal, KI-Schätzung')).toBeOnTheScreen();
    expect(within(total()).getByText('463 kcal')).toBeOnTheScreen();
  });

  it('löschen nimmt den Bestandteil heraus; ohne Bestandteile gibt es nur „Bestandteil hinzufügen“ und „Verwerfen“', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Spiegelei/));
    await user.press(within(sheet()).getByRole('button', { name: 'Löschen' }));

    expect(screen.queryByRole('button', { name: /^Abendessen: Spiegelei/ })).not.toBeOnTheScreen();
    expect(within(total()).getByText('353 kcal')).toBeOnTheScreen();

    for (const name of [/^Abendessen: Bratkartoffeln/, /^Abendessen: Apfelschorle/]) {
      await user.press(row(name));
      await user.press(within(sheet()).getByRole('button', { name: 'Löschen' }));
    }
    expect(screen.getByText('Kein Bestandteil mehr. Füg einen hinzu oder verwirf den Entwurf.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Mahlzeit hinzufügen' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Bestandteil hinzufügen' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Verwerfen' })).toBeOnTheScreen();
  });

  it('ersetzen übernimmt die geschätzte Menge bei passender Einheit, sonst die Vorbelegung des Suchergebnisses', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Spiegelei/));
    await user.press(within(sheet()).getByRole('button', { name: 'Durch Suchergebnis ersetzen' }));

    expect(await screen.findByRole('header', { name: 'Spiegelei ersetzen' })).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Lebensmittel suchen'), 'Granatapfel');
    await user.press(screen.getByRole('button', { name: 'Granatapfel roh, 79 kcal je 100 g, BLS' }));
    // Zurück im Entwurf, der ersetzte Bestandteil zur Prüfung geöffnet: 60 g bleiben.
    expect(within(sheet()).getByLabelText('Menge').props.value).toBe('60');
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));
    expect(row('Abendessen: Granatapfel roh, 60 g, 47 kcal')).toBeOnTheScreen();
    expect(within(total()).getByText('400 kcal')).toBeOnTheScreen();

    await user.press(row(/^Abendessen: Apfelschorle/));
    await user.press(within(sheet()).getByRole('button', { name: 'Durch Suchergebnis ersetzen' }));
    await user.type(await screen.findByLabelText('Lebensmittel suchen'), 'Apfelsaft');
    await user.press(screen.getByRole('button', { name: 'Apfelsaft, 44 kcal je 100 g, BLS' }));
    // Apfelschorle in ml, der Apfelsaft des BLS in g: Es gilt die Vorbelegung, 100 g.
    expect(within(sheet()).getByLabelText('Menge').props.value).toBe('100');
  });

  it('„Bestandteil hinzufügen“ öffnet die Suche und ergänzt das Ergebnis mit vorbelegter Menge', async () => {
    await openDraft();
    await user.press(screen.getByRole('button', { name: 'Bestandteil hinzufügen' }));

    expect(await screen.findByRole('header', { name: 'Bestandteil hinzufügen' })).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Lebensmittel suchen'), 'Haferflocken');
    await user.press(screen.getByRole('button', { name: 'Hafer Flocken, 348 kcal je 100 g, BLS' }));
    // Vorbelegt ist die letzte Menge aus den eigenen Einträgen (`solo`: 60 g zum Frühstück).
    expect(within(sheet()).getByLabelText('Menge').props.value).toBe('60');
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));

    expect(row('Abendessen: Hafer Flocken, 60 g, 209 kcal')).toBeOnTheScreen();
    expect(within(total()).getByText('671 kcal')).toBeOnTheScreen();
  });

  it('„Zurück“ aus der Suche kehrt ohne Änderung zum Entwurf zurück', async () => {
    await openDraft();
    await user.press(screen.getByRole('button', { name: 'Bestandteil hinzufügen' }));
    await user.press(await screen.findByRole('button', { name: 'Zurück zum Entwurf' }));
    expect(within(total()).getByText('463 kcal')).toBeOnTheScreen();
  });

  it('„Mahlzeit hinzufügen“ bestätigt über confirmPhotoDraft und kehrt mit Meldung zum Protokoll zurück', async () => {
    const { dinner, photos } = await openDraft();
    await user.press(row(/^Abendessen: Spiegelei/));
    await user.press(within(sheet()).getByRole('button', { name: 'Durch Suchergebnis ersetzen' }));
    await user.type(await screen.findByLabelText('Lebensmittel suchen'), 'Granatapfel');
    await user.press(screen.getByRole('button', { name: 'Granatapfel roh, 79 kcal je 100 g, BLS' }));
    await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));

    await user.press(screen.getByRole('button', { name: 'Mahlzeit hinzufügen' }));

    expect(screen).toHavePathname('/log');
    expect(screen.getByText('400 kcal zum Abendessen hinzugefügt')).toBeOnTheScreen();
    const [photo] = photos();
    expect(photo).toMatchObject({ imageKey: `entwurf:${fakePhotoDraftId}`, sharedWithPartner: true });
    expect(dinner().map(({ snapshotName: name, captureMethod, snapshotSource: source, foodRefType, foodRefKey, mealPhotoId, localDate }) => ({ name, captureMethod, source, foodRefType, foodRefKey, mealPhotoId, localDate }))).toEqual([
      { name: 'Bratkartoffeln', captureMethod: 'foto', source: 'ki', foodRefType: null, foodRefKey: null, mealPhotoId: photo!.id, localDate: '2026-10-14' },
      { name: 'Granatapfel roh', captureMethod: 'foto', source: 'bls', foodRefType: 'bls', foodRefKey: 'F506100', mealPhotoId: photo!.id, localDate: '2026-10-14' },
      { name: 'Apfelschorle', captureMethod: 'foto', source: 'ki', foodRefType: null, foodRefKey: null, mealPhotoId: photo!.id, localDate: '2026-10-14' },
    ]);
  });

  it('„Verwerfen“ bittet den Server, den Entwurf zu löschen, und hinterlässt keinen Eintrag', async () => {
    const { analysis, dinner, photos } = await openDraft();
    await user.press(screen.getByRole('button', { name: 'Verwerfen' }));

    expect(analysis.discarded).toEqual([fakePhotoDraftId]);
    expect(dinner()).toEqual([]);
    expect(photos()).toEqual([]);
    expect(screen.getByTestId('platz-foto')).toBeOnTheScreen();
  });

  it('wer den Bildschirm mit offenem Entwurf schließt, verwirft ihn ebenfalls; nach dem Bestätigen nicht', async () => {
    const first = await openDraft();
    await user.press(screen.getByRole('button', { name: 'Mahlzeit hinzufügen' }));
    expect(first.analysis.discarded).toEqual([]);

    const second = fakePhotoAnalysis();
    await openDraft({ analysis: second });
    await user.press(screen.getByRole('button', { name: 'Fertig' }));
    expect(second.discarded).toEqual([fakePhotoDraftId]);
  });
});

describe('KI-Foto: Summe und Hauptaktion im Fußbereich (#350)', () => {
  /** Ein Entwurf mit so vielen Bestandteilen, je 100 g mit 100 kcal. */
  const draftWith = (count: number) => {
    const analysis = fakePhotoAnalysis();
    analysis.respond({
      type: 'ok',
      value: {
        ...fakePhotoAnalysisResult,
        components: Array.from({ length: count }, (_, index) => ({
          name: `Bestandteil ${index + 1}`, baseUnit: 'g' as const, baseAmount: 100_000, milliKcal: 100_000, proteinMg: 1_000, carbsMg: 10_000, fatMg: 1_000,
        })),
      },
    });
    return analysis;
  };

  it('auch mit 15 Bestandteilen stehen Summe und „Mahlzeit hinzufügen“ fest unter der scrollenden Liste', async () => {
    await openDraft({ analysis: draftWith(15) });

    expect(within(footer()).getByTestId('fotoentwurf-summe')).toBe(total());
    expect(within(total()).getByText('1.500 kcal')).toBeOnTheScreen();
    expect(within(total()).getByText('Eiweiß 15 g · Kohlenhydrate 150 g · Fett 15 g')).toBeOnTheScreen();
    expect(total()).toHaveProp('accessibilityLabel', 'Gesamt: 1.500 kcal, Eiweiß 15 g · Kohlenhydrate 150 g · Fett 15 g');
    expect(within(footer()).getByRole('button', { name: 'Mahlzeit hinzufügen' })).toBeOnTheScreen();
    // Die Liste und die übrigen Aktionen scrollen darüber.
    expect(within(scroll()).getAllByRole('button', { name: /^Abendessen: Bestandteil \d+, 100 g, 100 kcal/ })).toHaveLength(15);
    expect(within(scroll()).queryByTestId('fotoentwurf-summe')).not.toBeOnTheScreen();
    expect(within(scroll()).queryByRole('button', { name: 'Mahlzeit hinzufügen' })).not.toBeOnTheScreen();
    for (const name of ['Bestandteil hinzufügen', 'Verwerfen']) {
      expect(within(scroll()).getByRole('button', { name })).toBeOnTheScreen();
      expect(within(footer()).queryByRole('button', { name })).not.toBeOnTheScreen();
    }
  });

  it('der Fußbereich gilt nur für den Entwurf: nicht in den Plätzen und der Suche; ohne Bestandteile nur mit der Summe', async () => {
    await openCapture();
    expect(screen.queryByTestId('screen-footer')).not.toBeOnTheScreen();

    await takePhoto();
    await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen');
    expect(footer()).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Bestandteil hinzufügen' }));
    await screen.findByRole('header', { name: 'Bestandteil hinzufügen' });
    expect(screen.queryByTestId('screen-footer')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Zurück zum Entwurf' }));
    expect(within(footer()).getByText('463 kcal')).toBeOnTheScreen();

    for (const name of [/^Abendessen: Bratkartoffeln/, /^Abendessen: Spiegelei/, /^Abendessen: Apfelschorle/]) {
      await user.press(row(name));
      await user.press(within(sheet()).getByRole('button', { name: 'Löschen' }));
    }
    expect(within(footer()).getByText('0 kcal')).toBeOnTheScreen();
    expect(within(footer()).queryByRole('button')).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(screen.getByTestId('platz-foto')).toBeOnTheScreen();
    expect(screen.queryByTestId('screen-footer')).not.toBeOnTheScreen();
  });

  it('eine Meldung steht über dem Fußbereich und verdeckt die Hauptaktion nicht', async () => {
    const { nutrition } = await openDraft();
    // Der Jest-Renderer misst kein Layout: Die Höhe des Fußbereichs meldet der Test selbst, und geprüft wird der
    // Abstand des Meldungsplatzes. Dass Meldung und Fußbereich sich auf dem Gerät nicht überdecken, zeigt das Bild.
    fireEvent(footer(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: 132 } } });
    jest.spyOn(nutrition, 'confirmPhotoDraft').mockImplementationOnce(() => {
      throw new Error('Datenbank gesperrt');
    });
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    await user.press(within(footer()).getByRole('button', { name: 'Mahlzeit hinzufügen' }));

    expect(error).toHaveBeenCalledWith(new Error('Datenbank gesperrt'));
    error.mockRestore();
    const slot = screen.getByTestId('message-slot');
    expect(within(slot).getByText(/nicht geklappt/)).toBeOnTheScreen();
    // Ohne sicheren Bereich im Test: space-4 über dem Fußbereich.
    expect(StyleSheet.flatten(slot.parent!.props.style)).toMatchObject({ bottom: 16 + 132 });
  });
});

describe('KI-Foto: Einheiten-Chips nur mit Wahl (#350)', () => {
  it('ein KI-Bestandteil kennt nur g bzw. ml und zeigt keine Chips; ein Ersatz mit Portion bietet die Wahl', async () => {
    await openDraft();
    await user.press(row(/^Abendessen: Bratkartoffeln/));
    expect(within(sheet()).getByLabelText('Menge')).toHaveDisplayValue('180');
    expect(within(sheet()).getByText('g')).toBeOnTheScreen();
    expect(within(sheet()).queryByTestId('einheiten')).not.toBeOnTheScreen();
    expect(within(sheet()).queryAllByRole('radio')).toEqual([]);

    await user.press(within(sheet()).getByRole('button', { name: 'Durch Suchergebnis ersetzen' }));
    await user.type(await screen.findByLabelText('Lebensmittel suchen'), 'Bircher');
    await user.press(screen.getByRole('button', { name: 'Bircher-Müsli, selbst gemacht, 150 kcal je 100 g, Favorit' }));

    expect(within(within(sheet()).getByTestId('einheiten')).getAllByRole('radio').map((chip) => chip.props.accessibilityLabel)).toEqual(['g', '1 Glas']);
    await user.press(within(sheet()).getByRole('radio', { name: '1 Glas' }));
    expect(within(sheet()).getByText('375 kcal')).toBeOnTheScreen();
  });
});

describe('KI-Foto: Zugänglichkeit (#163)', () => {
  const fits = (name: string | RegExp, within_ = screen) => {
    const area = hitArea(within_.getByRole('button', { name }));
    expect({ name: String(name), fits: area.width >= 48 && area.height >= 48 }).toEqual({ name: String(name), fits: true });
  };

  it('Aktionen haben mindestens 48 × 48 dp', async () => {
    await openCapture();
    fits('Foto aufnehmen');
    await user.press(screen.getByRole('button', { name: 'Foto aufnehmen' }));
    await screen.findByRole('button', { name: 'Auslösen' });
    fits('Auslösen');
    fits('Abbrechen');
    await user.press(screen.getByRole('button', { name: 'Auslösen' }));
    await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen');
    fits(/^Abendessen: Bratkartoffeln/);
    fits('Bestandteil hinzufügen');
    fits('Mahlzeit hinzufügen');
    fits('Verwerfen');
    await user.press(row(/^Abendessen: Bratkartoffeln/));
    for (const name of ['Übernehmen', 'Durch Suchergebnis ersetzen', 'Löschen', 'Schließen']) {
      const area = hitArea(within(sheet()).getByRole('button', { name }));
      expect({ name, fits: area.width >= 48 && area.height >= 48 }).toEqual({ name, fits: true });
    }
  });

  describe('Schriftfaktor 2,0', () => {
    const initial = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
    beforeEach(() => Dimensions.set({ window: { ...initial.window, fontScale: 2 }, screen: { ...initial.screen, fontScale: 2 } }));
    afterEach(() => Dimensions.set(initial));

    it('Texte von Kamera, Skelett und Entwurf wachsen mit und bleiben bedienbar', async () => {
      const analysis = fakePhotoAnalysis();
      const release = analysis.hold();
      await openCapture({ analysis });
      await takePhoto();
      await screen.findByLabelText('Foto wird analysiert');
      await act(async () => release());
      await screen.findByText('KI-Schätzung – bitte Mengen und Zutaten prüfen');
      await user.press(row(/^Abendessen: Bratkartoffeln/));

      const limits = Object.entries(textScale.limit).map(([token, limit]) => [typeTokens[token as keyof typeof textScale.limit].fontSize, limit] as const);
      for (const text of screen.queryAllByText(/[\s\S]+/, { includeHiddenElements: true })) {
        const { fontSize } = StyleSheet.flatten(text.props.style as TextStyle) ?? {};
        expect(text.props.allowFontScaling).not.toBe(false);
        expect(text.props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(limits.find(([size]) => size === fontSize)?.[1] ?? textScale.max);
      }
      await user.press(within(sheet()).getByRole('button', { name: 'Übernehmen' }));
      await user.press(screen.getByRole('button', { name: 'Mahlzeit hinzufügen' }));
      expect(screen).toHavePathname('/log');
    });
  });
});

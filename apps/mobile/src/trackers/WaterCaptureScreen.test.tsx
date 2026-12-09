import { act, fireEvent, screen, userEvent, within } from '@testing-library/react-native';
import { router, Slot } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions, StyleSheet, type TextStyle } from 'react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, type BausteinKey, type Weekday } from '@abnehm/contracts/base';
import type { PlanReader } from '@abnehm/contracts/ports';

import { fakePlanReader, type FakeGoalVersion, type FakeWeeklyPlanVersion } from '../area-ports/testing/fakes';
import { ClockProvider } from '../clock/clock-context';
import { textScale, type as typeTokens } from '../design';
import { hitArea } from '../design/testing/hit-area';
import { routeScreen } from '../navigation';
import { MessageHostProvider } from '../shell/MessageHost';
import { appTrackers, appWaterDays } from './app-trackers';
import { berlin, createTrackerWorld, noon, philipp, type TrackerWorld } from './testing/tracker-world';
import { WaterCaptureScreen } from './WaterCaptureScreen';

// Nachweis für #172 am gerenderten Bildschirm: der Wasser-Detailbildschirm `capture.water` mit dem echten
// Tracker-Modul über einer echten SQLite-Datei und dem `PlanReader`-Fake aus #104. Heute ist Mittwoch, der
// 14.10.2026, 12:00 in Berlin; das Wasserziel ist 1500 ml.

jest.mock('../design/native/DateTimePicker', () => jest.requireActual('../design/testing/text-date-time-picker'));
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const goal: FakeGoalVersion = {
  id: EntityId.parse('6a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c31'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-09-01'),
  calorieBudgetMilliKcal: 1_800_000,
  lowerBoundMilliKcal: 1_500_000,
  maintenanceReason: null,
  pace: 'entspannt',
  goalWeightG: 75_000,
  waterTargetMl: 1500,
  weeklySportTargetMinutes: 150,
};
const weekdays: Weekday[] = ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag'];
const weeklyPlan: FakeWeeklyPlanVersion = {
  id: EntityId.parse('6a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c32'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-09-01'),
  days: Object.fromEntries(weekdays.map((weekday) => [weekday, ['wasserziel', 'sporteinheit'] as BausteinKey[]])) as FakeWeeklyPlanVersion['days'],
};

const user = userEvent.setup();
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Heute 250 ml um 07:30 und 500 ml um 11:00, gestern 750 ml um 21:00. */
const drinks: readonly (readonly [ml: number, loggedAt: string])[] = [
  [250, '2026-10-14T05:30:00.000Z'],
  [500, '2026-10-14T09:00:00.000Z'],
  [750, '2026-10-13T19:00:00.000Z'],
];

async function open({ entries = drinks, planReader = fakePlanReader({ goals: [goal], weeklyPlans: [weeklyPlan] }) as PlanReader } = {}) {
  const clock = createTestClock({ instant: noon, timeZone: berlin });
  const world: TrackerWorld = await createTrackerWorld(clock);
  cleanups.push(() => world.close());
  for (const [ml, loggedAt] of entries) {
    const before = new Set(world.waters().map((row) => row.id));
    world.trackers.expire(world.trackers.addWater({ ml }).undoToken);
    const id = EntityId.parse(world.waters().find((row) => !before.has(row.id))!.id);
    world.trackers.expire(world.trackers.updateWater(id, { ml, loggedAt: Instant.parse(loggedAt) }).undoToken);
  }
  cleanups.push(appTrackers.opened(world.trackers));
  cleanups.push(appWaterDays.opened((localDate) => world.trackers.waterDay(planReader, () => () => {}, localDate)));
  const Layout = () => (
    <ClockProvider clock={clock}>
      {/* Der modale Rahmen zeigt die Meldung an seinem unteren Rand (`ScreenFrame`). */}
      <MessageHostProvider>
        <Slot />
      </MessageHostProvider>
    </ClockProvider>
  );
  await renderRouter({ _layout: Layout, index: () => null, 'capture/water': routeScreen('capture.water', WaterCaptureScreen) }, { initialUrl: '/' });
  await act(() => router.push('/capture/water'));
  await act(async () => {});
  return world;
}

const settle = () => act(async () => {});
const bar = () => screen.getByRole('progressbar', { name: 'Wasser an diesem Tag' });
const rows = () => screen.getAllByRole('button').map((row) => row.props.accessibilityLabel).filter((name) => / ml um /.test(name ?? ''));
const living = (world: TrackerWorld) => world.waters().filter((row) => row.deletedAt === null);

test('zeigt „0,8 von 1,5 l“ als Fortschrittsbalken, die Schnellwahl und die Einträge von heute mit Uhrzeit und Menge', async () => {
  await open();

  expect(screen.getByRole('header', { name: 'Heute, 14.10.' })).toBeOnTheScreen();
  expect(bar().props.accessibilityValue).toEqual({ min: 0, max: 1500, now: 750, text: '0,8 von 1,5 l' });
  // Die Menge steht groß wie auf dem Mini-Tracker.
  expect(StyleSheet.flatten(screen.getByText('0,8 l').props.style as TextStyle)).toMatchObject({ fontSize: typeTokens.numberXl.fontSize });
  expect(screen.getByText('von 1,5 l')).toBeOnTheScreen();
  for (const name of ['Glas 250 ml', 'Flasche 500 ml', 'Eigene Menge']) expect(screen.getByRole('button', { name })).toBeOnTheScreen();
  // Was als Wasser zählt (Impeccable-Kritik von #171).
  expect(screen.getByText('Jedes Getränk hier zählt voll. Kalorienhaltige Getränke aus der Ernährung zählen nicht mit.')).toBeOnTheScreen();
  // Der neueste Eintrag zuerst; gestern gehört nicht dazu.
  expect(rows()).toEqual(['500 ml um 11:00', '250 ml um 07:30']);
  expect(screen.getByText('11:00')).toBeOnTheScreen();
  expect(screen.getByText('500 ml')).toBeOnTheScreen();
});

test('Glas und Flasche buchen ohne Navigation; die Meldung bietet „Rückgängig“', async () => {
  const world = await open();

  await user.press(screen.getByRole('button', { name: 'Glas 250 ml' }));
  await settle();
  expect(screen.getByText('+250 ml Wasser')).toBeOnTheScreen();
  expect(bar().props.accessibilityValue).toMatchObject({ now: 1000, text: '1,0 von 1,5 l' });
  expect(screen).toHavePathname('/capture/water');

  await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
  await settle();
  expect(bar().props.accessibilityValue).toMatchObject({ now: 750 });

  await user.press(screen.getByRole('button', { name: 'Flasche 500 ml' }));
  await settle();
  expect(screen.getByText('+500 ml Wasser')).toBeOnTheScreen();
  expect(screen.queryByText('erreicht')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Glas 250 ml' }));
  await settle();
  // Am Wasserziel steht „erreicht“ mit Häkchen, nie nur über Farbe.
  expect(bar().props.accessibilityValue).toMatchObject({ now: 1500, text: '1,5 von 1,5 l, erreicht' });
  expect(screen.getByText('erreicht')).toBeOnTheScreen();
  expect(living(world).filter((row) => row.localDate === '2026-10-14').map((row) => row.amountMl).sort()).toEqual([250, 250, 500, 500]);
});

describe('Eigene Menge', () => {
  test('bucht eine Menge in ml aus dem Formular-Sheet', async () => {
    await open();

    await user.press(screen.getByRole('button', { name: 'Eigene Menge' }));
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByRole('header', { name: 'Eigene Menge' })).toBeOnTheScreen();
    await user.type(sheet.getByLabelText('Menge'), '330');
    await user.press(sheet.getByRole('button', { name: 'Speichern' }));
    await settle();

    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(screen.getByText('+330 ml Wasser')).toBeOnTheScreen();
    expect(rows()).toEqual(['330 ml um 12:00', '500 ml um 11:00', '250 ml um 07:30']);
  });

  test.each(['0', '3001', '250,5', ''])('lehnt „%s“ mit einem Satz zum Lösungsweg ab und bucht nichts', async (text) => {
    const world = await open({ entries: [] });

    await user.press(screen.getByRole('button', { name: 'Eigene Menge' }));
    const sheet = within(screen.getByTestId('sheet'));
    if (text !== '') await user.type(sheet.getByLabelText('Menge'), text);
    await user.press(sheet.getByRole('button', { name: 'Speichern' }));

    // Sichtbar unter dem Feld; Screenreader hören den Satz als Hinweis des Felds.
    expect(sheet.getByText('Bitte eine Menge von 1 bis 3000 ml eingeben.', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(sheet.getByLabelText('Menge').props.accessibilityHint).toBe('Fehler: Bitte eine Menge von 1 bis 3000 ml eingeben.');
    expect(screen.getByTestId('sheet')).toBeOnTheScreen();
    expect(world.waters()).toEqual([]);
  });

  test('nimmt die Grenzen 1 und 3000 ml an', async () => {
    const world = await open({ entries: [] });

    for (const ml of ['1', '3000']) {
      await user.press(screen.getByRole('button', { name: 'Eigene Menge' }));
      await user.type(within(screen.getByTestId('sheet')).getByLabelText('Menge'), ml);
      await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Speichern' }));
      await settle();
    }

    expect(world.waters().map((row) => row.amountMl)).toEqual([1, 3000]);
  });
});

test('blättert in die Vergangenheit und zurück, aber nicht über heute hinaus', async () => {
  await open();

  expect(screen.getByRole('button', { name: 'Nächster Tag' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
  await settle();

  expect(screen.getByRole('header', { name: 'Gestern, 13.10.' })).toBeOnTheScreen();
  expect(bar().props.accessibilityValue).toMatchObject({ now: 750 });
  expect(rows()).toEqual(['750 ml um 21:00']);
  expect(screen.getByRole('button', { name: 'Nächster Tag' })).toBeEnabled();

  await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
  await settle();
  expect(screen.getByRole('header', { name: 'Mo, 12.10.' })).toBeOnTheScreen();
  expect(screen.getByText('An diesem Tag ist kein Wasser eingetragen.')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Nächster Tag' }));
  await settle();
  await user.press(screen.getByRole('button', { name: 'Nächster Tag' }));
  await settle();
  expect(screen.getByRole('header', { name: 'Heute, 14.10.' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Nächster Tag' })).toBeDisabled();
});

test('an einem früheren Tag tragen Glas und „Eigene Menge“ auf diesen Tag nach, zur Uhrzeit von jetzt; die Meldung nennt den Tag', async () => {
  const world = await open();
  await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
  await settle();

  await user.press(screen.getByRole('button', { name: 'Glas 250 ml' }));
  await settle();
  // Wer nur zurückgeblättert hat, sieht, auf welchen Tag die Buchung ging (#362). „für“ und der Tag bleiben
  // in einer Zeile (geschützte Leerzeichen).
  expect(screen.getByText('+250 ml Wasser für\u00A0gestern')).toBeOnTheScreen();
  expect(screen.queryByText('+250 ml Wasser')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Rückgängig' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Eigene Menge' }));
  await user.type(within(screen.getByTestId('sheet')).getByLabelText('Menge'), '400');
  await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Speichern' }));
  await settle();
  expect(screen.getByText('+400 ml Wasser für\u00A0gestern')).toBeOnTheScreen();

  expect(screen.getByRole('header', { name: 'Gestern, 13.10.' })).toBeOnTheScreen();
  expect(rows()).toEqual(expect.arrayContaining(['250 ml um 12:00', '400 ml um 12:00', '750 ml um 21:00']));
  expect(living(world).filter((row) => row.loggedAt === '2026-10-13T10:00:00.000Z').map((row) => [row.amountMl, row.localDate])).toEqual([
    [250, '2026-10-13'],
    [400, '2026-10-13'],
  ]);
});

test('vor gestern nennt die Meldung Wochentag und Datum, und „Rückgängig“ nimmt die Buchung zurück', async () => {
  const world = await open();
  await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
  await settle();
  await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
  await settle();

  await user.press(screen.getByRole('button', { name: 'Flasche 500 ml' }));
  await settle();
  expect(screen.getByText('+500 ml Wasser für\u00A0Mo,\u00A012.10.')).toBeOnTheScreen();
  expect(living(world).filter((row) => row.localDate === '2026-10-12').map((row) => row.amountMl)).toEqual([500]);

  await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
  await settle();
  expect(living(world).filter((row) => row.localDate === '2026-10-12')).toEqual([]);
});

test('ohne gültige Zielversion zeigt er die Menge ohne Balken', async () => {
  await open({ planReader: fakePlanReader({ goals: [], weeklyPlans: [] }) });

  expect(screen.getByText('0,8 l')).toBeOnTheScreen();
  expect(screen.getByText('an diesem Tag')).toBeOnTheScreen();
  expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
});

describe('Bearbeitungs-Sheet', () => {
  test('öffnet mit Menge und Zeitpunkt; Speichern verschiebt den Eintrag auf gestern und zeigt „Rückgängig“', async () => {
    const world = await open();

    await user.press(screen.getByRole('button', { name: '250 ml um 07:30' }));
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByRole('header', { name: 'Eintrag bearbeiten' })).toBeOnTheScreen();
    expect(sheet.getByLabelText('Menge').props.value).toBe('250');
    expect(sheet.getByLabelText('Getrunken am').props.value).toBe('2026-10-14T05:30:00.000Z');
    await user.clear(sheet.getByLabelText('Menge'));
    await user.type(sheet.getByLabelText('Menge'), '300');
    // Gestern um 20:00 in Berlin.
    fireEvent.changeText(sheet.getByLabelText('Getrunken am'), '2026-10-13T18:00:00.000Z');
    await user.press(sheet.getByRole('button', { name: 'Speichern' }));
    await settle();

    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(screen.getByText('300 ml Wasser gespeichert')).toBeOnTheScreen();
    expect(rows()).toEqual(['500 ml um 11:00']);
    expect(living(world).find((row) => row.amountMl === 300)).toMatchObject({ localDate: '2026-10-13', loggedAt: '2026-10-13T18:00:00.000Z' });

    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await settle();
    expect(rows()).toEqual(['500 ml um 11:00', '250 ml um 07:30']);
  });

  test('ein Zeitpunkt in der Zukunft nennt die Ursache und speichert nicht', async () => {
    const world = await open();
    const before = world.waters();

    await user.press(screen.getByRole('button', { name: '250 ml um 07:30' }));
    const sheet = within(screen.getByTestId('sheet'));
    fireEvent.changeText(sheet.getByLabelText('Getrunken am'), '2026-10-14T10:05:00.000Z');
    await user.press(sheet.getByRole('button', { name: 'Speichern' }));

    expect(sheet.getByText('Der Zeitpunkt liegt in der Zukunft. Bitte einen Zeitpunkt bis jetzt wählen.')).toBeOnTheScreen();
    expect(world.waters()).toEqual(before);
  });

  test('Titel und Felder scrollen, „Speichern“ und „Löschen“ stehen fest darunter (iPhone SE)', async () => {
    await open();

    await user.press(screen.getByRole('button', { name: '250 ml um 07:30' }));

    const sheet = screen.getByTestId('sheet');
    const scroll = within(sheet).getByTestId('sheet-scroll');
    // https://reactnative.dev/docs/scrollview#keyboardshouldpersisttaps
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    expect(within(scroll).getByLabelText('Menge')).toBeOnTheScreen();
    for (const name of ['Speichern', 'Löschen']) {
      expect(within(sheet).getByRole('button', { name })).toBeOnTheScreen();
      expect(within(scroll).queryByRole('button', { name })).not.toBeOnTheScreen();
    }
  });

  test('„Löschen“ löscht ohne Bestätigungsdialog; „Rückgängig“ legt den Eintrag mit neuer ID neu an', async () => {
    const world = await open();
    const id = living(world).find((row) => row.amountMl === 250)!.id;

    await user.press(screen.getByRole('button', { name: '250 ml um 07:30' }));
    await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Löschen' }));
    await settle();

    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.getByText('250 ml Wasser gelöscht')).toBeOnTheScreen();
    expect(rows()).toEqual(['500 ml um 11:00']);

    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await settle();
    expect(rows()).toEqual(['500 ml um 11:00', '250 ml um 07:30']);
    expect(living(world).find((row) => row.amountMl === 250)!.id).not.toBe(id);
  });
});

test('Aktionen haben deutsche zugängliche Namen und mindestens 48 × 48 dp, auch im Sheet', async () => {
  await open();
  const fits = (name: string) => {
    const area = hitArea(screen.getByRole('button', { name }));
    expect({ name, fits: area.width >= 48 && area.height >= 48 }).toEqual({ name, fits: true });
  };

  for (const name of ['Voriger Tag', 'Nächster Tag', 'Glas 250 ml', 'Flasche 500 ml', 'Eigene Menge', '500 ml um 11:00', '250 ml um 07:30']) fits(name);
  await user.press(screen.getByRole('button', { name: '250 ml um 07:30' }));
  fits('Speichern');
  fits('Löschen');
});

describe('Schriftfaktor 2,0', () => {
  const initial = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
  beforeEach(() => Dimensions.set({ window: { ...initial.window, fontScale: 2 }, screen: { ...initial.screen, fontScale: 2 } }));
  afterEach(() => Dimensions.set(initial));

  test('Texte wachsen mit, und Buchen, Blättern und Bearbeiten bleiben bedienbar', async () => {
    const world = await open();

    for (const text of screen.queryAllByText(/[\s\S]+/, { includeHiddenElements: true })) {
      const big = (StyleSheet.flatten(text.props.style as TextStyle) ?? {}).fontSize === typeTokens.numberXl.fontSize;
      expect(text.props.allowFontScaling).not.toBe(false);
      expect(text.props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(big ? textScale.limit.numberXl : textScale.max);
    }
    await user.press(screen.getByRole('button', { name: 'Glas 250 ml' }));
    await user.press(screen.getByRole('button', { name: 'Voriger Tag' }));
    await settle();
    await user.press(screen.getByRole('button', { name: '750 ml um 21:00' }));
    await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Löschen' }));
    expect(living(world).map((row) => row.amountMl).sort()).toEqual([250, 250, 500]);
  });
});

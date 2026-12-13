import { act, screen, userEvent, within } from '@testing-library/react-native';
import { router, Slot } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions, StyleSheet, type TextStyle } from 'react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, type BausteinKey, type Weekday } from '@abnehm/contracts/base';
import type { PlanReader } from '@abnehm/contracts/ports';

import { fakePlanReader, type FakeGoalVersion, type FakeWeeklyPlanVersion } from '../area-ports/testing/fakes';
import { ClockProvider } from '../clock/clock-context';
import { color, textScale, type as typeTokens } from '../design';
import { hitArea } from '../design/testing/hit-area';
import { routeScreen } from '../navigation';
import { MessageHostProvider } from '../shell/MessageHost';
import { appTrackers, appWeightDetail } from './app-trackers';
import { berlin, createTrackerWorld, noon, philipp, type TrackerWorld } from './testing/tracker-world';
import { WeightCaptureScreen } from './WeightCaptureScreen';

// Nachweis für #176 am gerenderten Bildschirm: der Gewicht-Detailbildschirm `capture.weight` ohne
// `newEntry` mit dem echten Tracker-Modul über einer echten SQLite-Datei und dem `PlanReader`-Fake aus
// #104. Heute ist Mittwoch, der 14.10.2026, 12:00 in Berlin.

jest.mock('../design/native/DateTimePicker', () => jest.requireActual('../design/testing/text-date-time-picker'));
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const goal: FakeGoalVersion = {
  id: EntityId.parse('2a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c21'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-10-01'),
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
  id: EntityId.parse('2a4c6e8f-1b3d-4f5a-9c7e-2b4d6f8a0c22'),
  personId: philipp,
  validFrom: LocalDate.parse('2026-10-01'),
  days: Object.fromEntries(weekdays.map((weekday) => [weekday, ['ernaehrung_erfasst', 'wasserziel', 'gewogen'] as BausteinKey[]])) as FakeWeeklyPlanVersion['days'],
};

const user = userEvent.setup();
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Drei Tagesgewichte mit sinkendem Trend: Trend 79,2 kg, seit Start −0,8 kg, Ziel etwa am 13.12.2026. */
const falling = [
  [80_000, '2026-10-10T05:30:00.000Z'],
  [80_000, '2026-10-12T05:30:00.000Z'],
  [76_000, '2026-10-14T05:30:00.000Z'],
] as const;

async function open({
  weighings = [] as readonly (readonly [number, string])[],
  planReader = fakePlanReader({ goals: [goal], weeklyPlans: [weeklyPlan] }) as PlanReader,
  instant = noon,
} = {}) {
  const clock = createTestClock({ instant, timeZone: berlin });
  const world: TrackerWorld = await createTrackerWorld(clock);
  cleanups.push(() => world.close());
  for (const [weightG, at] of weighings) world.trackers.expire(world.trackers.recordWeight({ weightG, measuredAt: Instant.parse(at) }).undoToken);
  cleanups.push(appTrackers.opened(world.trackers));
  cleanups.push(appWeightDetail.opened(world.trackers.weightDetail(planReader, () => () => {})));
  const Layout = () => (
    <ClockProvider clock={clock}>
      {/* Der modale Rahmen zeigt die Meldung an seinem unteren Rand (`ScreenFrame`); ein zweiter Platz fehlt hier bewusst. */}
      <MessageHostProvider>
        <Slot />
      </MessageHostProvider>
    </ClockProvider>
  );
  await renderRouter({ _layout: Layout, index: () => null, 'capture/weight': routeScreen('capture.weight', WeightCaptureScreen) }, { initialUrl: '/' });
  await act(() => router.push('/capture/weight'));
  await act(async () => {});
  return world;
}

/** Alle sichtbaren Texte und ihre Farbe. */
const textColors = () =>
  screen.queryAllByText(/[\s\S]+/).map((text) => (StyleSheet.flatten(text.props.style as TextStyle) ?? {}).color);

test('zeigt oben Trendgewicht groß, Tagesgewicht klein, „seit Start“, Veränderung in 2 Wochen und Prognose als Schätzung', async () => {
  await open({ weighings: falling });

  expect(screen.getByText('Trendgewicht')).toBeOnTheScreen();
  const trend = screen.getByText('79,2 kg');
  expect(StyleSheet.flatten(trend.props.style)).toMatchObject({ fontSize: typeTokens.numberXl.fontSize });
  expect(screen.getByText('Tagesgewicht 76,0 kg · heute')).toBeOnTheScreen();
  expect(screen.getByText('Geglättet aus deinen Tagesgewichten: Einzelne Tage schwanken, der Trend zeigt die Richtung.')).toBeOnTheScreen();
  expect(screen.getByText('Seit Start −0,8 kg')).toBeOnTheScreen();
  expect(screen.getByText('Trend −0,8 kg in 2 Wochen')).toBeOnTheScreen();
  expect(screen.getByText('Zielgewicht 75,0 kg etwa am 13. Dezember 2026')).toBeOnTheScreen();
  expect(screen.getByText('Schätzung')).toBeOnTheScreen();
  expect(screen.getByLabelText('Seit Start minus 0,8 kg')).toBeOnTheScreen();
  expect(screen.getByLabelText('Trend minus 0,8 kg in 2 Wochen')).toBeOnTheScreen();
});

test('formuliert einen steigenden Trend neutral, ohne problem-Farbe', async () => {
  await open({ weighings: [[80_000, '2026-10-12T05:30:00.000Z'], [80_000, '2026-10-13T05:30:00.000Z'], [83_000, '2026-10-14T05:30:00.000Z']] });

  expect(screen.getByText('Trend +0,3 kg in 2 Wochen')).toBeOnTheScreen();
  expect(screen.getByText('Seit Start +0,3 kg')).toBeOnTheScreen();
  expect(textColors()).not.toContain(color.problem);
});

test('listet alle Messungen mit Herkunft und kennzeichnet das Tagesgewicht', async () => {
  await open({ weighings: [...falling, [76_800, '2026-10-14T09:00:00.000Z']] });

  expect(screen.getByRole('header', { name: 'Messungen' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '76,8 kg, heute · 11:00 · Manuell' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '76,0 kg, heute · 07:30 · Tagesgewicht · Manuell' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '80,0 kg, 12.10. · 07:30 · Tagesgewicht · Manuell' })).toBeOnTheScreen();
});

test('zeigt importierte Messungen mit Herkunft und Quell-App; sie öffnen das schreibgeschützte Sheet (#186)', async () => {
  const world = await open({ weighings: falling });
  await act(async () => {
    world.trackers.importHealth(
      {
        origin: 'apple_health',
        type: 'weight',
        upserts: [{ type: 'weight', externalKey: 'waage-1', sourceApp: { id: 'com.withings.wiScaleNG', name: 'Withings' }, utcOffsetMinutes: 120, measuredAt: Instant.parse('2026-10-13T05:00:00.000Z'), weightG: 79_437 }],
        deletedKeys: [],
        reconcileSince: null,
        notBefore: Instant.parse('2026-09-14T00:00:00.000Z'),
      },
      () => {},
    );
  });

  expect(screen.getByText('Apple Health')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: '79,4 kg, gestern · 07:00 · Tagesgewicht · Withings, Apple Health' }));
  expect(within(screen.getByTestId('sheet')).getByRole('header', { name: 'Gewicht aus Apple Health' })).toBeOnTheScreen();
  expect(within(screen.getByTestId('sheet')).queryByRole('textbox')).not.toBeOnTheScreen();
});

test('unter drei Tagesgewichten: Tagesgewicht und der Satz zum Trend, ohne Trendwerte', async () => {
  await open({ weighings: [[80_000, '2026-10-13T05:30:00.000Z'], [79_600, '2026-10-14T05:30:00.000Z']] });

  expect(screen.getByText('Ab drei Tagesgewichten zeigen wir deinen Trend.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Tagesgewicht 79,6 kg, heute')).toBeOnTheScreen();
  expect(screen.queryByText('Trendgewicht')).not.toBeOnTheScreen();
  expect(screen.queryByText(/Seit Start|in 2 Wochen|Zielgewicht .* etwa am/)).not.toBeOnTheScreen();
});

test('ohne Messung: Leerzustand mit genau einer Aktion „Gewicht eintragen“', async () => {
  await open();

  const content = screen.getByTestId('screen-scroll');
  const actions = within(content).getAllByRole('button').filter((button) => button.props.accessibilityLabel !== 'Fertig');
  expect(actions.map((button) => button.props.accessibilityLabel ?? 'Gewicht eintragen')).toEqual(['Gewicht eintragen']);
  await user.press(screen.getByRole('button', { name: 'Gewicht eintragen' }));
  expect(screen).toHavePathname('/capture/weight');
  expect(screen.getByLabelText('Gewicht')).toBeOnTheScreen();
});

test('kein Tagesgewicht in den letzten 14 Tagen: Trend bleibt, die Veränderung entfällt mit Hinweis', async () => {
  await open({ weighings: [[80_000, '2026-09-20T05:30:00.000Z'], [79_500, '2026-09-25T05:30:00.000Z'], [79_000, '2026-09-30T05:30:00.000Z']] });

  expect(screen.getByText('Trendgewicht')).toBeOnTheScreen();
  expect(screen.getByText('Für die Veränderung in 2 Wochen fehlt eine Messung der letzten 14 Tage.')).toBeOnTheScreen();
});

test('im Haltemodus entfällt die Prognose', async () => {
  await open({ weighings: falling, planReader: fakePlanReader({ goals: [{ ...goal, maintenanceReason: 'gewaehlt', pace: null }], weeklyPlans: [weeklyPlan] }) });

  expect(screen.getByText('Trendgewicht')).toBeOnTheScreen();
  expect(screen.queryByText(/Zielgewicht|Schätzung/)).not.toBeOnTheScreen();
});

describe('Gewichtsdiagramm (#177)', () => {
  type Point = { x: number; y: number | null | undefined };
  /** Die gezeichneten Punkte einer Reihe als [x, kg]; x zählt die Tage ab Beginn des Zeitraums. */
  const plotted = (element: { props: Record<string, unknown> }) =>
    (element.props.points as Point[]).filter((point) => typeof point.y === 'number').map((point) => [point.x, point.y]);
  const dots = () => screen.getByTestId('victory-scatter');
  const lines = () => screen.queryAllByTestId('victory-line');
  const lineIn = (tone: string) => {
    const found = lines().filter((line) => line.props.color === tone);
    expect(found).toHaveLength(1);
    return found[0]!;
  };

  /** Tagesgewichte vom 14.07. bis heute; Trend am Ende 79,24 kg wie in `falling`. */
  const sinceJuly = [[80_000, '2026-07-14T05:30:00.000Z'], [80_000, '2026-07-15T05:30:00.000Z'], ...falling] as const;

  test('zeigt standardmäßig 3 Monate: Tagesgewichte als Punkte, Trend als Linie, Zielgewicht gestrichelt', async () => {
    await open({ weighings: sinceJuly });

    expect(screen.getByRole('radio', { name: '3 Monate' })).toBeChecked();
    // Drei Kalendermonate bis heute: 15.07. bis 14.10., also 92 Tage; der 14.07. liegt davor.
    expect(screen.getByTestId('victory-chart').props.domain.x).toEqual([0, 91]);
    expect(dots().props.color).toBe(color.chartDay);
    expect(plotted(dots())).toEqual([[0, 80], [87, 80], [89, 80], [91, 76]]);
    const trend = lineIn(color.chartTrend);
    expect(trend.props.strokeWidth).toBe(3);
    expect(plotted(trend)).toEqual([[0, 80], [87, 80], [89, 80], [91, 79.24]]);
    const goalLine = lineIn(color.chartGoal);
    expect(goalLine.props.strokeWidth).toBe(1.5);
    expect(within(goalLine).getByTestId('skia-dash-path-effect')).toBeOnTheScreen();
    expect(new Set(plotted(goalLine).map(([, kg]) => kg))).toEqual(new Set([75]));
    expect(plotted(goalLine).map(([x]) => x)).toEqual(expect.arrayContaining([0, 91]));
  });

  test('der Trend liegt über den Punkten, und eine Legende benennt die drei Zeichen samt Zielgewicht', async () => {
    await open({ weighings: sinceJuly });

    const drawn = within(screen.getByTestId('victory-chart')).getAllByTestId(/^victory-(line|scatter)$/);
    expect(drawn.map((element) => (element.props.testID === 'victory-scatter' ? 'punkte' : element.props.color))).toEqual([color.chartGoal, 'punkte', color.chartTrend]);
    const legend = within(screen.getByTestId('weight-chart-legend'));
    expect(legend.getByText('Tagesgewicht')).toBeOnTheScreen();
    expect(legend.getByText('Trend')).toBeOnTheScreen();
    expect(legend.getByText('Zielgewicht 75,0 kg')).toBeOnTheScreen();
  });

  test('ohne Trendlinie und ohne Zielgewicht nennt die Legende nur die Punkte', async () => {
    await open({ weighings: [[80_000, '2026-10-13T05:30:00.000Z'], [79_600, '2026-10-14T05:30:00.000Z']], planReader: fakePlanReader({ goals: [], weeklyPlans: [] }) });

    const legend = within(screen.getByTestId('weight-chart-legend'));
    expect(legend.getByText('Tagesgewicht')).toBeOnTheScreen();
    expect(legend.queryByText('Trend')).not.toBeOnTheScreen();
    expect(legend.queryByText(/Zielgewicht/)).not.toBeOnTheScreen();
  });

  test('4 Wochen zeigt die letzten 28 Tage, Alles den ganzen Verlauf', async () => {
    await open({ weighings: sinceJuly });

    await user.press(screen.getByRole('radio', { name: '4 Wochen' }));
    expect(screen.getByRole('radio', { name: '4 Wochen' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '3 Monate' })).not.toBeChecked();
    // 17.09. bis 14.10.
    expect(screen.getByTestId('victory-chart').props.domain.x).toEqual([0, 27]);
    expect(plotted(dots())).toEqual([[23, 80], [25, 80], [27, 76]]);
    expect(plotted(lineIn(color.chartTrend))).toEqual([[23, 80], [25, 80], [27, 79.24]]);

    await user.press(screen.getByRole('radio', { name: 'Alles' }));
    // Ab dem ersten Tagesgewicht am 14.07.
    expect(screen.getByTestId('victory-chart').props.domain.x).toEqual([0, 92]);
    expect(plotted(dots())).toEqual([[0, 80], [1, 80], [88, 80], [90, 80], [92, 76]]);
    expect(plotted(lineIn(color.chartTrend))).toEqual([[0, 80], [1, 80], [88, 80], [90, 80], [92, 79.24]]);
  });

  test('Alles umfasst mindestens 4 Wochen', async () => {
    await open({ weighings: falling });

    await user.press(screen.getByRole('radio', { name: 'Alles' }));
    expect(screen.getByTestId('victory-chart').props.domain.x).toEqual([0, 27]);
    expect(plotted(dots())).toEqual([[23, 80], [25, 80], [27, 76]]);
  });

  test('3 Monate sind drei Kalendermonate, auch am Monatsende', async () => {
    await open({
      instant: Instant.parse('2026-05-31T10:00:00.000Z'),
      weighings: [[81_000, '2026-02-28T06:00:00.000Z'], [80_500, '2026-03-01T06:00:00.000Z'], [80_000, '2026-05-31T05:00:00.000Z']],
    });

    // 01.03. bis 31.05.; der 28.02. liegt davor.
    expect(screen.getByTestId('victory-chart').props.domain.x).toEqual([0, 91]);
    expect(plotted(dots())).toEqual([[0, 80.5], [91, 80]]);
  });

  test('unter drei Tagesgewichten nur Punkte, ohne Trendlinie', async () => {
    await open({ weighings: [[80_000, '2026-10-13T05:30:00.000Z'], [79_600, '2026-10-14T05:30:00.000Z']] });

    expect(plotted(dots())).toEqual([[90, 80], [91, 79.6]]);
    expect(lines().map((line) => line.props.color)).toEqual([color.chartGoal]);
    expect(
      screen.getByRole('image', {
        name: 'Gewichtsverlauf der letzten 3 Monate, 2 Tagesgewichte, zuletzt 79,6 kg. Ab drei Tagesgewichten zeigen wir deinen Trend. Zielgewicht 75,0 kg.',
      }),
    ).toBeOnTheScreen();
  });

  test('die Textzusammenfassung beschreibt Zeitraum, Trend, Veränderung und Zielgewicht', async () => {
    await open({ weighings: sinceJuly });

    expect(
      screen.getByRole('image', { name: 'Gewichtsverlauf der letzten 3 Monate, 4 Tagesgewichte. Trend 79,2 kg, minus 0,8 kg in 2 Wochen, Zielgewicht 75,0 kg.' }),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: '4 Wochen' }));
    expect(
      screen.getByRole('image', { name: 'Gewichtsverlauf der letzten 4 Wochen, 3 Tagesgewichte. Trend 79,2 kg, minus 0,8 kg in 2 Wochen, Zielgewicht 75,0 kg.' }),
    ).toBeOnTheScreen();
  });

  test('ein Zielgewicht bis 5 kg neben den Werten liegt als Linie im Ausschnitt', async () => {
    // Werte 76 bis 80 kg, Ziel 71 kg: genau 5 kg darunter.
    await open({ weighings: falling, planReader: fakePlanReader({ goals: [{ ...goal, goalWeightG: 71_000 }], weeklyPlans: [weeklyPlan] }) });

    expect(new Set(plotted(lineIn(color.chartGoal)).map(([, kg]) => kg))).toEqual(new Set([71]));
    expect(screen.getByTestId('victory-chart').props.domain.y).toEqual([70, 81]);
    expect(within(screen.getByTestId('weight-chart-legend')).getByText('Zielgewicht 71,0 kg')).toBeOnTheScreen();
  });

  test.each([
    [70_000, 'Zielgewicht 70,0 kg (darunter)'],
    [86_000, 'Zielgewicht 86,0 kg (darüber)'],
  ])('ein fernes Zielgewicht (%i g) drückt den Verlauf nicht flach: keine Linie, die Legende nennt es mit Richtung', async (goalWeightG, legendText) => {
    await open({ weighings: falling, planReader: fakePlanReader({ goals: [{ ...goal, goalWeightG }], weeklyPlans: [weeklyPlan] }) });

    expect(lines().map((line) => line.props.color)).toEqual([color.chartTrend]);
    // Maßstab nur aus Tagesgewichten und Trend: 76 bis 80 kg mit 0,5 kg Luft.
    expect(screen.getByTestId('victory-chart').props.domain.y).toEqual([75, 81]);
    expect(within(screen.getByTestId('weight-chart-legend')).getByText(legendText)).toBeOnTheScreen();
    expect(screen.getByRole('image', { name: new RegExp(`Zielgewicht ${legendText.split(' ')[1]} kg\\.$`) })).toBeOnTheScreen();
  });

  test('unter drei Tagesgewichten bestimmen die Werte den Maßstab, nicht ein fernes Ziel', async () => {
    await open({
      weighings: [[92_400, '2026-10-13T05:30:00.000Z'], [91_800, '2026-10-14T05:30:00.000Z']],
      planReader: fakePlanReader({ goals: [{ ...goal, goalWeightG: 84_000 }], weeklyPlans: [weeklyPlan] }),
    });

    expect(lines()).toHaveLength(0);
    expect(screen.getByTestId('victory-chart').props.domain.y).toEqual([91, 93]);
  });

  test('ohne gültigen Plan kein Zielgewicht', async () => {
    await open({ weighings: falling, planReader: fakePlanReader({ goals: [], weeklyPlans: [] }) });

    expect(lines().map((line) => line.props.color)).toEqual([color.chartTrend]);
    expect(screen.getByRole('image', { name: 'Gewichtsverlauf der letzten 3 Monate, 3 Tagesgewichte. Trend 79,2 kg, minus 0,8 kg in 2 Wochen.' })).toBeOnTheScreen();
  });

  test.each(['gewaehlt', 'sicherheits_check'] as const)('im Haltemodus (%s) ohne Zielgewicht, wie im Kopfbereich', async (maintenanceReason) => {
    await open({ weighings: falling, planReader: fakePlanReader({ goals: [{ ...goal, maintenanceReason, pace: null }], weeklyPlans: [weeklyPlan] }) });

    expect(lines().map((line) => line.props.color)).toEqual([color.chartTrend]);
    expect(screen.getByRole('image', { name: 'Gewichtsverlauf der letzten 3 Monate, 3 Tagesgewichte. Trend 79,2 kg, minus 0,8 kg in 2 Wochen.' })).toBeOnTheScreen();
  });

  test('ohne Tagesgewicht im Zeitraum ein Hinweis statt des Diagramms', async () => {
    await open({ weighings: [[80_000, '2026-08-01T05:30:00.000Z'], [79_800, '2026-08-02T05:30:00.000Z'], [79_600, '2026-08-03T05:30:00.000Z']] });

    await user.press(screen.getByRole('radio', { name: '4 Wochen' }));
    expect(screen.getByText('In den letzten 4 Wochen gibt es kein Tagesgewicht.')).toBeOnTheScreen();
    expect(screen.queryByTestId('victory-chart')).not.toBeOnTheScreen();
  });

  test('die Zeitraumwahl ist eine Gruppe mit deutschen Namen und 48-dp-Chips', async () => {
    await open({ weighings: falling });

    // Die Gruppe selbst ist kein Bedienelement, damit Screenreader die Chips einzeln erreichen.
    expect(screen.getByLabelText('Zeitraum').props.accessibilityRole).toBe('radiogroup');
    for (const name of ['4 Wochen', '3 Monate', 'Alles']) {
      const area = hitArea(screen.getByRole('radio', { name }));
      expect({ name, fits: area.width >= 48 && area.height >= 48 }).toEqual({ name, fits: true });
    }
  });
});

describe('Bearbeitungs-Sheet', () => {
  const row = () => screen.getByRole('button', { name: '76,0 kg, heute · 07:30 · Tagesgewicht · Manuell' });

  test('öffnet mit Wert und Messzeitpunkt; Speichern ändert die Messung und zeigt „Rückgängig“', async () => {
    const world = await open({ weighings: falling });

    await user.press(row());
    const sheet = screen.getByTestId('sheet');
    expect(within(sheet).getByRole('header', { name: 'Messung bearbeiten' })).toBeOnTheScreen();
    expect(within(sheet).getByLabelText('Gewicht').props.value).toBe('76,0');
    expect(within(sheet).getByLabelText('Gemessen am').props.value).toBe('2026-10-14T05:30:00.000Z');
    await user.clear(within(sheet).getByLabelText('Gewicht'));
    await user.type(within(sheet).getByLabelText('Gewicht'), '78,4');
    await user.press(within(sheet).getByRole('button', { name: 'Speichern' }));
    await act(async () => {});

    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(world.weights().find((weight) => weight.measuredAt === '2026-10-14T05:30:00.000Z')).toMatchObject({ weightG: 78_400 });
    expect(screen.getByText('78,4 kg gespeichert')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await act(async () => {});
    expect(world.weights().find((weight) => weight.measuredAt === '2026-10-14T05:30:00.000Z')).toMatchObject({ weightG: 76_000 });
  });

  test('fragt beim Bearbeiten „Tippfehler?“ und vergleicht mit dem letzten Tagesgewicht der übrigen Messungen', async () => {
    const world = await open({ weighings: falling });

    await user.press(row());
    const sheet = () => screen.getByTestId('sheet');
    // 77,9 kg liegt 1,9 kg über dem eigenen alten Wert (76,0), aber nur 2,1 kg unter dem übrigen Tagesgewicht (80,0).
    await user.clear(within(sheet()).getByLabelText('Gewicht'));
    await user.type(within(sheet()).getByLabelText('Gewicht'), '77,9');
    await user.press(within(sheet()).getByRole('button', { name: 'Speichern' }));

    expect(within(sheet()).getByText('Tippfehler? Das sind 2,1 kg weniger als dein letztes Tagesgewicht (80,0 kg).')).toBeOnTheScreen();
    await user.press(within(sheet()).getByRole('button', { name: 'Stimmt so' }));
    await act(async () => {});
    expect(world.weights().find((weight) => weight.measuredAt === '2026-10-14T05:30:00.000Z')).toMatchObject({ weightG: 77_900 });
  });

  test('fragt beim Bearbeiten nicht, solange der Wert höchstens 2 kg vom übrigen Tagesgewicht abweicht', async () => {
    const world = await open({ weighings: falling });

    await user.press(row());
    const sheet = screen.getByTestId('sheet');
    await user.clear(within(sheet).getByLabelText('Gewicht'));
    await user.type(within(sheet).getByLabelText('Gewicht'), '78,0');
    await user.press(within(sheet).getByRole('button', { name: 'Speichern' }));

    expect(screen.queryByText(/Tippfehler/)).not.toBeOnTheScreen();
    expect(world.weights().find((weight) => weight.measuredAt === '2026-10-14T05:30:00.000Z')).toMatchObject({ weightG: 78_000 });
  });

  test('„Löschen“ löscht ohne Bestätigungsdialog; „Rückgängig“ legt die Messung neu an', async () => {
    const world = await open({ weighings: falling });

    await user.press(row());
    await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Löschen' }));
    await act(async () => {});

    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(world.weights().filter((weight) => weight.deletedAt === null)).toHaveLength(2);
    expect(screen.getByText('76,0 kg gelöscht')).toBeOnTheScreen();
    expect(screen.queryByText('Trendgewicht')).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Rückgängig' }));
    await act(async () => {});
    expect(world.weights().filter((weight) => weight.deletedAt === null)).toHaveLength(3);
    expect(screen.getByText('Trendgewicht')).toBeOnTheScreen();
  });
});

test('Aktionen haben deutsche zugängliche Namen und mindestens 48 × 48 dp, auch im Sheet', async () => {
  await open({ weighings: falling });
  const fits = (name: string | RegExp) => {
    const area = hitArea(screen.getByRole('button', { name }));
    expect({ name: String(name), fits: area.width >= 48 && area.height >= 48 }).toEqual({ name: String(name), fits: true });
  };

  fits('Gewicht eintragen');
  fits('76,0 kg, heute · 07:30 · Tagesgewicht · Manuell');
  await user.press(screen.getByRole('button', { name: '76,0 kg, heute · 07:30 · Tagesgewicht · Manuell' }));
  fits('Speichern');
  fits('Löschen');
});

describe('Schriftfaktor 2,0', () => {
  const initial = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
  beforeEach(() => Dimensions.set({ window: { ...initial.window, fontScale: 2 }, screen: { ...initial.screen, fontScale: 2 } }));
  afterEach(() => Dimensions.set(initial));

  test('Texte wachsen mit, die große Zahl bis zur Grenze des Design-Systems, und Bearbeiten bleibt bedienbar', async () => {
    const world = await open({ weighings: falling });

    for (const text of screen.queryAllByText(/[\s\S]+/, { includeHiddenElements: true })) {
      const big = (StyleSheet.flatten(text.props.style as TextStyle) ?? {}).fontSize === typeTokens.numberXl.fontSize;
      expect(text.props.allowFontScaling).not.toBe(false);
      expect(text.props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(big ? textScale.limit.numberXl : textScale.max);
    }
    await user.press(screen.getByRole('button', { name: '76,0 kg, heute · 07:30 · Tagesgewicht · Manuell' }));
    await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Löschen' }));
    expect(world.weights().filter((weight) => weight.deletedAt === null)).toHaveLength(2);
  });

  test('die Zeitraumwahl des Diagramms bleibt bedienbar', async () => {
    await open({ weighings: falling });

    await user.press(screen.getByRole('radio', { name: '4 Wochen' }));
    expect(screen.getByRole('radio', { name: '4 Wochen' })).toBeChecked();
    expect(screen.getByRole('image', { name: /^Gewichtsverlauf der letzten 4 Wochen/ })).toBeOnTheScreen();
  });
});

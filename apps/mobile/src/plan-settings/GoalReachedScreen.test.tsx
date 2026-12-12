/**
 * @jest-environment ./jest/skia-environment.js
 */
/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { createTestClock } from '@abnehm/clock/testing';
import { LocalDate } from '@abnehm/contracts/base';
import type { MomoAppearance } from '@abnehm/contracts/island';
import type { LatestWeight } from '@abnehm/contracts/ports';
import type { MomoCharacterReady } from '@abnehm/contracts/today';

import GoalReachedRoute from '../app/plan/goal_reached';
import { fakeWeightTrendReader } from '../area-ports/testing/fakes';
import { hitArea } from '../design/testing/hit-area';
import { withDeviceConfig } from '../design/testing/device-config';
import type * as mockSkia from '../island/testing/skia-mock';
import { openTarget } from '../navigation';
import { readGoalVersionOn } from '../plan/plan-repository';
import { berlin, philipp, wednesday, wednesdayNoon } from '../plan/testing/today-world';
import { appTodayRegistry } from '../shell/app-today';
import { ScreenFrame } from '../shell/ScreenFrame';
import { createGoalsWorld, type GoalsWorld } from './testing/goals-world';

// Nachweis für #152 an der Oberfläche: die Feier `plan.goal_reached` (Spezifikation 1, Abschnitt 8) mit der
// echten Routendatei und dem echten Plan-Modul über einer SQLite-Datei mit den Migrationen der App. Die
// Testuhr steht in Berlin am Mittwoch, 14.10.2026, 12:00; der Erstplan ist der Referenzfall der Recherche
// (80 kg, Zielgewicht 76 kg, entspannt). Markiert ist das Zielgewicht so, wie es die Prüfung tut: mit einem
// Trend genau auf dem Ziel aus dem Fixture-Adapter aus #104. Momo zeichnet der echte Skia-Code (CanvasKit).
jest.mock('@shopify/react-native-skia', () => jest.requireActual<typeof mockSkia>('../island/testing/skia-mock').skiaWithCanvasKit());

const user = userEvent.setup();
const thursday = LocalDate.parse('2026-10-15');

/** Philipps Momo, wie sie „Heute“ zeigt (Beitrag `momo.character` aus Spezifikation 4). */
const appearance: MomoAppearance = { stage: 'geschluepft', formKey: 'huepfer', moodKey: 'zufrieden', accessories: { kopf: null, hals: null } };
const character: MomoCharacterReady = {
  appearance, energy: 4, level: 3, ownHalfPercent: 40, partnerHalfPercent: 60, waitingForPartner: false, partnerDisplayName: 'Anna',
};

let world: GoalsWorld;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function reached(trendG: number): LatestWeight {
  return { lastDayWeight: { localDate: wednesday, dayWeightG: trendG }, dayWeightCount: 5, trend: { type: 'verfuegbar', trendG } };
}

async function open({ marked = true, momo = true }: { marked?: boolean; momo?: boolean } = {}) {
  const clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  world = await createGoalsWorld(clock, { latest: { [philipp]: reached(76_000) } });
  cleanups.push(() => world.close());
  if (momo) cleanups.push(appTodayRegistry.register('momo', 'momo.character', { subscribe: (listener) => (listener({ type: 'ready', data: character }), () => undefined) }));
  await world.saveInitialPlan();
  if (marked) await world.plan.checkGoalWeightReached(fakeWeightTrendReader({ latest: { [philipp]: reached(76_000) } }));
  await renderRouter({ _layout: world.Layout, index: Caller, 'plan/goal_reached': GoalReachedRoute }, { initialUrl: '/' });
  await act(async () => openTarget({ type: 'plan.goal_reached' }));
}

/** Der Aufrufer der Feier, etwa „Heute“: Nach dem Schließen zeigt er die Meldung des Meldungs-Hosts. */
function Caller() {
  return <ScreenFrame title="Aufrufer" presentation="page">{null}</ScreenFrame>;
}

const button = (name: string) => screen.getByRole('button', { name });
const newGoal = () => button('Neues Zielgewicht');
const hold = () => button('Gewicht halten');
const later = () => button('Später');
const goalTomorrow = () => world.database.read((tx) => readGoalVersionOn(tx, philipp, thursday))!.values;

describe('Anzeige', () => {
  test('Momo begeistert, ein Erfolgszustand mit Häkchen und „Zielgewicht erreicht“, danach die Wahl', async () => {
    await open();

    expect(screen.getByRole('header', { name: 'Zielgewicht erreicht' })).toBeOnTheScreen();
    expect(screen.getByRole('image', { name: 'Momo, Hüpfer, begeistert' })).toBeOnTheScreen();
    expect(screen.getByText('Zielgewicht von 76,0 kg erreicht')).toBeOnTheScreen();
    expect(screen.getByText('Wie geht es weiter? Deine Ziele ändern sich erst, wenn du wählst.')).toBeOnTheScreen();
    expect(newGoal()).toBeOnTheScreen();
    expect(hold()).toBeOnTheScreen();
    expect(later()).toBeOnTheScreen();
  });

  test('ohne offene Feier, etwa nach einer Wahl auf einem anderen Gerät, gibt es nichts zu wählen', async () => {
    await open({ marked: false });

    expect(screen.getByText('Hier gibt es gerade nichts zu wählen. Deine Ziele findest du in den Einstellungen unter „Ziele“.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Gewicht halten' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neues Zielgewicht' })).toBeNull();
  });
});

describe('Wahl', () => {
  test('„Gewicht halten“ legt ab morgen den Haltemodus an, schließt die Feier und bestätigt es', async () => {
    await open();

    await user.press(hold());

    expect(goalTomorrow()).toMatchObject({ validFrom: '2026-10-15', maintenanceReason: 'gewaehlt', pace: null, goalWeightG: 76_000 });
    expect(world.plan.goalReached()).toEqual({ type: 'nicht_offen' });
    expect(screen).toHavePathname('/');
    expect(screen.getByText('Gewicht halten · gilt ab morgen')).toBeOnTheScreen();
  });

  test('„Neues Zielgewicht“ öffnet die Zielbearbeitung mit Zielgewicht und Tempo; Übernehmen schließt die Feier', async () => {
    await open();

    await user.press(newGoal());

    expect(screen.getByRole('header', { name: 'Ziele ändern' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Zielgewicht')).toBeOnTheScreen();
    expect(screen.getByLabelText('zügiger, etwa 0,75 kg pro Woche')).toBeOnTheScreen();
    await act(async () => fireEvent.changeText(screen.getByLabelText('Zielgewicht'), '74,0'));
    await user.press(button('Ab morgen übernehmen'));

    expect(goalTomorrow()).toMatchObject({ validFrom: '2026-10-15', goalWeightG: 74_000, pace: 'entspannt', maintenanceReason: null });
    expect(world.plan.goalReached()).toEqual({ type: 'nicht_offen' });
    expect(screen).toHavePathname('/');
    expect(screen.getByText('Ziele gespeichert · gelten ab morgen')).toBeOnTheScreen();
  });

  test('„Abbrechen“ in der Zielbearbeitung führt zurück zur Feier', async () => {
    await open();
    await user.press(newGoal());

    await user.press(button('Abbrechen'));

    expect(hold()).toBeOnTheScreen();
    expect(world.plan.goalReached()).toMatchObject({ type: 'offen' });
  });

  test('„Später“ schließt, ohne die Ziele zu ändern; der Hinweis bleibt', async () => {
    await open();

    await user.press(later());

    expect(screen).toHavePathname('/');
    expect(goalTomorrow().validFrom).toBe('2026-10-14');
    expect(world.plan.goalReached()).toEqual({ type: 'offen', goalWeightG: 76_000 });
  });
});

describe('Zugänglichkeit und Sprache', () => {
  test('alle drei Aktionen haben deutsche zugängliche Namen und mindestens 48 × 48 dp', async () => {
    await open();

    for (const action of [newGoal(), hold(), later()]) {
      const { width, height } = hitArea(action);
      expect(width).toBeGreaterThanOrEqual(48);
      expect(height).toBeGreaterThanOrEqual(48);
    }
  });

  describe('mit Schriftfaktor 2,0', () => {
    withDeviceConfig('schriftfaktor-2');

    test('bleiben Erfolgszustand und alle drei Aktionen erreichbar', async () => {
      await open();

      expect(screen.getByText('Zielgewicht von 76,0 kg erreicht')).toBeOnTheScreen();
      expect(newGoal()).toBeOnTheScreen();
      expect(hold()).toBeOnTheScreen();
      expect(later()).toBeOnTheScreen();
    });
  });

  describe('mit „Bewegung reduzieren“', () => {
    withDeviceConfig('reduzierte-bewegung');

    test('steht Momo begeistert in der Schlüsselpose still; die Feier selbst bewegt nichts', async () => {
      await open();
      await act(async () => undefined);

      expect(screen.getByRole('image', { name: 'Momo, Hüpfer, begeistert' })).toBeOnTheScreen();
      const isShared = (value: unknown) => typeof value === 'object' && value !== null && 'value' in value && 'modify' in value;
      const animated = screen.container.queryAll((node) => node.type.startsWith('sk') && Object.values(node.props).some(isShared));
      expect(animated).toEqual([]);
    });
  });
});

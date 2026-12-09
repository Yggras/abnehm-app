/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, screen, userEvent, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { createTestClock, type TestClock } from '@abnehm/clock/testing';
import type { Weekday } from '@abnehm/contracts/base';

import SettingsWeeklyPlan from '../app/settings/weekly_plan';
import { Button } from '../design';
import { withDeviceConfig } from '../design/testing/device-config';
import { hitArea } from '../design/testing/hit-area';
import { openTarget } from '../navigation';
import { berlin, wednesdayNoon } from '../plan/testing/today-world';
import { createGoalsWorld, type GoalsWorld } from './testing/goals-world';

jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

// Nachweis für #149: die Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitte 3, 4 und 10) mit der
// echten Routendatei und dem echten Plan-Modul über einer SQLite-Datei mit den Migrationen der App. Die
// Testuhr steht in Berlin am Mittwoch, 14.10.2026, 12:00. Ausgangsfall ist der Erstplan des Referenzfalls:
// Sport Di/Do/Sa, Wiegen montags, Sportwochenziel 150 Minuten.

const user = userEvent.setup();
let world: GoalsWorld;
let clock: TestClock;

afterEach(() => world.close());

async function open(plan: Parameters<GoalsWorld['saveInitialPlan']>[0] | null = {}) {
  clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  world = await createGoalsWorld(clock);
  if (plan !== null) await world.saveInitialPlan(plan);
  await renderRouter({ _layout: world.Layout, 'settings/weekly_plan': SettingsWeeklyPlan }, { initialUrl: '/settings/weekly_plan' });
  await act(async () => {});
}

const button = (name: string) => screen.getByRole('button', { name });
const slot = (weekday: string, place: number, baustein: string) => button(`${weekday}, Platz ${place}: ${baustein}`);
const save = () => button('Ab morgen übernehmen');
const sheet = () => screen.getByTestId('sheet');
const choice = (name: string | RegExp) => within(sheet()).getByRole('radio', { name });

/** Belegt einen Platz über das Auswahl-Sheet neu. */
async function assign(weekday: string, place: number, from: string, to: string) {
  await user.press(slot(weekday, place, from));
  await user.press(choice(new RegExp(`^${to}`)));
}

const upcoming = () => world.plan.settings().weeklyPlan.upcoming;

describe('Anzeige', () => {
  test('sieben Wochentage mit je drei Plätzen, die Schwelle der Sporteinheit und keine Fassung „ab morgen“', async () => {
    await open();

    expect(screen.getByRole('header', { name: 'Wochenplan' })).toBeOnTheScreen();
    for (const weekday of ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']) {
      expect(screen.getByRole('header', { name: weekday })).toBeOnTheScreen();
      expect(slot(weekday, 1, 'Ernährung erfasst')).toBeOnTheScreen();
      expect(slot(weekday, 2, 'Wasserziel')).toBeOnTheScreen();
    }
    expect(slot('Montag', 3, 'Gewogen')).toBeOnTheScreen();
    expect(slot('Dienstag', 3, 'Sporteinheit')).toBeOnTheScreen();
    expect(slot('Mittwoch', 3, 'Im Kalorienbudget')).toBeOnTheScreen();

    expect(screen.getByText('Eine Sporteinheit zählt ab 50 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 3 Sporttage.')).toBeOnTheScreen();
    expect(screen.queryByText(/^Ab morgen ändern sich/)).toBeNull();
    expect(save()).toBeDisabled();
  });

  test('ohne Plan: ein Hinweis statt des Editors', async () => {
    await open(null);

    expect(screen.getByText('Dein Wochenplan entsteht bei der Einrichtung.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Ab morgen übernehmen' })).toBeNull();
  });
});

describe('Live-Schwelle der Sporteinheit', () => {
  const weekdays: readonly Weekday[] = ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];

  test.each([
    [1, 'Eine Sporteinheit zählt ab 150 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 1 Sporttag.'],
    [2, 'Eine Sporteinheit zählt ab 75 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 2 Sporttage.'],
    [3, 'Eine Sporteinheit zählt ab 50 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 3 Sporttage.'],
    [4, 'Eine Sporteinheit zählt ab 38 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 4 Sporttage.'],
    [5, 'Eine Sporteinheit zählt ab 30 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 5 Sporttage.'],
    [6, 'Eine Sporteinheit zählt ab 25 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 6 Sporttage.'],
  ])('bei %i Sporttagen', async (count, text) => {
    await open({ sportDays: weekdays.slice(0, count), weighDay: 'sonntag' });

    expect(screen.getByText(text)).toBeOnTheScreen();
  });

  test('ohne Sporttag zeigt die Seite, dass es keine Schwelle gibt', async () => {
    await open({ sportDays: [] });

    expect(screen.getByText('Ohne Sporttag gibt es keine Mindestdauer für eine Sporteinheit. Dein Sportziel von 150 Minuten pro Woche bleibt.')).toBeOnTheScreen();
  });

  test('ändert sich beim Umbelegen sofort, und das Sheet nennt die Folge vor der Wahl', async () => {
    await open();

    await user.press(slot('Montag', 3, 'Gewogen'));
    expect(choice('Sporteinheit, eine Sporteinheit zählt dann ab 38 Minuten')).toBeOnTheScreen();
    await user.press(choice(/^Sporteinheit/));

    expect(slot('Montag', 3, 'Sporteinheit')).toBeOnTheScreen();
    expect(screen.getByText('Eine Sporteinheit zählt ab 38 Minuten: dein Sportziel von 150 Minuten pro Woche, verteilt auf 4 Sporttage.')).toBeOnTheScreen();

    for (const weekday of ['Dienstag', 'Donnerstag', 'Samstag']) await assign(weekday, 3, 'Sporteinheit', 'Im Kalorienbudget');
    await user.press(slot('Montag', 3, 'Sporteinheit'));
    expect(choice('Gewogen, dann gibt es keine Mindestdauer')).toBeOnTheScreen();
    await user.press(choice(/^Gewogen/));

    expect(screen.getByText('Ohne Sporttag gibt es keine Mindestdauer für eine Sporteinheit. Dein Sportziel von 150 Minuten pro Woche bleibt.')).toBeOnTheScreen();
  });
});

describe('Bausteinauswahl', () => {
  test('je Tag sind nur verschiedene Bausteine wählbar: die der anderen Plätze sind gesperrt und sagen, wo sie liegen', async () => {
    await open();

    await user.press(slot('Montag', 3, 'Gewogen'));

    expect(within(sheet()).getByRole('header', { name: 'Montag, Platz 3' })).toBeOnTheScreen();
    expect(choice('Ernährung erfasst, schon auf Platz 1')).toBeDisabled();
    expect(choice('Wasserziel, schon auf Platz 2')).toBeDisabled();
    expect(choice('Gewogen')).toBeChecked();
    expect(choice('Im Kalorienbudget')).toBeEnabled();
    expect(choice(/^Sporteinheit/)).toBeEnabled();
  });

  test('Platz 1 und 2 lassen sich ebenso umbelegen; die Auswahl schließt das Sheet', async () => {
    await open();

    await assign('Freitag', 1, 'Ernährung erfasst', 'Gewogen');

    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(slot('Freitag', 1, 'Gewogen')).toBeOnTheScreen();
    expect(screen.getByText('bisher: Ernährung erfasst, Wasserziel und Im Kalorienbudget')).toBeOnTheScreen();
    expect(save()).toBeEnabled();
  });

  test('„Änderungen verwerfen“ stellt den bisherigen Plan wieder her', async () => {
    await open();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');

    await user.press(button('Änderungen verwerfen'));

    expect(slot('Freitag', 3, 'Im Kalorienbudget')).toBeOnTheScreen();
    expect(save()).toBeDisabled();
  });
});

describe('Speichern ab morgen', () => {
  test('zwei Wiegetage: „Ab morgen übernehmen“ legt die Wochenplanversion ab morgen an und zeigt sie als „ab morgen“', async () => {
    await open();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');

    await user.press(save());

    expect(upcoming()).toEqual({
      validFrom: '2026-10-15',
      days: expect.objectContaining({ montag: ['ernaehrung_erfasst', 'wasserziel', 'gewogen'], freitag: ['ernaehrung_erfasst', 'wasserziel', 'gewogen'] }),
      changedWeekdays: ['freitag'],
    });
    expect(world.outbox().filter((operation) => operation.type === 'createWeeklyPlanVersion')).toHaveLength(2);
    expect(screen.getByText('Wochenplan gespeichert · gilt ab morgen')).toBeOnTheScreen();
    expect(screen.getByText('Ab morgen ändern sich Freitag. Deine Tagesziele für heute bleiben.')).toBeOnTheScreen();
    expect(save()).toBeDisabled();
    // Heute gilt weiter der bisherige Plan.
    expect(world.plan.settings().weeklyPlan.current?.days.freitag).toEqual(['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget']);
  });

  test('keine Wiegetage sind erlaubt, und ein erneutes Ändern am selben Tag ersetzt die bevorstehende Fassung', async () => {
    await open();
    await assign('Montag', 3, 'Gewogen', 'Im Kalorienbudget');
    await user.press(save());
    expect(upcoming()).toMatchObject({ changedWeekdays: ['montag'] });

    await assign('Sonntag', 3, 'Im Kalorienbudget', 'Sporteinheit');
    await user.press(save());

    expect(upcoming()).toMatchObject({
      validFrom: '2026-10-15',
      days: { montag: ['ernaehrung_erfasst', 'wasserziel', 'im_kalorienbudget'], sonntag: ['ernaehrung_erfasst', 'wasserziel', 'sporteinheit'] },
      changedWeekdays: ['montag', 'sonntag'],
    });
    expect(screen.getByText('Ab morgen ändern sich Montag und Sonntag. Deine Tagesziele für heute bleiben.')).toBeOnTheScreen();
    expect(world.outbox().filter((operation) => operation.type === 'createWeeklyPlanVersion')).toHaveLength(3);
  });

  test('am Folgetag gilt die Änderung, ohne Hinweis „ab morgen“', async () => {
    await open();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');
    await user.press(save());

    await act(async () => {
      clock.advanceBy(24 * 60 * 60 * 1_000);
      world.tick();
    });

    expect(screen.queryByText(/^Ab morgen ändern sich/)).toBeNull();
    expect(slot('Freitag', 3, 'Gewogen')).toBeOnTheScreen();
    expect(screen.queryByText(/^bisher:/)).toBeNull();
  });
});

describe('Verlassen mit ungesicherten Änderungen', () => {
  function Before() {
    return <Button label="Wochenplan öffnen" onPress={() => openTarget({ type: 'settings', section: 'weekly_plan' })} />;
  }

  async function openFromBefore() {
    clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
    world = await createGoalsWorld(clock);
    await world.saveInitialPlan();
    await renderRouter({ _layout: world.Layout, 'settings/index': Before, 'settings/weekly_plan': SettingsWeeklyPlan }, { initialUrl: '/settings' });
    await act(async () => {});
    await user.press(button('Wochenplan öffnen'));
  }

  test('fragt nach; „Ab morgen übernehmen“ legt die Fassung an und geht zurück', async () => {
    await openFromBefore();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');

    await user.press(button('Zurück'));
    expect(screen.getByText('Du hast deinen Wochenplan geändert, aber noch nicht übernommen.')).toBeOnTheScreen();
    await user.press(screen.getAllByRole('button', { name: 'Ab morgen übernehmen' }).at(-1)!);

    expect(upcoming()).toMatchObject({ changedWeekdays: ['freitag'] });
    expect(screen).toHavePathname('/settings');
  });

  test('„Verwerfen“ geht ohne neue Fassung zurück', async () => {
    await openFromBefore();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');

    await user.press(button('Zurück'));
    await user.press(button('Verwerfen'));

    expect(screen).toHavePathname('/settings');
    expect(upcoming()).toBeNull();
  });
});

describe('Zugänglichkeit und Sprache', () => {
  test('Plätze, Auswahl und Aktionen haben mindestens 48 × 48 dp', async () => {
    await open();
    await assign('Freitag', 3, 'Im Kalorienbudget', 'Gewogen');
    await user.press(slot('Montag', 3, 'Gewogen'));

    for (const action of [
      slot('Montag', 1, 'Ernährung erfasst'),
      slot('Sonntag', 3, 'Im Kalorienbudget'),
      choice('Gewogen'),
      choice(/^Sporteinheit/),
      save(),
      button('Änderungen verwerfen'),
    ]) {
      const { width, height } = hitArea(action);
      expect(width).toBeGreaterThanOrEqual(48);
      expect(height).toBeGreaterThanOrEqual(48);
    }
  });

  describe('mit Schriftfaktor 2,0', () => {
    withDeviceConfig('schriftfaktor-2');

    test('bleiben Plätze, Schwelle und Speichern erreichbar', async () => {
      await open();

      expect(slot('Sonntag', 3, 'Im Kalorienbudget')).toBeOnTheScreen();
      expect(screen.getByText(/^Eine Sporteinheit zählt ab 50 Minuten/)).toBeOnTheScreen();
      await assign('Sonntag', 3, 'Im Kalorienbudget', 'Gewogen');
      expect(save()).toBeEnabled();
    });
  });
});

import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import { randomUUID } from 'node:crypto';
import { Dimensions, StyleSheet, type TextStyle } from 'react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, LocalDate, TimeZone } from '@abnehm/contracts/base';
import { contractFixtures } from '@abnehm/contracts/fixtures';
import type { NutritionSnapshot } from '@abnehm/contracts/nutrition';

import { ClockProvider } from '../clock/clock-context';
import { insertPersonForTest } from '../daily-goals/testing/persisted';
import { textScale, type as typeTokens } from '../design';
import { hitArea } from '../design/testing/hit-area';
import { createLocalDatabases } from '../local-db/local-databases';
import { createBetterSqliteFiles } from '../local-db/testing/better-sqlite';
import { openTarget } from '../navigation';
import { MessageHostProvider } from '../shell/MessageHost';
import { createTodayRegistry, type TodayState } from '../shell/today-registry';
import { TodayContent } from '../shell/TodayScreen';
import { createSyncRegistry, createSyncWriter } from '../sync';
import { createNutrition, nutritionEntryEntity } from '.';
import { withoutNetwork } from './testing/without-network';

// Nachweis für #168 am gerenderten „Heute“: der Beitrag `nutrition.log` des echten Ernährungsmoduls über einer
// echten SQLite-Datei. Kalorienbudget und Haltemodus komponiert die Shell mit `nutrition.budget`; hier kommt er
// als Fixture-Beitrag aus #109 (Spezifikation 2, Abschnitt 10).

jest.mock('../navigation', () => ({ ...jest.requireActual('../navigation'), openTarget: jest.fn() }));

const user = userEvent.setup();
const philipp = EntityId.parse('0b3f9a52-6c1e-4d7a-9f20-1a5e8c4d2b01');
/** 8:30 in Berlin am Mittwoch, 14.10.2026. */
const clock = createTestClock({ instant: Instant.parse('2026-10-14T06:30:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });
/** Kalorienbudget 1.620 kcal mit Budgetvorschlag. */
const budget = contractFixtures.today!.NutritionBudgetReady!.valid['mit Budgetvorschlag'];

/** Hafer Flocken aus dem BLS 4.0 (C133000), Werte je 100 g wie im Asset. */
const oats: NutritionSnapshot = {
  name: 'Hafer Flocken', baseUnit: 'g', referenceAmount: 100_000, milliKcal: 348_000, proteinMg: 13_220, carbsMg: 53_300, fatMg: 6_650,
  portions: [], source: 'bls', attribution: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0',
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  jest.mocked(openTarget).mockClear();
});

/** „Heute“ mit dem Beitrag des Ernährungsmoduls und dem Budget-Fixture; die Person kommt erst auf Wunsch. */
async function renderToday({ withPerson = true }: { withPerson?: boolean } = {}) {
  const files = createBetterSqliteFiles();
  const databases = createLocalDatabases({ openSqlite: files.openSqlite, onError: (error) => { throw error; } });
  cleanups.push(() => {
    databases.lock();
    files.remove();
  });
  const database = await databases.open('konto_a');
  const arrive = () => database.transaction((tx) => insertPersonForTest(tx, philipp));
  if (withPerson) arrive();
  const newId = () => EntityId.parse(randomUUID());
  const nutrition = createNutrition({ ...withoutNetwork,
    database, clock, newId, persistence: { reevaluateDailyGoals() {} },
    writer: createSyncWriter({ registry: createSyncRegistry([nutritionEntryEntity]), clock, newId }),
  });
  const registry = createTodayRegistry();
  registry.register('ziele', 'nutrition.budget', { subscribe(listener) { listener({ type: 'ready', data: budget } as TodayState<'nutrition.budget'>); return () => {}; } });
  registry.register('ernaehrung', 'nutrition.log', nutrition.logToday(() => () => {}));
  await render(
    <ClockProvider clock={clock}>
      <MessageHostProvider>
        <TodayContent registry={registry} />
      </MessageHostProvider>
    </ClockProvider>,
  );
  await act(async () => {});
  const card = () => screen.getByTestId('today-slot-nutrition');
  const capture = (meal: 'fruehstueck' | 'snacks') => act(() => {
    nutrition.addEntry({ localDate: LocalDate.parse('2026-10-14'), meal, captureMethod: 'suche', foodRef: { type: 'bls', key: 'C133000' }, snapshot: oats, displayUnit: 'g', displayAmountMilli: 60_000 });
  });
  return { card, capture, arrive: () => act(arrive) };
}

describe('Ernährungskarte auf „Heute“', () => {
  it('lädt, bis die eigene Person da ist, und zeigt dann die Aufnahme 0 gegen das Budget', async () => {
    const { card, arrive } = await renderToday({ withPerson: false });
    expect(within(card()).getByText('Ernährung lädt …')).toBeOnTheScreen();

    await arrive();

    expect(within(card()).getByRole('header', { name: 'Ernährung' })).toBeOnTheScreen();
    expect(within(card()).getByLabelText('1.620 kcal übrig')).toBeOnTheScreen();
    expect(within(card()).getByText('0 von 1.620 kcal · Kalorienbudget')).toBeOnTheScreen();
  });

  it('folgt jeder neuen Erfassung ohne Neustart', async () => {
    const { card, capture } = await renderToday();

    await capture('fruehstueck');
    expect(within(card()).getByText('209 von 1.620 kcal · Kalorienbudget')).toBeOnTheScreen();
    await capture('snacks');

    // 2 × 208,8 kcal: gerundet wird die Tagessumme.
    expect(within(card()).getByLabelText('1.202 kcal übrig')).toBeOnTheScreen();
    expect(within(card()).getByText('418 von 1.620 kcal · Kalorienbudget')).toBeOnTheScreen();
    // Der Kalorienring der Shell folgt demselben Beitrag.
    expect(within(card()).getByRole('progressbar', { name: 'Kalorien heute' })).toHaveAccessibilityValue({ now: 418, max: 1620, text: '418 von 1.620 kcal' });
  });

  it('über dem Budget: „kcal drüber“ in Worten und am Ring, ohne Verlust-Framing', async () => {
    const { card, capture } = await renderToday();

    // 8 × 208,8 kcal = 1.670 kcal bei 1.620 kcal Budget.
    for (let entry = 0; entry < 8; entry++) await capture('snacks');

    expect(within(card()).getByLabelText('50 kcal drüber')).toBeOnTheScreen();
    expect(within(card()).getByRole('progressbar', { name: 'Kalorien heute' })).toHaveAccessibilityValue({ now: 1620, max: 1620, text: '1.670 von 1.620 kcal, 50 kcal drüber' });
    expect(within(card()).queryByText(/zu viel|verfehlt/)).not.toBeOnTheScreen();
  });

  it('öffnet das Tagesprotokoll über einen deutsch benannten Knopf mit 48 × 48 dp', async () => {
    const { card } = await renderToday();
    const open = within(card()).getByRole('button', { name: 'Tagesprotokoll öffnen' });

    const area = hitArea(open);
    expect(area.width >= 48 && area.height >= 48).toBe(true);
    await user.press(open);

    expect(openTarget).toHaveBeenLastCalledWith({ type: 'log' });
  });

  describe('Schriftfaktor 2,0', () => {
    const initial = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
    beforeEach(() => Dimensions.set({ window: { ...initial.window, fontScale: 2 }, screen: { ...initial.screen, fontScale: 2 } }));
    afterEach(() => Dimensions.set(initial));

    it('alle Texte der Karte wachsen mit, die großen Zahlen bis zu ihrer Grenze', async () => {
      const { card } = await renderToday();

      const limits = Object.entries(textScale.limit).map(([token, limit]) => [typeTokens[token as keyof typeof textScale.limit].fontSize, limit] as const);
      for (const text of within(card()).queryAllByText(/[\s\S]+/, { includeHiddenElements: true })) {
        const { fontSize } = StyleSheet.flatten(text.props.style as TextStyle) ?? {};
        expect(text.props.allowFontScaling).not.toBe(false);
        expect(text.props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(limits.find(([size]) => size === fontSize)?.[1] ?? textScale.max);
      }
    });
  });
});

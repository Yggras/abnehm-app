/// <reference types="expo-router/build/ts-declarations/expect" />
import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { startOfLocalDate } from '@abnehm/clock';
import { createTestClock } from '@abnehm/clock/testing';
import { LocalDate } from '@abnehm/contracts/base';
import type { LatestWeight, WeightRecorder } from '@abnehm/contracts/ports';

import SettingsGoals from '../app/settings/goals';
import { withDeviceConfig } from '../design/testing/device-config';
import { hitArea } from '../design/testing/hit-area';
import { berlin, draft, philipp, wednesdayNoon } from '../plan/testing/today-world';
import { createGoalsWorld, type GoalsWorld } from './testing/goals-world';

jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));
jest.mock('../design/native/DateTimePicker', () => jest.requireActual('../design/testing/text-date-time-picker'));

// Nachweis für #148: der Bereich „Körperdaten & Neuberechnung“ der Einstellungsseite „Ziele“
// (Spezifikation 1, Abschnitt 10) mit der echten Routendatei und dem echten Plan-Modul über einer
// SQLite-Datei mit den Migrationen der App. Letztes Tagesgewicht und Gewichtseinträge laufen über die
// Fixture-Adapter `WeightTrendReader` und `WeightRecorder` aus #104. Die Testuhr steht in Berlin am
// Mittwoch, 14.10.2026, 12:00. Ausgangsfall ist der Referenzfall: Frau, 35 Jahre, 168 cm, 80 kg, wenig
// aktiv, entspannt, Zielgewicht 76 kg, Budget 1.620 kcal.

const user = userEvent.setup();
let world: GoalsWorld;

afterEach(() => world.close());

/** Letztes Tagesgewicht am Dienstag, 13.10.2026. */
const weighed = (dayWeightG: number): Record<string, LatestWeight> => ({
  [philipp]: { lastDayWeight: { localDate: LocalDate.parse('2026-10-13'), dayWeightG }, dayWeightCount: 3, trend: { type: 'verfuegbar', trendG: dayWeightG } },
});

async function open({
  latest = weighed(80_000),
  plan = {},
  weightRecorder,
}: {
  latest?: Record<string, LatestWeight>;
  plan?: Parameters<GoalsWorld['saveInitialPlan']>[0];
  weightRecorder?: (recorder: WeightRecorder) => WeightRecorder;
} = {}) {
  const clock = createTestClock({ instant: wednesdayNoon, timeZone: berlin });
  world = await createGoalsWorld(clock, { latest, weightRecorder });
  await world.saveInitialPlan(plan);
  await renderRouter({ _layout: world.Layout, 'settings/goals': SettingsGoals }, { initialUrl: '/settings/goals' });
  await act(async () => {});
  await user.press(button('Neu berechnen'));
}

const row = (name: string) => screen.getByLabelText(name);
const button = (name: string) => screen.getByRole('button', { name });
const radio = (name: string) => screen.getByRole('radio', { name });
const field = (name: string) => screen.getByLabelText(name);
const save = () => button('Ab morgen übernehmen');
const typeInto = (name: string, text: string) => act(async () => fireEvent.changeText(field(name), text));
/** Gewichtseinträge außer dem Startgewicht des Erstplans. */
const recordedWeights = () => world.weightEntries().filter((entry) => entry.entryId !== draft.startWeightEntryId);

describe('Vergleich und Übernahme ab morgen', () => {
  test('Eingaben aus der Fassung und dem letzten Tagesgewicht; Ausgangswerte ändern nichts', async () => {
    await open();

    expect(screen.getByRole('header', { name: 'Körperdaten' })).toBeOnTheScreen();
    expect(radio('weiblich')).toBeChecked();
    expect(field('Größe')).toHaveProp('value', '168');
    expect(field('Aktuelles Gewicht')).toHaveProp('value', '80,0');
    expect(field('Aktuelles Gewicht')).toHaveProp('accessibilityHint', 'Dein letztes Tagesgewicht vom 13. Oktober 2026.');
    expect(radio('wenig aktiv, überwiegend sitzend')).toBeChecked();
    expect(radio('Schwanger oder stillend: Nein')).toBeChecked();
    expect(radio('Bekannte Essstörung: Nein')).toBeChecked();

    expect(row('Kalorienbudget pro Tag: 1.620 kcal, unverändert')).toBeOnTheScreen();
    expect(screen.getByText('Ändere eine Angabe, um neu zu berechnen.')).toBeOnTheScreen();
    expect(save()).toBeDisabled();
  });

  test('neu berechnete Werte stehen neben den bisherigen; erst „Ab morgen übernehmen“ legt die Fassung an', async () => {
    await open();

    await user.press(radio('mäßig aktiv, sitzend, zeitweise gehend oder stehend'));

    // 1.514 kcal × 1,6 = 2.422,4 kcal; − 500 = 1.922,4 → 1.920 kcal.
    expect(screen.getByRole('header', { name: 'Neu berechnet' })).toBeOnTheScreen();
    expect(row('Kalorienbudget pro Tag: 1.920 kcal, bisher 1.620 kcal')).toBeOnTheScreen();
    expect(row('Grundumsatz: 1.514 kcal, unverändert')).toBeOnTheScreen();
    expect(row('Gesamtumsatz: 2.422 kcal, bisher 2.120 kcal')).toBeOnTheScreen();
    expect(row('Untergrenze: 1.514 kcal, unverändert')).toBeOnTheScreen();
    expect(row('Tempo: entspannt, unverändert')).toBeOnTheScreen();
    expect(row('Haltemodus: aus, unverändert')).toBeOnTheScreen();
    expect(row('Zielgewicht erreicht: etwa Dezember 2026, unverändert')).toBeOnTheScreen();
    expect(world.goalVersions()).toHaveLength(1);

    await user.press(save());

    expect(world.goalVersions()).toEqual([
      expect.objectContaining({ validFrom: '2026-10-14', activityLevel: 'wenig_aktiv', calorieBudgetMilliKcal: 1_620_000 }),
      expect.objectContaining({ validFrom: '2026-10-15', activityLevel: 'maessig_aktiv', calorieBudgetMilliKcal: 1_920_000 }),
    ]);
    expect(recordedWeights()).toEqual([]);
    expect(screen.getByText('Ziele gespeichert · gelten ab morgen')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Ab morgen' })).toBeOnTheScreen();
    expect(row('Kalorienbudget pro Tag: 1.920 kcal, bisher 1.620 kcal')).toBeOnTheScreen();
  });

  test('„Abbrechen“ verwirft die Neuberechnung', async () => {
    await open();
    await typeInto('Größe', '170');

    await user.press(button('Abbrechen'));

    expect(button('Neu berechnen')).toBeOnTheScreen();
    expect(world.goalVersions()).toHaveLength(1);
  });

  test('ein Geburtsdatum unter 18 Jahren sperrt die Übernahme', async () => {
    await open();

    await act(async () => fireEvent.changeText(field('Geburtsdatum'), startOfLocalDate(LocalDate.parse('2010-01-01'), berlin)));

    expect(screen.getByText('Mit diesem Geburtsdatum bist du jünger als 18 Jahre. Für Minderjährige berechnet die App kein Kalorienbudget.')).toBeOnTheScreen();
    expect(save()).toBeDisabled();
  });
});

describe('Aktuelles Gewicht', () => {
  test('fehlt es, gibt die Person es ein, und „Ab morgen übernehmen“ legt einen manuellen Eintrag an', async () => {
    await open({ latest: {} });

    expect(field('Aktuelles Gewicht')).toHaveProp('value', '');
    expect(field('Aktuelles Gewicht')).toHaveProp('accessibilityHint', 'Du hast noch kein Gewicht eingetragen. Gib dein aktuelles ein, damit die App neu rechnen kann.');
    expect(save()).toBeDisabled();

    await typeInto('Aktuelles Gewicht', '79');
    expect(field('Aktuelles Gewicht')).toHaveProp(
      'accessibilityHint',
      'Du hast noch kein Gewicht eingetragen. Gib dein aktuelles ein, damit die App neu rechnen kann. Beim Übernehmen speichert die App es als neuen Gewichtseintrag.',
    );
    await user.press(save());

    expect(recordedWeights()).toEqual([expect.objectContaining({ personId: philipp, weightG: 79_000, measuredAt: wednesdayNoon })]);
    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', weightG: 79_000 });
  });

  test('ein geändertes Gewicht wird als Eintrag gespeichert und ab morgen gerechnet', async () => {
    await open();

    await typeInto('Aktuelles Gewicht', '78,5');
    // 10 × 78,5 + 1.050 − 175 − 161 = 1.499 kcal; × 1,4 = 2.098,6; − 500 = 1.598,6 → 1.600 kcal.
    expect(row('Kalorienbudget pro Tag: 1.600 kcal, bisher 1.620 kcal')).toBeOnTheScreen();
    await user.press(save());

    expect(recordedWeights()).toEqual([expect.objectContaining({ weightG: 78_500 })]);
    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', weightG: 78_500, calorieBudgetMilliKcal: 1_600_000 });
  });

  test('unter dem Zielgewicht gilt ab morgen der Haltemodus, mit Hinweis und Feld für ein neues Zielgewicht', async () => {
    await open();

    await typeInto('Aktuelles Gewicht', '75');

    expect(screen.getByText('Dein Zielgewicht liegt nicht unter deinem Gewicht von 75,0 kg. Ab morgen hältst du deshalb dein Gewicht. Für ein neues Ziel gib ein niedrigeres Zielgewicht ein.')).toBeOnTheScreen();
    expect(field('Zielgewicht')).toHaveProp('value', '76,0');
    expect(row('Haltemodus: an (selbst gewählt), bisher aus')).toBeOnTheScreen();
    await user.press(save());

    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', weightG: 75_000, maintenanceReason: 'gewaehlt', pace: null });
  });

  test('ein Wiederholen nach einem Fehler erzeugt keine Dublette', async () => {
    // Der Eintrag entsteht, aber die Antwort geht verloren, wie bei einem Abbruch nach dem Commit.
    let failOnce = true;
    await open({
      latest: {},
      weightRecorder: (recorder) => ({
        async recordManualWeight(input) {
          const recorded = await recorder.recordManualWeight(input);
          if (input.weightG === 79_000 && failOnce) {
            failOnce = false;
            throw new Error('Antwort verloren');
          }
          return recorded;
        },
      }),
    });
    await typeInto('Aktuelles Gewicht', '79');

    await user.press(save());
    expect(screen.getByText('Das hat nicht geklappt. Versuch es bitte noch einmal.')).toBeOnTheScreen();
    expect(world.goalVersions()).toHaveLength(1);

    await user.press(save());

    expect(recordedWeights()).toEqual([expect.objectContaining({ weightG: 79_000 })]);
    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', weightG: 79_000 });
  });

  test('lehnt der Tracker das Gewicht ab, nennt die Seite das und legt keine Fassung an', async () => {
    await open({
      weightRecorder: (recorder) => ({
        recordManualWeight: async (input) =>
          input.weightG === 79_000 ? { type: 'contract_error', error: { code: 'invalid_payload', retryable: false } } : recorder.recordManualWeight(input),
      }),
    });
    await typeInto('Aktuelles Gewicht', '79');

    await user.press(save());

    expect(screen.getByText('Dein Gewicht ließ sich nicht speichern. Prüfe es und versuch es noch einmal.')).toBeOnTheScreen();
    expect(world.goalVersions()).toHaveLength(1);
  });
});

describe('Sicherheitsangaben und Haltemodus', () => {
  test('„ja“ erzwingt ab morgen den Haltemodus; heute bleibt das Defizit', async () => {
    await open();

    await user.press(radio('Bekannte Essstörung: Ja'));

    expect(screen.getByText(/^Wegen einer bekannten Essstörung rechnet die App für dich ohne Kaloriendefizit/)).toBeOnTheScreen();
    expect(row('Kalorienbudget pro Tag: 2.120 kcal, bisher 1.620 kcal')).toBeOnTheScreen();
    expect(row('Tempo: Gewicht halten, bisher entspannt')).toBeOnTheScreen();
    expect(row('Haltemodus: an (Sicherheits-Check), bisher aus')).toBeOnTheScreen();
    await user.press(save());

    expect(world.goalVersions()).toEqual([
      expect.objectContaining({ validFrom: '2026-10-14', maintenanceReason: null, pace: 'entspannt' }),
      expect.objectContaining({ validFrom: '2026-10-15', maintenanceReason: 'sicherheits_check', pace: null, calorieBudgetMilliKcal: 2_120_000 }),
    ]);
  });

  test('mit „nein“ bleibt der Haltemodus ohne Tempo bestehen', async () => {
    await open({ plan: { pregnantOrBreastfeeding: true } });
    expect(radio('Schwanger oder stillend: Ja')).toBeChecked();

    await user.press(radio('Schwanger oder stillend: Nein'));

    expect(screen.getByText('Nach deinen Angaben kannst du wieder abnehmen. Wähle dazu ein Tempo. Ohne Tempo hältst du weiter dein Gewicht.')).toBeOnTheScreen();
    expect(radio('entspannt, etwa 0,5 kg pro Woche')).not.toBeChecked();
    expect(field('Zielgewicht')).toHaveProp('value', '76,0');
    expect(row('Haltemodus: an (selbst gewählt), bisher an (Sicherheits-Check)')).toBeOnTheScreen();
    expect(row('Kalorienbudget pro Tag: 2.120 kcal, unverändert')).toBeOnTheScreen();
    await user.press(save());

    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', maintenanceReason: 'gewaehlt', pace: null });
  });

  test('mit „nein“ und einem ausdrücklich gewählten Tempo endet der Haltemodus ab morgen', async () => {
    await open({ plan: { pregnantOrBreastfeeding: true } });

    await user.press(radio('Schwanger oder stillend: Nein'));
    await user.press(radio('entspannt, etwa 0,5 kg pro Woche'));

    expect(row('Haltemodus: aus, bisher an (Sicherheits-Check)')).toBeOnTheScreen();
    expect(row('Tempo: entspannt, bisher Gewicht halten')).toBeOnTheScreen();
    expect(row('Kalorienbudget pro Tag: 1.620 kcal, bisher 2.120 kcal')).toBeOnTheScreen();
    // 80 kg Trend − 76 kg Ziel bei 0,5 kg pro Woche: 8 Wochen ab morgen, also etwa Dezember 2026.
    expect(row('Zielgewicht erreicht: etwa Dezember 2026, bisher keine Prognose')).toBeOnTheScreen();
    await user.press(save());

    expect(world.goalVersions()[1]).toMatchObject({ validFrom: '2026-10-15', maintenanceReason: null, pace: 'entspannt', calorieBudgetMilliKcal: 1_620_000 });
  });
});

describe('Zugänglichkeit und Sprache', () => {
  test('Aktionen haben mindestens 48 × 48 dp', async () => {
    await open({ plan: { pregnantOrBreastfeeding: true } });
    await user.press(radio('Schwanger oder stillend: Nein'));

    for (const action of [
      radio('weiblich'),
      radio('männlich'),
      radio('aktiv, überwiegend gehend oder stehend'),
      radio('Schwanger oder stillend: Ja'),
      radio('Bekannte Essstörung: Nein'),
      radio('zügiger, etwa 0,75 kg pro Woche'),
      save(),
      button('Abbrechen'),
    ]) {
      const { width, height } = hitArea(action);
      expect(width).toBeGreaterThanOrEqual(48);
      expect(height).toBeGreaterThanOrEqual(48);
    }
  });

  describe('mit Schriftfaktor 2,0', () => {
    withDeviceConfig('schriftfaktor-2');

    test('bleiben Eingaben, Vergleich und Aktionen erreichbar', async () => {
      await open();

      await user.press(radio('aktiv, überwiegend gehend oder stehend'));
      expect(field('Aktuelles Gewicht')).toBeOnTheScreen();
      expect(row('Kalorienbudget pro Tag: 2.230 kcal, bisher 1.620 kcal')).toBeOnTheScreen();
      expect(save()).toBeEnabled();
    });
  });
});

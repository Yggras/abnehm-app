/**
 * @jest-environment ./jest/skia-environment.js
 */
import { screen, userEvent } from '@testing-library/react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { Instant, TimeZone } from '@abnehm/contracts/base';

import { openIslandScreen, tap } from './testing/island-screen';
import type { LaichkugelWorld } from './testing/laichkugel-world';
import type * as mockSkia from './testing/skia-mock';

// Nachweis für #206 an der Oberfläche: Momos Wunsch im Sheet „Ereignisse“ und der Schrank im Momo-Sheet, auf
// echter SQLite mit dem echten Spieldienst (Spezifikation 4, Abschnitte 6 und 9). Wunsch und Accessoires liegen
// lokal, wie der Pull sie ablegt; Philipp hat Bauen, seine Ecke beginnt bei `grundinsel:0:0`. Die Insel zeichnet
// der echte Skia-Code (CanvasKit), das native Sheet ersetzt der Test-Adapter `inline-sheet`.
jest.mock('@shopify/react-native-skia', () => jest.requireActual<typeof mockSkia>('./testing/skia-mock').skiaWithCanvasKit());
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const user = userEvent.setup();
const clock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  clock.set(Instant.parse('2026-10-14T12:00:00.000Z'));
});

const commandTypes = (world: LaichkugelWorld) => world.operations().flatMap((operation) => ('businessKey' in operation ? [operation.type] : []));
/** Momo steht auf der Lichtung (7, 7), am Start bei (184, 392); siehe `IslandView.test.tsx`. */
const openMomoSheet = () => tap({ x: 184, y: 392 });

test('Tracer Bullet: Momos Wunsch steht unter „Offene Wünsche“; nach einem Bau in die Ecke holt Philipp die Muschelkette in den Schrank', async () => {
  const world = await openIslandScreen(clock, cleanups, {
    energy: 5,
    arrange: (w) => void w.momoWishOnServer({ to: 'philipp', n: 1, accessoryKey: 'muschelkette' }),
  });

  await user.press(screen.getByRole('button', { name: 'Ereignisse' }));

  // Neu angekommen und zugleich ein offener Wunsch ohne Frist.
  expect(screen.getAllByText('Momo hat einen Wunsch')).toHaveLength(2);
  expect(screen.getByText('Stell etwas Neues in deine Ecke.')).toBeOnTheScreen();
  expect(screen.getByText('Bringt Muschelkette für Momos Schrank')).toBeOnTheScreen();
  expect(screen.getByText(/Bau etwas in deine Ecke/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Belohnung von Momo abholen' })).toBeNull();

  // Ein Holzweg in Philipps Ecke erfüllt den Wunsch, noch bevor der Server davon weiß.
  clock.advanceBy(60_000);
  expect(world.game.build({ fieldId: world.fieldId('grundinsel:0:0'), blueprintKey: 'holzweg' })).toMatchObject({ type: 'gebaut' });
  await user.press(await screen.findByRole('button', { name: 'Belohnung von Momo abholen' }));

  expect(screen.getByText('Muschelkette liegt jetzt in Momos Schrank')).toBeOnTheScreen();
  // Der Schrank liegt im Momo-Sheet; die Bestätigung sagt, wie man dorthin kommt (Impeccable-Kritik, P1).
  expect(screen.getByText('Tipp auf Momo, um den Schrank zu öffnen.')).toBeOnTheScreen();
  expect(screen.queryByText('Stell etwas Neues in deine Ecke.')).toBeNull();
  expect(commandTypes(world)).toEqual(['markEventsSeen', 'buildObject', 'claimEventReward']);
});

test('der Schrank im Momo-Sheet ist zuerst leer und erklärt, woher Accessoires kommen', async () => {
  await openIslandScreen(clock, cleanups, { energy: 0 });

  await openMomoSheet();

  expect(screen.getByRole('header', { name: 'Schrank' })).toBeOnTheScreen();
  expect(screen.getByText('Noch leer. Wenn Momo einen Wunsch hat und du ihn erfüllst, kommt ein Accessoire hinein.')).toBeOnTheScreen();
});

test('im Schrank legt Philipp Momo das Strohhütchen an und wieder ab; Momo trägt es sofort, auch offline', async () => {
  const world = await openIslandScreen(clock, cleanups, {
    energy: 0,
    arrange: (w) => {
      w.accessoryOnServer('strohhuetchen', 1);
      w.accessoryOnServer('muschelkette', 2);
    },
  });

  await openMomoSheet();

  expect(screen.getByText('Gehört euch beiden. Was du anlegst, sieht auch Anna.')).toBeOnTheScreen();
  expect(screen.getByText('Strohhütchen')).toBeOnTheScreen();
  expect(screen.getByText('Muschelkette')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Strohhütchen anlegen' }));

  expect(screen.getByText('Kopf · Trägt Momo')).toBeOnTheScreen();
  expect(screen.getAllByRole('image', { name: /^Momo, Kaulquappe, .*, trägt Strohhütchen$/ }).length).toBeGreaterThan(0);
  await user.press(screen.getByRole('button', { name: 'Muschelkette anlegen' }));
  expect(screen.getAllByRole('image', { name: /^Momo, Kaulquappe, .*, trägt Strohhütchen und Muschelkette$/ }).length).toBeGreaterThan(0);

  await user.press(screen.getByRole('button', { name: 'Strohhütchen ablegen' }));
  expect(screen.getByRole('button', { name: 'Strohhütchen anlegen' })).toBeOnTheScreen();
  expect(screen.getAllByRole('image', { name: /^Momo, Kaulquappe, .*, trägt Muschelkette$/ }).length).toBeGreaterThan(0);
  expect(commandTypes(world)).toEqual(['dressMomo', 'dressMomo', 'dressMomo']);
});

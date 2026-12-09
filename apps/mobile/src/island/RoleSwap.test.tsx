/**
 * @jest-environment ./jest/skia-environment.js
 */
import { screen, userEvent, within } from '@testing-library/react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { Instant, TimeZone } from '@abnehm/contracts/base';

import { openIslandScreen, tap } from './testing/island-screen';
import type { LaichkugelWorld } from './testing/laichkugel-world';
import type * as mockSkia from './testing/skia-mock';

// Nachweis für #196 an der Oberfläche: „Rollen tauschen“ im Momo-Sheet auf echter SQLite mit dem echten Spieldienst
// (Spezifikation 4, Abschnitte 2.5 und 7). Philipp hat Bauen, Anna Natur. Anträge und Entscheidungen sind offline
// nur vorgemerkt; getauscht wird auf dem Server. Die Insel zeichnet der echte Skia-Code (CanvasKit), das native
// Sheet ersetzt der Test-Adapter `inline-sheet`.
jest.mock('@shopify/react-native-skia', () => jest.requireActual<typeof mockSkia>('./testing/skia-mock').skiaWithCanvasKit());
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const user = userEvent.setup();
const clock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const commandsOf = (world: LaichkugelWorld) =>
  world.operations().flatMap((operation) => ('businessKey' in operation ? [[operation.type, (operation.payload as { decision?: string }).decision ?? null]] : []));
/** Momo steht auf der Lichtung (7, 7), am Start bei (184, 392); siehe `IslandView.test.tsx`. */
const openMomoSheet = () => tap({ x: 184, y: 392 });
const rolesSection = () => within(screen.getByTestId('rollen'));

test('Tracer Bullet: Philipp schlägt im Momo-Sheet den Rollentausch vor und zieht ihn wieder zurück', async () => {
  const world = await openIslandScreen(clock, cleanups, { energy: 0 });

  await openMomoSheet();

  expect(rolesSection().getByRole('header', { name: 'Rollen' })).toBeOnTheScreen();
  expect(rolesSection().getByText('Du: Bauen · Anna: Natur')).toBeOnTheScreen();
  expect(rolesSection().getByText('Was ihr gebaut habt, bleibt stehen.')).toBeOnTheScreen();
  await user.press(rolesSection().getByRole('button', { name: 'Rollen tauschen' }));

  expect(rolesSection().getByText('Vorschlag gesendet')).toBeOnTheScreen();
  expect(rolesSection().getByText('Anna entscheidet in „Wir“.')).toBeOnTheScreen();
  expect(rolesSection().queryByRole('button', { name: 'Rollen tauschen' })).toBeNull();
  expect(commandsOf(world)).toEqual([['requestSharedAction', null]]);

  await user.press(rolesSection().getByRole('button', { name: 'Zurückziehen' }));

  expect(rolesSection().getByRole('button', { name: 'Rollen tauschen' })).toBeOnTheScreen();
  expect(rolesSection().queryByText('Vorschlag gesendet')).toBeNull();
  expect(commandsOf(world)).toEqual([['requestSharedAction', null], ['decideSharedAction', 'zurueckziehen']]);
});

test('Annas Vorschlag: die Aktion auf „Wir“ öffnet das Momo-Sheet, Philipp nimmt an', async () => {
  const world = await openIslandScreen(clock, cleanups, { energy: 0, view: 'rollenwahl', arrange: (w) => void w.roleSwapOnServer('anna') });

  expect(await screen.findByTestId('rollen')).toBeOnTheScreen();
  expect(rolesSection().getByText('Anna möchte die Rollen tauschen')).toBeOnTheScreen();
  expect(rolesSection().getByText('Danach hast du Natur. Was ihr gebaut habt, bleibt stehen.')).toBeOnTheScreen();
  expect(rolesSection().queryByRole('button', { name: 'Zurückziehen' })).toBeNull();

  await user.press(rolesSection().getByRole('button', { name: 'Annehmen' }));

  expect(rolesSection().getByText('Angenommen')).toBeOnTheScreen();
  expect(rolesSection().getByText('Ihr tauscht, sobald deine Antwort gesichert ist.')).toBeOnTheScreen();
  expect(rolesSection().queryByRole('button', { name: 'Annehmen' })).toBeNull();
  expect(rolesSection().queryByRole('button', { name: 'Ablehnen' })).toBeNull();
  expect(commandsOf(world)).toEqual([['decideSharedAction', 'annehmen']]);
});

test('Annas Vorschlag ablehnen: danach kann Philipp selbst tauschen', async () => {
  const world = await openIslandScreen(clock, cleanups, { energy: 0, arrange: (w) => void w.roleSwapOnServer('anna') });
  await openMomoSheet();

  await user.press(rolesSection().getByRole('button', { name: 'Ablehnen' }));

  expect(rolesSection().queryByText('Anna möchte die Rollen tauschen')).toBeNull();
  expect(rolesSection().getByRole('button', { name: 'Rollen tauschen' })).toBeOnTheScreen();
  expect(commandsOf(world)).toEqual([['decideSharedAction', 'ablehnen']]);
});

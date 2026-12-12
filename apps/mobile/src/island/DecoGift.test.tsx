/**
 * @jest-environment ./jest/skia-environment.js
 */
import { screen, userEvent, within } from '@testing-library/react-native';

import { createTestClock } from '@abnehm/clock/testing';
import { EntityId, Instant, TimeZone } from '@abnehm/contracts/base';

import { openIslandScreen } from './testing/island-screen';
import type { LaichkugelWorld } from './testing/laichkugel-world';
import type * as mockSkia from './testing/skia-mock';

// Nachweis für #198: Deko schenken im Lager-Sheet des Tabs „Momo“ auf echter SQLite mit dem echten Spieldienst
// (Spezifikation 4, Abschnitt 7, „Lager“). Philipp hat eine Muschel aus einem Besucherwunsch und eine eingelagerte
// Laterne. Offline ist jeder Befehl nur vorgemerkt; was der Server daraus macht, belegt `deko-gift-app.test.ts`.
jest.mock('@shopify/react-native-skia', () => jest.requireActual<typeof mockSkia>('./testing/skia-mock').skiaWithCanvasKit());
jest.mock('../design/native/Sheet', () => jest.requireActual('../design/testing/inline-sheet'));

const user = userEvent.setup();
const clock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const commands = (world: LaichkugelWorld) =>
  world.operations().flatMap((operation) => ('businessKey' in operation ? [{ type: operation.type, payload: operation.payload }] : []));

async function openStorage(arrange?: (world: LaichkugelWorld) => void) {
  let muschel = EntityId.parse('00000000-0000-4000-8000-000000000000');
  const world = await openIslandScreen(clock, cleanups, {
    energy: 0,
    view: 'lager',
    arrange(world) {
      muschel = world.objectOnServer({ owner: 'philipp', fieldKey: null, catalogKey: 'muschel', origin: 'besucher' });
      world.objectOnServer({ owner: 'philipp', fieldKey: null, catalogKey: 'laterne' });
      arrange?.(world);
    },
  });
  return { world, muschel, list: within(screen.getByTestId('lager')) };
}

test('Tracer Bullet: Philipp verschenkt die Muschel; sie ist vorgemerkt, nicht platzierbar, und Zurückziehen macht sie wieder frei', async () => {
  const { world, muschel, list } = await openStorage();
  expect(list.getByRole('button', { name: 'Muschel platzieren' })).toBeOnTheScreen();

  await user.press(list.getByRole('button', { name: 'Muschel an Anna verschenken' }));

  expect(list.getByText('Vorgemerkt für Anna · Anna entscheidet in „Wir“')).toBeOnTheScreen();
  expect(list.queryByRole('button', { name: 'Muschel platzieren' })).toBeNull();
  expect(list.queryByRole('button', { name: 'Muschel an Anna verschenken' })).toBeNull();
  const [request] = commands(world);
  expect(request).toEqual({ type: 'requestSharedAction', payload: { type: 'deko_schenken', actionId: expect.any(String), payload: { islandObjectId: muschel, decoKey: 'muschel' } } });
  // Auch der Spieldienst platziert ein vorgemerktes Stück nicht.
  expect(world.game.place(muschel, { type: 'feld', fieldId: world.fieldId('grundinsel:2:2') })).toEqual({ type: 'verboten', reason: 'vorgemerkt' });

  await user.press(list.getByRole('button', { name: 'Geschenk Muschel zurückziehen' }));

  expect(list.getByRole('button', { name: 'Muschel platzieren' })).toBeOnTheScreen();
  expect(list.getByRole('button', { name: 'Muschel an Anna verschenken' })).toBeOnTheScreen();
  expect(commands(world)).toEqual([
    request,
    { type: 'decideSharedAction', payload: { actionId: (request!.payload as { actionId: string }).actionId, decision: 'zurueckziehen', timeZone: 'Europe/Berlin' } },
  ]);
});

test('mit Energie Gebautes bietet kein „Verschenken“, nur „Platzieren“', async () => {
  const { list } = await openStorage();

  expect(list.getByRole('button', { name: 'Laterne platzieren' })).toBeOnTheScreen();
  expect(list.queryByRole('button', { name: 'Laterne an Anna verschenken' })).toBeNull();
});

test('ein vom Server bestätigtes Geschenk ist nach dem Pull weiter vorgemerkt', async () => {
  const { list } = await openStorage((world) => {
    const treibholz = world.objectOnServer({ owner: 'philipp', fieldKey: null, catalogKey: 'treibholz', origin: 'besucher' });
    world.decoGiftOnServer({ by: 'philipp', islandObjectId: treibholz, decoKey: 'treibholz' });
  });

  expect(list.getByRole('button', { name: 'Geschenk Treibholz zurückziehen' })).toBeOnTheScreen();
  expect(list.queryByRole('button', { name: 'Treibholz platzieren' })).toBeNull();
});

test('Geschenk von Anna: die Route `momo` mit `view: lager` zeigt es oben mit Annehmen und Ablehnen; die Annahme ist vorgemerkt', async () => {
  let actionId = '';
  const { world, list } = await openStorage((world) => {
    const seestern = world.objectOnServer({ owner: 'anna', fieldKey: null, catalogKey: 'seestern', origin: 'besucher' });
    actionId = world.decoGiftOnServer({ by: 'anna', islandObjectId: seestern, decoKey: 'seestern' });
  });

  expect(list.getByRole('header', { name: 'Geschenke für dich' })).toBeOnTheScreen();
  const gift = within(list.getByTestId('geschenk-fuer-dich'));
  expect(gift.getByText('Seestern')).toBeOnTheScreen();
  expect(gift.getByText('Geschenk von Anna')).toBeOnTheScreen();
  expect(gift.getByRole('button', { name: 'Seestern ablehnen' })).toBeOnTheScreen();

  await user.press(gift.getByRole('button', { name: 'Seestern annehmen' }));

  expect(gift.getByText('Angenommen · kommt in dein Lager, sobald deine Antwort gesichert ist')).toBeOnTheScreen();
  expect(gift.queryByRole('button', { name: 'Seestern annehmen' })).toBeNull();
  expect(commands(world)).toEqual([{ type: 'decideSharedAction', payload: { actionId, decision: 'annehmen', timeZone: 'Europe/Berlin' } }]);
});

test('ablehnen: das Geschenk verschwindet aus dem Lager', async () => {
  const { list } = await openStorage((world) => {
    const seestern = world.objectOnServer({ owner: 'anna', fieldKey: null, catalogKey: 'seestern', origin: 'besucher' });
    world.decoGiftOnServer({ by: 'anna', islandObjectId: seestern, decoKey: 'seestern' });
  });

  await user.press(list.getByRole('button', { name: 'Seestern ablehnen' }));

  expect(list.queryByText('Seestern')).toBeNull();
  expect(list.queryByRole('header', { name: 'Geschenke für dich' })).toBeNull();
});

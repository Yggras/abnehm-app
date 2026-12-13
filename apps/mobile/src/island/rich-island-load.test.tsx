/**
 * @jest-environment ./jest/skia-environment.js
 */
import { render, screen } from '@testing-library/react-native';
import { createTestClock } from '@abnehm/clock/testing';
import { Instant, TimeZone } from '@abnehm/contracts/base';
import { spaeteBauten } from '@abnehm/contracts/seeds';
import { areaUnlockAt, sidesOf } from '@abnehm/game-rules/areas';
import { gameCatalog } from '@abnehm/game-rules/content';

import { IslandView } from './IslandView';
import { islandLayout } from './layout';
import { IslandHost } from './testing/island-host';
import { richIsland } from './testing/rich-island';
import type * as mockSkia from './testing/skia-mock';

// Lastrahmen (Spezifikation 4, Abschnitt 7): Die Produktgrafik bleibt unter dem Lastprofil des Spikes,
// 1.382 gezeichnete Elemente und 157 Animationen (spikes/insel-rendering/RESULTS.md). Gezählt wird die
// volle Insel mit dem echten Skia-Code; die Leistung auf den Geräten misst #221.
jest.mock('@shopify/react-native-skia', () => jest.requireActual<typeof mockSkia>('./testing/skia-mock').skiaWithCanvasKit());

const clock = createTestClock({ instant: Instant.parse('2026-10-14T12:00:00.000Z'), timeZone: TimeZone.parse('Europe/Berlin') });

test('die volle Insel steht nach den Spielregeln auf Level 6 mit 56 und 81 Prozent', () => {
  const { halves } = richIsland();

  expect(halves.level).toBe(6);
  expect([halves.own.halfPercent, halves.partner.halfPercent]).toEqual([56, 81]);
});

test('die volle Insel zeichnet weniger Elemente und Animationen als der Spike', async () => {
  await render(
    <IslandHost clock={clock}>
      <IslandView {...richIsland()} onOpen={jest.fn()} />
    </IslandHost>,
  );

  // Gezeichnet ist jedes Skia-Element außer Gruppen; animiert ist, was einen Shared Value als Prop trägt.
  const nodes = screen.container.queryAll((node) => node.type.startsWith('sk'));
  const drawn = nodes.filter((node) => node.type !== 'skGroup');
  const isShared = (value: unknown) => typeof value === 'object' && value !== null && 'value' in value && 'modify' in value;
  const animated = nodes.filter((node) => Object.values(node.props).some(isShared));

  // Gemessen am 12.12.2026 mit allen sieben Gebieten unter Nebel und gebündeltem Boden (#205): 140 Elemente, 26 animierte
  // Gruppen. Vorher (29.10.2026, ein Pfad je Feld): 431 Elemente mit einem Gebiet unter Nebel.
  expect(drawn.length).toBeGreaterThan(100);
  expect(drawn.length).toBeLessThan(1382);
  expect(animated.length).toBeGreaterThan(0);
  expect(animated.length).toBeLessThan(157);
});

// Nachweis für #205 (Spezifikation 4, Abschnitt 7: „Sobald Inhalte deutlich darüber liegen, wird erneut gemessen“): die
// Insel aus `endlos-49` mit allen sieben Gebieten, dem ersten endlosen Gebiet und den Bauten des Seeds samt Aufwertungen.
test('die voll freigeschaltete Insel auf Level 49 bleibt im Lastrahmen des Spikes', async () => {
  const rich = richIsland();
  const base = rich.island.fields.map(({ key, ownerPersonId }) => ({ key, ownerPersonId }));
  const sides = sidesOf(gameCatalog, base)!;
  const unlocks = Array.from({ length: 49 }, (_, index) => areaUnlockAt(gameCatalog, { level: index + 1, sides })).filter((unlock) => unlock !== null);
  const blueprints = new Map(gameCatalog.blueprints.map((blueprint) => [blueprint.key, blueprint]));
  const objects = spaeteBauten(49).map((build, index) => ({
    id: `objekt-${index}`,
    fieldKey: build.fieldKey,
    art: blueprints.get(build.blueprintKey)!.art[build.upgradedAt?.length ?? 0]!,
    ownerPersonId: build.personId,
  }));
  const island = {
    ...rich.island,
    ...islandLayout(gameCatalog, { fields: [...base, ...unlocks.flatMap((unlock) => unlock.fields)], unlockedAreas: unlocks.map((unlock) => unlock.area.key) }),
    objects,
  };
  expect(island.fog).toEqual([]);
  expect(island.fields).toHaveLength(192 + 7 * 80 + 32 + 80);

  await render(
    <IslandHost clock={clock}>
      <IslandView {...rich} island={island} onOpen={jest.fn()} />
    </IslandHost>,
  );

  const nodes = screen.container.queryAll((node) => node.type.startsWith('sk'));
  const drawn = nodes.filter((node) => node.type !== 'skGroup');
  // Gemessen am 12.12.2026: 795 Elemente, davon der Großteil in den 52 Objekten; der Boden ist gebündelt (`ground-paths.ts`).
  expect(drawn.length).toBeLessThan(1382);
});

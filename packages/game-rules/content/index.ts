import type { GameCatalog } from '../src/catalog.ts';
import { accessories } from './accessories.ts';
import { areaBlueprints, areaDeko, areas, landscapeTemplates } from './areas.ts';
import { baseIsland } from './base-island.ts';
import { challengeDeko, challengeTemplates } from './challenges.ts';
import { bauenLevels } from './levels-bauen.ts';
import { naturLevels } from './levels-natur.ts';
import { firstExpansion, firstProject, startBlueprints } from './start.ts';
import { visitorBlueprints, visitorDeko, visitorTemplates } from './visitors.ts';

// Der ausgelieferte Spielkatalog (Spezifikation 4, Abschnitt 4). Jede Änderung erhöht `version` und
// legt mit `npm run catalog:snapshot --workspace @abnehm/game-rules` den Schnappschuss dazu an.

export const gameCatalog: GameCatalog = {
  version: 9,
  blueprints: [...startBlueprints, ...visitorBlueprints, ...areaBlueprints, ...bauenLevels.blueprints, ...naturLevels.blueprints],
  levelUnlocks: [...bauenLevels.unlocks, ...naturLevels.unlocks],
  baseIsland,
  areas: [...areas],
  landscapeTemplates: [...landscapeTemplates],
  deko: [...visitorDeko, ...challengeDeko, ...areaDeko],
  visitorTemplates: [...visitorTemplates],
  accessories: [...accessories],
  projects: [firstProject],
  projectExpansions: [firstExpansion],
  challengeTemplates: [...challengeTemplates],
};

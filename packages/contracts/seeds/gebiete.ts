import { areaUnlockAt } from '@abnehm/game-rules/areas';
import { indexCatalog, type Blueprint } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';
import { hatching } from '@abnehm/game-rules/hatching';
import { basePrice, upgradePrice } from '@abnehm/game-rules/prices';
import { levelThreshold } from '@abnehm/game-rules/progress';
import { unlocksAt } from '@abnehm/game-rules/unlocks';

import { LocalDate } from '../src/base.ts';
import { addDays } from '../src/calendar.ts';
import { buildSeedState, type SeedEntity, type SeedPart } from './build.ts';
import { gekoppeltExtensions, gekoppeltPartsBuilt, verlaufPersonen } from './gekoppelt.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedManifest, type SeedState } from './manifest.ts';
import { areaEntities, areaIntent, levelEvent, levelIntent, shownLevels } from './spiel.ts';
import { energieverlaufPart, gekoppeltBauten, progressOf, reachedLevels, type SeedBuild } from './spielverlauf.ts';

// Szenarien „Gebiet bei Level 43“ und „endloses Gebiet bei 49“ (Spezifikation 4, Abschnitt 13; #205), mit denselben
// IDs, derselben Uhr und derselben Zone wie `gekoppelt`:
//
// - `gebiet-43`: Die Insel hat mit dem letzten Bau Level 43 erreicht. Alle sieben Gebiete sind freigeschaltet, zuletzt
//   das Lagunenriff mit dem Lagunendrachen. Die Entdeckungen der Gebiete 1–6 haben beide gesehen und ihre Deko abgeholt,
//   die des Lagunenriffs wartet. Beide Geräte haben Level 43 auf „Heute“ schon gefeiert, Momo im Tab „Momo“ aber
//   zuletzt auf Level 42: Beim nächsten Öffnen verwandelt sich der Flügling in den Lagunendrachen, danach zieht der
//   Nebel vom Lagunenriff ab.
// - `endlos-49`: dieselbe Insel sechs Level weiter. Mit Level 49 kam das erste endlose Gebiet aus der Vorlage
//   „Wiesenland“, ohne neue Form und ohne Deko; seine Entdeckung haben beide noch nicht gesehen. Die Verwandlung zum
//   Lagunendrachen liegt hinter ihnen.
//
// Level 43 braucht je Person 1.070 verbaute Energie, Level 49 1.250 (Levelkurve aus Spezifikation 4, Abschnitt 3).
// Gutschriften gibt es höchstens 4 je Tag (Spezifikation 0), seit dem Zielstart also höchstens 52. Deshalb beginnt der
// Energieverlauf nur in diesen beiden Szenarien schon 310 Tage vor dem Zielstart (Nutzerentscheidung in #205): Energie
// und Level stimmen wie in allen anderen Seeds, auch die Schutzgrenze des Servers. Nicht stimmig ist, dass diese
// Tagesziele vor der Kontoerstellung am 01.10.2026 liegen; Konten und Zielversionen bleiben die aus `gekoppelt`.
//
// Die Bauten nach `gekoppelt` entstehen vom 12. bis 14.10. nach denselben Spielregeln wie auf dem Server: Wer weniger
// verbaut hat, baut als Nächstes, und zwar den teuersten freigeschalteten Bauplan seiner Rolle, so weit aufgewertet,
// wie es bis zu seinem Ziel passt. Gebaut wird im zuletzt freigeschalteten Gebiet mit freien Feldern. So reichen rund
// 30 Objekte je Person statt rund 90, und die Insel bleibt im Lastrahmen des Spikes. Alle Werte sind erfunden.

const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const iphone = seedInstallations.philippIphone.key;
const android = seedInstallations.annaAndroid.key;
const now = seedClock.instant;
const catalog = indexCatalog(gameCatalog);

/** Tage des langen Verlaufs: 310 Tage bis zum Tag vor dem Zielstart, vom 25.11.2025 bis zum 30.09.2026. */
const vorgeschichteTage: readonly LocalDate[] = Array.from({ length: 310 }, (_, index) => LocalDate.parse(addDays(seedDays.zielstart, index - 310)));

/** Der lange Energieverlauf: dieselben Wochenpläne und Schwellen wie seit dem Zielstart, je Tag 4 Energie. */
const vorgeschichte: SeedPart = energieverlaufPart(
  verlaufPersonen.map((person) => ({ ...person, goalsFrom: `${vorgeschichteTage[0]}T05:00:00.000Z` })),
  vorgeschichteTage,
  seedIds.dailyGoal.vorgeschichte,
);

/** Seite a gehört Philipp (Bauen), Seite b Anna (Natur), wie beim Schlüpfen in `gekoppelt`. */
const sides = { a: philipp, b: anna } as const;
const roleOf = (personId: string): 'bauen' | 'natur' => (personId === philipp ? 'bauen' : 'natur');

/** Was ein Bauplan samt 0, 1 oder 2 Aufwertungen kostet. */
function costs(blueprint: Blueprint): readonly [number, number, number] {
  const base = basePrice(blueprint);
  return [base, base + upgradePrice(blueprint, 2), base + upgradePrice(blueprint, 2) + upgradePrice(blueprint, 3)];
}

/** Baupläne einer Rolle, die die Insel bis Level `level` freigeschaltet hat (Start, Level und Entdeckung). */
function unlockedBlueprints(role: 'bauen' | 'natur', level: number): Blueprint[] {
  const keys = new Set(Array.from({ length: level }, (_, index) => unlocksAt(gameCatalog, index + 1).blueprints.map(({ key }) => key)).flat());
  return [...keys].flatMap((key) => {
    const found = catalog.find('bauplan', key);
    return found.type === 'found' && found.entry.role === role ? [found.entry] : [];
  });
}

/** Die Felder einer Person je Gebiet in Freischaltreihenfolge bis Level `level`, zuerst die der Grundinsel. */
function regionsOf(personId: string, level: number): string[][] {
  const base = hatching(gameCatalog, { proposerPersonId: anna, proposerRole: 'natur', partnerPersonId: philipp }).fields;
  const areas = Array.from({ length: level }, (_, index) => areaUnlockAt(gameCatalog, { level: index + 1, sides })).flatMap((unlock) => (unlock === null ? [] : [unlock.fields]));
  return [base, ...areas].map((fields) => {
    const own = fields.filter((field) => field.ownerPersonId === personId).map((field) => field.key);
    // Verteilt statt in einem Block: jedes siebte Feld, reihum (7 ist teilerfremd zu 40 und 60).
    return own.map((_, index) => own[(index * 7) % own.length]!);
  });
}

/** Ziel je Person: über der Schwelle des Levels, aber unter der des nächsten; die Hälften sind dann 40 % und 66 % voll. */
const aimFor = (level: number) => ({ [philipp]: levelThreshold(level) + 12, [anna]: levelThreshold(level) + 20 });

/** Ein UTC-Zeitpunkt mit ganzen Minuten, `minutes` später. */
function plusMinutes(instant: string, minutes: number): string {
  const total = Number(instant.slice(11, 13)) * 60 + Number(instant.slice(14, 16)) + minutes;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${addDays(instant.slice(0, 10), Math.floor(total / 1440))}T${pad(Math.floor((total % 1440) / 60))}:${pad(total % 60)}${instant.slice(16)}`;
}

/** Zeitpunkt des n-ten Baus nach `gekoppelt`: ab dem 12.10., 06:00 UTC, alle 5 Minuten; die Aufwertungen 1 und 2 Minuten danach. */
const slot = (n: number, minute = 0) => plusMinutes('2026-10-12T06:00:00.000Z', 5 * n + minute);

/** Die Bauten bis Level `level`: die aus `gekoppelt`, dann die nach den Regeln oben. */
export function spaeteBauten(level: number): SeedBuild[] {
  const builds: SeedBuild[] = [...gekoppeltBauten];
  const aim = aimFor(level);
  const used = new Set(builds.map((build) => build.fieldKey));
  const total = (personId: string) => builds.filter((build) => build.personId === personId).reduce((sum, build) => sum + costOf(build), 0);
  for (let n = 0; ; n += 1) {
    const remaining = [philipp, anna].map((personId) => ({ personId, left: aim[personId]! - total(personId) })).filter(({ left }) => left > 0);
    if (remaining.length === 0) break;
    const { personId, left } = remaining.sort((x, y) => total(x.personId) - total(y.personId))[0]!;
    const current = progressOf(builds).level;
    const options = unlockedBlueprints(roleOf(personId), current).flatMap((blueprint) =>
      costs(blueprint).map((cost, upgrades) => ({ blueprint, cost, upgrades })).filter(({ cost }) => cost <= left),
    );
    const best = options.sort((x, y) => y.cost - x.cost || x.upgrades - y.upgrades)[0]!;
    const region = regionsOf(personId, current).reverse().find((fields) => fields.some((key) => !used.has(key)))!;
    const fieldKey = region.find((key) => !used.has(key))!;
    used.add(fieldKey);
    const upgradedAt = [slot(n, 1), slot(n, 2)].slice(0, best.upgrades);
    builds.push({
      personId,
      fieldKey,
      blueprintKey: best.blueprint.key,
      at: slot(n),
      ...(upgradedAt.length === 0 ? {} : { upgradedAt: upgradedAt as [string] | [string, string] }),
    });
  }
  return builds;
}

function costOf(build: SeedBuild): number {
  const found = catalog.find('bauplan', build.blueprintKey);
  if (found.type !== 'found') throw new Error(`Seed: unbekannter Bauplan ${build.blueprintKey}`);
  return costs(found.entry)[build.upgradedAt?.length ?? 0];
}

/**
 * Was der Server mit den erreichten Leveln geschrieben hat, über `gekoppelt` hinaus: je Level das Ereignis
 * „Levelaufstieg“ (#200), an Formlevels und ab 49 alle 6 Level Gebiet und Entdeckung (#204). Ältere Entdeckungen haben
 * beide zehn Minuten nach der Freischaltung gesehen und ihre Deko abgeholt; die neueste ist offen.
 */
function levelHistory(builds: readonly SeedBuild[]): SeedPart {
  const reached = reachedLevels(builds);
  const withArea = reached.filter(({ level }) => areaUnlockAt(gameCatalog, { level, sides }) !== null);
  const newest = withArea.at(-1)?.level;
  const unlocked = new Set<string>(hatching(gameCatalog, { proposerPersonId: anna, proposerRole: 'natur', partnerPersonId: philipp }).blueprints.map(({ key }) => key));
  const entities: SeedEntity[] = [];
  for (const { level, at } of reached) {
    for (const { key } of unlocksAt(gameCatalog, level).blueprints.filter((blueprint) => blueprint.reason === 'level')) unlocked.add(key);
    entities.push(levelEvent(level, at));
    if (!withArea.some((area) => area.level === level)) continue;
    const later = plusMinutes(at, 10);
    entities.push(...areaEntities(level, { at, claim: level === newest ? null : { seenAt: later, claimedAt: later }, unlockedBefore: new Set(unlocked) }));
    for (const { key } of unlocksAt(gameCatalog, level).blueprints) unlocked.add(key);
  }
  return { area: 'spiel', entities };
}

/** Der Stand eines Szenarios: `gekoppelt` mit den Bauten bis `level`, dem langen Verlauf und der Levelgeschichte. */
function stateAt(level: number, shown: Readonly<{ celebrated: number; transformed: number }>): SeedState {
  const builds = spaeteBauten(level);
  const devices = { [iphone]: { personId: philipp, cursor: 'latest' }, [android]: { personId: anna, cursor: 'latest' } } as const;
  const state = buildSeedState({ parts: [...gekoppeltPartsBuilt(builds), vorgeschichte, levelHistory(builds)], createdAt: now, devices });
  const last = reachedLevels(builds).at(-1)!;
  const intents = [philipp, anna].sort().flatMap((personId) => [levelIntent(level, personId, last.at), areaIntent(level, personId, last.at)]);
  const withIntents = { ...state, server: { ...state.server, notification_intent: intents } };
  return shownLevels(withIntents, shown, last.at);
}

/** Einmal berechnet, beim ersten Zugriff: Jedes Szenario hat rund 15.000 Zeilen (Aufbau und Prüfung dauern Sekunden). */
function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** Manifest eines Szenarios: Ein Sync ändert nichts. */
const manifestAt = (scenario: 'gebiet-43' | 'endlos-49', level: number, shown: Readonly<{ celebrated: number; transformed: number }>) =>
  once(() => {
    const state = stateAt(level, shown);
    return SeedManifest.parse({
      formatVersion: 1,
      scenario,
      revision: 1,
      clock: seedClock,
      localDates: seedDays,
      catalogVersion: null,
      accounts: [seedAccounts.philipp, seedAccounts.anna],
      installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
      initial: state,
      steps: [{ type: 'sync', installation: iphone }],
      target: state,
      extensions: gekoppeltExtensions,
    });
  });

/** `gebiet-43`, lazy: `seedManifests` liest es erst beim Zugriff, damit nicht jeder Import die Kosten trägt. */
export const gebiet43Manifest = manifestAt('gebiet-43', 43, { celebrated: 43, transformed: 42 });

/** `endlos-49`, lazy wie `gebiet43Manifest`. */
export const endlos49Manifest = manifestAt('endlos-49', 49, { celebrated: 49, transformed: 49 });

import { indexCatalog } from '@abnehm/game-rules/catalog';
import { gameCatalog } from '@abnehm/game-rules/content';
import { hatching } from '@abnehm/game-rules/hatching';
import { basePrice, upgradePrice } from '@abnehm/game-rules/prices';
import { islandProgress } from '@abnehm/game-rules/progress';
import { unlocksAt } from '@abnehm/game-rules/unlocks';

import { addDays, isoWeekdayIndex } from '../src/calendar.ts';
import { energyBookingId } from '../src/energy.ts';
import { EntityId, LocalDate, weekdayOf, type BausteinKey } from '../src/base.ts';
import { islandContentId } from '../src/island-records.ts';
import type { SeedEntity, SeedPart } from './build.ts';
import { seedDays, seedIds } from './ids.ts';
import { seedCompletion, seedDailyBonus, seedDailyGoals, type SeedWeeklyPlan } from './rows.ts';

// Spielverlauf von Philipp und Anna (Spezifikation 4, Abschnitt 13; #191): wie viel Energie sie seit dem
// Zielstart gesammelt und was sie davon auf der Insel verbaut haben. Objekte, Buchungen und der
// Inselfortschritt entstehen mit denselben Spielregeln wie auf dem Server (Preise, Levelkurve), damit die
// Seeds dieselben Zeilen ergeben wie `buildObject`.
//
// `gekoppelt` steht damit auf Level 3 mit 23 Energie statt auf Level 6 wie im Design-System (Annahme 2):
// Level 6 bräuchte 88 Gutschriften für Philipp, seit dem Zielstart gibt es höchstens 53
// (Nutzerentscheidung in #191). Alle Werte sind erfunden.

const catalog = indexCatalog(gameCatalog);
const philipp = seedIds.person.philipp;
const anna = seedIds.person.anna;
const couplingId = seedIds.coupling.philippAnna;
const islandId = seedIds.island.philippAnna;

/** Die Tage vom Zielstart bis gestern: 01.10. bis 13.10.2026. */
export const verlaufTage: readonly LocalDate[] = Array.from({ length: 13 }, (_, index) => LocalDate.parse(addDays(seedDays.zielstart, index)));

/** Letzter Sonntag eines Monats als lokales Datum. */
function lastSunday(year: number, month: number): string {
  const last = addDays(`${year}-${String(month + 1).padStart(2, '0')}-01`, -1);
  return addDays(last, -((isoWeekdayIndex(last) + 1) % 7));
}

/**
 * Beginn des Folgetags in Berlin: in der Sommerzeit (UTC+2, vom letzten Sonntag im März bis zum Tag vor dem letzten
 * Sonntag im Oktober) 22:00 UTC am Tag selbst, sonst (UTC+1) 23:00 UTC. Der Verlauf seit dem Zielstart liegt ganz in
 * der Sommerzeit; der lange Verlauf vor dem Zielstart (#205) reicht in den Winter.
 */
function dayEndOf(localDate: string): string {
  const year = Number(localDate.slice(0, 4));
  const summer = localDate >= lastSunday(year, 3) && localDate < lastSunday(year, 10);
  return `${localDate}T${summer ? '22' : '23'}:00:00.000Z`;
}

export type VerlaufPerson = Readonly<{
  personId: string;
  plan: SeedWeeklyPlan;
  thresholds: Readonly<Partial<Record<BausteinKey, Readonly<Record<string, number>>>>>;
  /** Wann die Zielversion entstand; am Zielstart materialisiert die App die Tagesziele erst danach. */
  goalsFrom: string;
}>;

/**
 * Energieverlauf (Spezifikation 0, Abschnitte 3 und 4): An jedem Tag des Verlaufs erfüllt jede Person ihre
 * drei Tagesziele am Abend und bekommt den Tagesbonus, also 4 Energie je Tag und 52 im ganzen Verlauf seit dem
 * Zielstart. `days` und `goalIdOf` erlauben einen anderen Zeitraum mit eigenen IDs, etwa den langen Verlauf vor dem
 * Zielstart (#205).
 */
export function energieverlaufPart(
  people: readonly VerlaufPerson[],
  days: readonly LocalDate[] = verlaufTage,
  goalIdOf: (n: number) => string = seedIds.dailyGoal.verlauf,
): SeedPart {
  let n = 0;
  return {
    area: 'fundament',
    entities: people.flatMap(({ personId, plan, thresholds, goalsFrom }) =>
      days.flatMap((localDate) => {
        const ids = [goalIdOf(++n), goalIdOf(++n), goalIdOf(++n)] as const;
        const bausteine = plan[weekdayOf(localDate)]!;
        const morning = `${localDate}T05:00:00.000Z`;
        const at = (minute: number) => `${localDate}T19:${minute}:00.000Z`;
        return [
          ...seedDailyGoals({
            personId,
            ids,
            localDate,
            dayEndsAt: dayEndOf(localDate),
            createdAt: goalsFrom > morning ? goalsFrom : morning,
            bausteine,
            thresholds,
          }),
          ...bausteine.flatMap((baustein, index) =>
            seedCompletion({ personId, dailyGoalId: ids[index]!, localDate, slot: (index + 1) as 1 | 2 | 3, baustein, at: at(10 * (index + 1)) }),
          ),
          seedDailyBonus({ personId, localDate, at: at(30) }),
        ];
      }),
    ),
  };
}

/**
 * Ein Bau: Person, Inselfeld, Bauplan und Zeitpunkt, zu dem der Server ihn angenommen hat. `upgradedAt` sind die
 * Zeitpunkte der Aufwertungen auf Stufe 2 und 3, falls die Person das Objekt danach aufgewertet hat (#205).
 */
export type SeedBuild = Readonly<{ personId: string; fieldKey: string; blueprintKey: string; at: string; upgradedAt?: readonly [string] | readonly [string, string] }>;

/** Feldschlüssel `grundinsel:x:y` für die ersten `count` Felder eines Rechtecks ab (x, y), zeilenweise. */
const fieldsFrom = (x: number, y: number, width: number, count: number) =>
  Array.from({ length: count }, (_, index) => `grundinsel:${x + (index % width)}:${y + Math.floor(index / width)}`);

/** Ein Bau je Tag ab dem 02.10. am frühen Abend. */
const dailyBuilds = (personId: string, fieldKeys: readonly string[], blueprints: readonly string[], minute: number): SeedBuild[] =>
  fieldKeys.map((fieldKey, index) => ({ personId, fieldKey, blueprintKey: blueprints[index]!, at: `${addDays('2026-10-02', index)}T16:${String(minute).padStart(2, '0')}:00.000Z` }));

/**
 * Bauten in `gekoppelt`: Philipp setzt zehn Laternen in seine Ecke (30 Energie), Anna neun Apfelbäume und
 * einen Beerenstrauch in ihre (29 Energie). Beide liegen damit über Schwelle(3) = 23, keiner über
 * Schwelle(4) = 36: Level 3, Philipp 7/13 (53 %), Anna 6/13 (46 %).
 */
export const gekoppeltBauten: readonly SeedBuild[] = [
  ...dailyBuilds(philipp, fieldsFrom(0, 0, 4, 10), Array(10).fill('laterne'), 0),
  ...dailyBuilds(anna, fieldsFrom(12, 0, 4, 10), [...Array(9).fill('apfelbaum'), 'beerenstrauch'], 30),
];

/** `haelfte-voll`: Philipp setzt heute zwei Laternen mehr; 36 verbaut füllen seine Hälfte auf Level 3. */
export const haelfteVollBauten: readonly SeedBuild[] = [
  ...gekoppeltBauten,
  { personId: philipp, fieldKey: 'grundinsel:2:2', blueprintKey: 'laterne', at: '2026-10-14T09:00:00.000Z' },
  { personId: philipp, fieldKey: 'grundinsel:3:2', blueprintKey: 'laterne', at: '2026-10-14T09:05:00.000Z' },
];

function blueprintOf(blueprintKey: string) {
  const blueprint = catalog.find('bauplan', blueprintKey);
  if (blueprint.type !== 'found') throw new Error(`Seed: unbekannter Bauplan ${blueprintKey}`);
  return blueprint.entry;
}

/** Preis eines Bauplans nach den Spielregeln. */
export function priceOf(blueprintKey: string): number {
  return basePrice(blueprintOf(blueprintKey));
}

/** Zielstufen der Aufwertungen eines Baus. */
const upgradeLevels = [2, 3] as const;

/** Was ein Bau samt seinen Aufwertungen kostet: Grundpreis, dazu das 2- bzw. 3-Fache (Spezifikation 4, Abschnitt 3). */
export function spentOn(build: SeedBuild): number {
  const blueprint = blueprintOf(build.blueprintKey);
  return (build.upgradedAt ?? []).reduce((sum, _, index) => sum + upgradePrice(blueprint, upgradeLevels[index]!), basePrice(blueprint));
}

/** Wann ein Bau samt Aufwertungen abgeschlossen war. */
export const doneAt = (build: SeedBuild) => build.upgradedAt?.at(-1) ?? build.at;

const basePlan = hatching(gameCatalog, { proposerPersonId: anna, proposerRole: 'natur', partnerPersonId: philipp });

/**
 * ID eines Inselfelds: auf der Grundinsel wie `geschluepftePart` sie vergibt, in Katalogreihenfolge; in einem Gebiet
 * aus dem Feldschlüssel, wie der Server sie bei der Freischaltung vergibt (#204).
 */
export function fieldIdOf(fieldKey: string): string {
  const index = basePlan.fields.findIndex((field) => field.key === fieldKey);
  if (index >= 0) return seedIds.islandField(index + 1);
  if (fieldKey.startsWith('grundinsel:')) throw new Error(`Seed: Feld ${fieldKey} gibt es nicht`);
  return islandContentId('island_field', EntityId.parse(islandId), fieldKey);
}

/**
 * Objekt und `build_debit` eines Baus, wie `buildObject` sie schreibt, dazu je Aufwertung ein `upgrade_debit` wie
 * `upgradeObject` (#194); `n` ist die laufende Nummer. Das Objekt steht auf seiner letzten Stufe.
 */
export function buildEntities(build: SeedBuild, n: number, localDate: string = build.at.slice(0, 10)): SeedEntity[] {
  const objectId = seedIds.islandObject(n);
  const commandId = seedIds.buildCommand(n);
  const upgrades = (build.upgradedAt ?? []).map((at, index) => ({ at, toLevel: upgradeLevels[index]! }));
  const blueprint = blueprintOf(build.blueprintKey);
  return [
    {
      table: 'island_object',
      entityType: 'island_object',
      couplingId,
      row: {
        id: objectId,
        island_id: islandId,
        coupling_id: couplingId,
        owner_person_id: build.personId,
        catalog_key: build.blueprintKey,
        origin: 'gebaut',
        level: 1 + upgrades.length,
        field_id: fieldIdOf(build.fieldKey),
        created_at: build.at,
        updated_at: doneAt(build),
        deleted_at: null,
      },
    },
    {
      table: 'energy_booking',
      entityType: 'energy_booking',
      ownerPersonId: build.personId,
      row: {
        id: energyBookingId(commandId),
        person_id: build.personId,
        type: 'build_debit',
        amount: -priceOf(build.blueprintKey),
        local_date: localDate,
        booking_key: commandId,
        trigger: { commandId, islandObjectId: objectId },
        daily_goal_completion_id: null,
        island_object_id: objectId,
        community_project_id: null,
        original_booking_id: null,
        created_at: build.at,
      },
    },
    ...upgrades.map(({ at, toLevel }): SeedEntity => {
      const upgradeId = seedIds.upgradeCommand(n, toLevel);
      return {
        table: 'energy_booking',
        entityType: 'energy_booking',
        ownerPersonId: build.personId,
        row: {
          id: energyBookingId(upgradeId),
          person_id: build.personId,
          type: 'upgrade_debit',
          amount: -upgradePrice(blueprint, toLevel),
          local_date: at.slice(0, 10),
          booking_key: upgradeId,
          trigger: { commandId: upgradeId, islandObjectId: objectId, toLevel },
          daily_goal_completion_id: null,
          island_object_id: objectId,
          community_project_id: null,
          original_booking_id: null,
          created_at: at,
        },
      };
    }),
  ];
}

/**
 * Level, Bedarf und Hälften des Inselfortschritts aus den Bauten, wie der Projector sie schreibt: Mitglieder
 * nach Person sortiert, ohne Energiemengen.
 */
export function progressOf(builds: readonly SeedBuild[]) {
  const members = [philipp, anna].sort();
  const spent = members.map((personId) => builds.filter((build) => build.personId === personId).reduce((sum, build) => sum + spentOn(build), 0));
  const { level, levelNeed, halves } = islandProgress([spent[0]!, spent[1]!]);
  return { level, levelNeed, members: members.map((personId, index) => ({ personId, ...halves[index]! })) };
}

/** Eine freigeschaltete Bauplan-Zeile der Insel von Philipp und Anna, wie Schlüpfen, Levelaufstieg und Gebiete sie schreiben. */
export function blueprintUnlockEntity({ id, key, reason, at }: Readonly<{ id: string; key: string; reason: string; at: string }>): SeedEntity {
  return {
    table: 'blueprint_unlock',
    entityType: 'blueprint_unlock',
    couplingId,
    row: { id, island_id: islandId, coupling_id: couplingId, catalog_key: key, reason, unlocked_at: at, created_at: at },
  };
}

/**
 * Die Level-Freischaltungen je Rolle eines erreichten Levels, wie `level-up.ts` im Backend sie vor dem Ereignis
 * „Levelaufstieg“ schreibt (#200): Seit #214 und #217 schaltet der Katalog ab Level 2 je einen Bauplan der Rollen
 * Bauen und Natur frei.
 */
export function levelUnlockEntities(level: number, at: string): SeedEntity[] {
  return unlocksAt(gameCatalog, level)
    .blueprints.filter((blueprint) => blueprint.reason === 'level')
    .map(({ key }) => blueprintUnlockEntity({ id: islandContentId('blueprint_unlock', EntityId.parse(islandId), key), key, reason: 'level', at }));
}

/**
 * Die Level 2 bis zum Level der Bauten, je mit dem Zeitpunkt des Baus, der es erreicht hat; bei einem aufgewerteten Bau
 * der Zeitpunkt seiner letzten Aufwertung.
 */
export function reachedLevels(builds: readonly SeedBuild[]): { level: number; at: string }[] {
  const reached: { level: number; at: string }[] = [];
  builds.forEach((build, index) => {
    const level = progressOf(builds.slice(0, index + 1)).level;
    for (let next = (reached.at(-1)?.level ?? 1) + 1; next <= level; next += 1) reached.push({ level: next, at: doneAt(build) });
  });
  return reached;
}

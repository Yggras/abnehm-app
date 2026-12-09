import { instantAtWallClock, minutesOfDay, readingOf } from '@abnehm/clock';
import { EntityId, Instant, LocalDate } from '@abnehm/contracts/base';
import type { DailyGoalCause } from '@abnehm/contracts/daily-goals';
import { isInFuture, isValidWaterAmount, waterAmountMl, waterOrigin } from '@abnehm/contracts/tracker-rules';
import { WaterEntryUpsert, type WaterBackfilledMessageValues, type WaterMessageValues } from '@abnehm/contracts/trackers';

import type { ReadContext, TransactionContext } from '../local-db';
import { requireOwnPerson } from '../local-db/person-header';
import { InvalidTrackerInputError } from './invalid-input';
import { waterEntryEntity } from './water-entity';
import { readWaterEntry, tombstoneWaterEntry, writeWaterEntry, type StoredWaterEntry } from './water-repository';
import type { TrackerDependencies } from './trackers';

// Wasser-Befehle des Tracker-Moduls (Spezifikation 3, Abschnitte 4 und 5). Sie laufen in der Transaktion
// des Aufrufers: Fachänderung, Outbox-Operation und `reevaluateDailyGoals` für alle betroffenen Tage
// entstehen gemeinsam. Wasser ist immer manuell; jeder nicht gelöschte Eintrag lässt sich bearbeiten.

/** Eine Wasserbuchung: jetzt oder, mit `localDate`, an einem früheren Tag zur Uhrzeit von jetzt (#172). */
export type WaterBooking = Readonly<{ ml: number; localDate?: LocalDate }>;

/** Ein bearbeiteter Wassereintrag: Menge in ml und Zeitpunkt, der Uhrzeit und Tag festlegt. */
export type WaterInput = Readonly<{ ml: number; loggedAt: Instant }>;

/** Fachliche Werte eines gelöschten Eintrags, aus denen „Rückgängig“ einen neuen anlegt. */
type DeletedWater = Readonly<Pick<StoredWaterEntry, 'amountMl' | 'loggedAt' | 'localDate' | 'timeZone' | 'utcOffsetMinutes'>>;

/** Was „Rückgängig“ braucht; flüchtig und nie synchronisiert. */
export type WaterUndo =
  | Readonly<{ type: 'water_added'; entryId: EntityId }>
  | Readonly<{ type: 'water_updated'; entryId: EntityId; previous: WaterInput }>
  | Readonly<{ type: 'water_deleted'; deleted: DeletedWater }>;

/** Ergebnis eines Wasserbefehls in der Transaktion: Meldung, Werte und Undo. */
export type WaterChanged<K extends string, V = WaterMessageValues> = Readonly<{ messageKey: K; values: V; undo: WaterUndo }>;
/** Gebucht: heute „+250 ml Wasser“, an einem früheren Tag mit dem Tag, etwa „+250 ml Wasser für gestern“ (#362). */
export type WaterAdded = WaterChanged<'wasser.hinzugefuegt'> | WaterChanged<'wasser.nachgetragen', WaterBackfilledMessageValues>;

type Dependencies = Pick<TrackerDependencies, 'clock' | 'writer' | 'persistence' | 'newId'>;

/**
 * Bucht Wasser jetzt oder an einem früheren Tag zur Uhrzeit von jetzt; an einem Tag der Zeitumstellung
 * gilt dieselbe Ortszeit (`instantAtWallClock`). Lokaler Tag, Zone und Offset gehören zum gebuchten
 * Zeitpunkt in der Zone der Uhr. An einem früheren Tag nennt die Meldung den Tag, gemessen an heute (#362).
 * Wirft `InvalidTrackerInputError` vor dem ersten Schreibzugriff außerhalb von 1–3000 ml und für einen Tag
 * nach heute.
 */
export function addWaterEntry(tx: TransactionContext, dependencies: Dependencies, { ml, localDate }: WaterBooking): WaterAdded {
  const now = dependencies.clock.read();
  const today = LocalDate.parse(now.localDate);
  if (localDate !== undefined && localDate > today) throw new InvalidTrackerInputError(`Tag ${localDate} liegt in der Zukunft`);
  const earlierDay = localDate !== undefined && localDate < today ? localDate : undefined;
  const loggedAt = earlierDay === undefined ? now.instant : instantAtWallClock(earlierDay, minutesOfDay(now), now.timeZone);
  const entryId = dependencies.newId();
  writeWater(tx, dependencies, entryId, undefined, { ml, loggedAt }, 'eingabe');
  const undo = { type: 'water_added', entryId } as const;
  return earlierDay === undefined
    ? { messageKey: 'wasser.hinzugefuegt', values: { ml }, undo }
    : { messageKey: 'wasser.nachgetragen', values: { ml, localDate: earlierDay, today }, undo };
}

/**
 * Ändert Menge, Uhrzeit und Tag eines Eintrags (Spezifikation 3, Abschnitt 4) und meldet den alten und den
 * neuen Tag. Zone und Offset bleiben die der Anlage; der Tag folgt dem Zeitpunkt in dieser Zone. Wirft
 * `InvalidTrackerInputError`, ohne zu schreiben, außerhalb von 1–3000 ml, für einen Zeitpunkt in der
 * Zukunft und für einen unbekannten oder gelöschten Eintrag.
 */
export function updateWaterEntry(tx: TransactionContext, dependencies: Dependencies, entryId: EntityId, input: WaterInput): WaterChanged<'wasser.geaendert'> {
  const existing = requireEditable(tx, entryId);
  writeWater(tx, dependencies, entryId, existing, input, 'eingabe');
  return {
    messageKey: 'wasser.geaendert',
    values: { ml: input.ml },
    undo: { type: 'water_updated', entryId, previous: { ml: existing.amountMl, loggedAt: existing.loggedAt } },
  };
}

/**
 * Löscht einen Eintrag als Tombstone (Spezifikation 3, Abschnitt 4), ohne Bestätigungsdialog, und meldet
 * seinen Tag. Wirft `InvalidTrackerInputError`, ohne zu schreiben, für einen unbekannten oder schon
 * gelöschten Eintrag.
 */
export function deleteWaterEntry(tx: TransactionContext, dependencies: Dependencies, entryId: EntityId): WaterChanged<'wasser.geloescht'> {
  const existing = requireEditable(tx, entryId);
  tombstone(tx, dependencies, entryId, existing, 'eingabe');
  const { amountMl, loggedAt, localDate, timeZone, utcOffsetMinutes } = existing;
  return { messageKey: 'wasser.geloescht', values: { ml: amountMl }, undo: { type: 'water_deleted', deleted: { amountMl, loggedAt, localDate, timeZone, utcOffsetMinutes } } };
}

/**
 * Nimmt einen Wasserbefehl zurück und meldet die betroffenen Tage mit `rueckgaengig` (Spezifikation 3,
 * Abschnitt 4). Das Undo ist sync-sicher, weil Tombstones endgültig sind:
 * - Buchen: Der Eintrag wird gelöscht.
 * - Bearbeiten: Die vorherigen Werte werden zurückgeschrieben (Last-Write-Wins).
 * - Löschen: Ein neuer Eintrag mit neuer ID und denselben fachlichen Werten entsteht, samt Tag, Zone und Offset.
 *
 * Ist der Eintrag inzwischen gelöscht, etwa durch einen Pull, bleibt beim Buchen und Bearbeiten alles, wie es ist.
 */
export function undoWater(tx: TransactionContext, dependencies: Dependencies, undo: WaterUndo): void {
  switch (undo.type) {
    case 'water_added': {
      const entry = readWaterEntry(tx, undo.entryId);
      if (entry === undefined || entry.deletedAt !== null) return;
      tombstone(tx, dependencies, undo.entryId, entry, 'rueckgaengig');
      return;
    }
    case 'water_updated': {
      const entry = readWaterEntry(tx, undo.entryId);
      if (entry === undefined || entry.deletedAt !== null) return;
      writeWater(tx, dependencies, undo.entryId, entry, undo.previous, 'rueckgaengig');
      return;
    }
    case 'water_deleted': {
      const { amountMl, ...when } = undo.deleted;
      const personId = EntityId.parse(requireOwnPerson(tx).id);
      const entryId = dependencies.newId();
      const payload = WaterEntryUpsert.parse({ amountMl, origin: waterOrigin, ...when });
      writeWaterEntry(tx, entryId, personId, payload, Instant.parse(dependencies.clock.read().instant));
      dependencies.writer.upsert(tx, { entityType: waterEntryEntity.entityType, entityId: entryId, payload, knownServerVersion: null });
      dependencies.persistence.reevaluateDailyGoals(tx, personId, [payload.localDate], 'rueckgaengig');
      return;
    }
  }
}

/**
 * Schreibt einen Eintrag samt Outbox-Operation und meldet alten und neuen Tag. `existing` ist der
 * gespeicherte Eintrag, den der Aufrufer schon gelesen hat, oder `undefined` für einen neuen. Ein neuer bekommt
 * Tag, Zone und Offset des Zeitpunkts in der Zone der Uhr. Ein vorhandener behält Zone und Offset; sein Tag
 * folgt dem Zeitpunkt in dieser Zone (Spezifikation 3, Abschnitt 4). Prüft alle Werte vor dem ersten
 * Schreibzugriff.
 */
function writeWater(
  tx: TransactionContext,
  { clock, writer, persistence }: Dependencies,
  entryId: EntityId,
  existing: StoredWaterEntry | undefined,
  { ml, loggedAt }: WaterInput,
  cause: DailyGoalCause,
): void {
  requireValidAmount(ml);
  const now = clock.read();
  if (isInFuture(loggedAt, now.instant)) throw new InvalidTrackerInputError(`Zeitpunkt ${loggedAt} liegt in der Zukunft`);
  const personId = EntityId.parse(requireOwnPerson(tx).id);
  const logged = readingOf(loggedAt, existing?.timeZone ?? now.timeZone);
  const payload = WaterEntryUpsert.parse({
    amountMl: ml,
    origin: waterOrigin,
    loggedAt: logged.instant,
    localDate: logged.localDate,
    timeZone: logged.timeZone,
    utcOffsetMinutes: existing?.utcOffsetMinutes ?? logged.utcOffsetMinutes,
  });
  writeWaterEntry(tx, entryId, personId, payload, Instant.parse(now.instant));
  writer.upsert(tx, { entityType: waterEntryEntity.entityType, entityId: entryId, payload, knownServerVersion: existing?.serverVersion ?? null });
  const localDate = LocalDate.parse(logged.localDate);
  const days = existing === undefined || existing.localDate === localDate ? [localDate] : [existing.localDate, localDate];
  persistence.reevaluateDailyGoals(tx, personId, days, cause);
}

/** Setzt den Tombstone samt Outbox-Operation und meldet den gespeicherten Tag. */
function tombstone(tx: TransactionContext, { clock, writer, persistence }: Dependencies, entryId: EntityId, entry: StoredWaterEntry, cause: DailyGoalCause): void {
  tombstoneWaterEntry(tx, entryId, Instant.parse(clock.read().instant));
  writer.delete(tx, { entityType: waterEntryEntity.entityType, entityId: entryId, knownServerVersion: entry.serverVersion });
  persistence.reevaluateDailyGoals(tx, entry.personId, [entry.localDate], cause);
}

function requireValidAmount(ml: number): void {
  if (!isValidWaterAmount(ml)) throw new InvalidTrackerInputError(`Ungültige Wassermenge: ${ml} ml (erlaubt ${waterAmountMl.min}–${waterAmountMl.max} ml)`);
}

/** Ein nicht gelöschter Eintrag; sonst `InvalidTrackerInputError`. */
function requireEditable(tx: ReadContext, entryId: EntityId): StoredWaterEntry {
  const existing = readWaterEntry(tx, entryId);
  if (existing === undefined || existing.deletedAt !== null) throw new InvalidTrackerInputError(`Wassereintrag ${entryId} ist kein bearbeitbarer Eintrag`);
  return existing;
}

import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { Instant, type MealKey, type SyncCursor } from '@abnehm/contracts/base';
import type { NutritionSnapshot } from '@abnehm/contracts/nutrition';
import { PartnerSummaryEnvelope } from '@abnehm/contracts/partner';
import type { CanonicalChange, OutboxOperation } from '@abnehm/contracts/sync';

import { partnerSummary, projectionInvalidation } from '../src/db/schema/index.ts';
import { coupledWorld, sharingId, worldToday, type CoupledWorld } from './support/coupled-world.ts';
import { analyzedDraft, confirmation, confirmOp } from './support/meal-photos.ts';
import { timeZoneOp } from './support/person-time-zone.ts';
import { deleteOp, pullAll, push, upsertOp } from './support/sync.ts';

// Nachweis für #167 über Postgres und die echte Hono-App: Anna erfasst Essen wie die App, über das
// generische Upsert/Delete und über `confirmPhotoDraft`. Der Server invalidiert bei jeder Annahme die
// Zusammenfassung `ernaehrung`, und Philipp sieht nach seinem Pull nur, in wie vielen Mahlzeiten Anna
// heute etwas erfasst hat (Spezifikation 2, Abschnitt 10; Spezifikation 0, Abschnitt 5).

type World = CoupledWorld & {
  /** Annas Operationen; jede muss angenommen werden. */
  annaPushes(...operations: OutboxOperation[]): Promise<void>;
  /** Philipps Pull ab seinem letzten Cursor: Annas Zusammenfassung `ernaehrung`, falls es eine gibt, und alle Änderungen. */
  philippPulls(): Promise<{ changes: CanonicalChange[]; nutrition: PartnerSummaryEnvelope | undefined }>;
  /**
   * Die Zahl der Mahlzeiten, die Philipp nach seinem nächsten Pull sieht: wie im Partnercache die zuletzt
   * angekommene Fassung, denn eine unveränderte Zusammenfassung kommt nicht erneut.
   */
  mealsPhilippSees(): Promise<number | undefined>;
  setAnnasSharing(level: 'privat' | 'zusammengefasst'): Promise<void>;
  at(instant: string): void;
};

async function world(): Promise<World> {
  const base = await coupledWorld();
  const annaPushes: World['annaPushes'] = async (...operations) => {
    const results = await push(base.backend, base.anna.device, operations);
    expect(results.map((result) => result.type)).toEqual(operations.map(() => 'applied'));
  };
  let cursor: SyncCursor | null = null;
  let seen: PartnerSummaryEnvelope | undefined;
  const philippPulls: World['philippPulls'] = async () => {
    const pulled = await pullAll(base.backend, base.philipp.device, cursor);
    cursor = pulled.cursor;
    const summaries = pulled.changes
      .filter((change) => change.type === 'record' && change.entityType === 'partner_summary')
      .map((change) => PartnerSummaryEnvelope.parse(change.type === 'record' ? change.data : null))
      .filter((summary) => summary.type === 'ernaehrung');
    for (const summary of summaries) expect(summary.ownerPersonId).toBe(base.anna.personId);
    seen = summaries.at(-1) ?? seen;
    return { changes: pulled.changes, nutrition: summaries.at(-1) };
  };
  return {
    ...base,
    annaPushes,
    philippPulls,
    async mealsPhilippSees() {
      await philippPulls();
      return seen?.type === 'ernaehrung' ? seen.content.recordedMealCategories : undefined;
    },
    async setAnnasSharing(level) {
      await annaPushes(upsertOp(await sharingId(base, base.anna, 'ernaehrung'), { level }, { entityType: 'partner_sharing' }));
    },
    at(instant) {
      base.clock.set(Instant.parse(instant));
    },
  };
}

/** Hafer Flocken aus dem BLS 4.0 (C133000), Werte je 100 g wie im Asset. */
const oats: NutritionSnapshot = {
  name: 'Hafer Flocken',
  baseUnit: 'g',
  referenceAmount: 100_000,
  milliKcal: 348_000,
  proteinMg: 13_220,
  carbsMg: 53_300,
  fatMg: 6_650,
  portions: [],
  source: 'bls',
  attribution: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0',
};

const day = (offset: number) => new Date(Date.parse(`${worldToday}T00:00:00.000Z`) + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * 100 g Hafer Flocken in Berlin (bis zum 24.10.2026 UTC+2) als generisches Upsert; ohne `consumedAt` um
 * 08:00 UTC des lokalen Tags.
 */
const food = (id: string, meal: MealKey, { localDate = worldToday, consumedAt }: { localDate?: string; consumedAt?: string } = {}) =>
  upsertOp(id, {
    consumedAt: consumedAt ?? `${localDate}T08:00:00.000Z`,
    localDate,
    timeZone: 'Europe/Berlin',
    utcOffsetMinutes: 120,
    meal,
    captureMethod: 'suche',
    foodRef: { type: 'bls', key: 'C133000' },
    snapshot: oats,
    amount: { baseAmount: 100_000, displayUnit: 'g', displayAmountMilli: 100_000 },
    totals: { milliKcal: 348_000, proteinMg: 13_220, carbsMg: 53_300, fatMg: 6_650 },
    mealPhotoId: null,
  }, { entityType: 'nutrition_entry' });

const removed = (id: string) => deleteOp(id, { entityType: 'nutrition_entry' });

/** Annas Invalidierungen des Bereichs `ernaehrung` als `Tag`, sortiert. */
async function nutritionInvalidations(w: World): Promise<string[]> {
  const rows = await w.backend.database.db
    .select({ fromDate: projectionInvalidation.fromDate })
    .from(projectionInvalidation)
    .where(and(eq(projectionInvalidation.ownerPersonId, w.anna.personId), eq(projectionInvalidation.area, 'ernaehrung')));
  return rows.map(({ fromDate }) => fromDate).sort();
}

describe('Partner-Zusammenfassung Ernährung (#167)', () => {
  it('ohne Einträge: heute 0 Mahlzeiten', async () => {
    const w = await world();

    const { nutrition } = await w.philippPulls();

    expect(nutrition).toMatchObject({ period: { type: 'tag', localDate: worldToday }, content: { recordedMealCategories: 0 } });
  });

  it('Anlegen, Mahlzeitwechsel, Verschieben und Löschen über das generische Upsert/Delete kommen beim nächsten Pull an', async () => {
    const w = await world();
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];

    await w.annaPushes(food(first, 'fruehstueck'));
    expect(await w.mealsPhilippSees()).toBe(1);
    // Ein zweiter Eintrag derselben Mahlzeit zählt nicht doppelt.
    await w.annaPushes(food(second, 'fruehstueck'), food(third, 'mittagessen'));
    expect(await w.mealsPhilippSees()).toBe(2);
    // Mahlzeitwechsel: Der zweite Frühstückseintrag wird zum Abendessen.
    await w.annaPushes(food(second, 'abendessen'));
    expect(await w.mealsPhilippSees()).toBe(3);
    // Verschoben auf gestern zählt das Mittagessen heute nicht mehr.
    await w.annaPushes(food(third, 'mittagessen', { localDate: day(-1) }));
    expect(await w.mealsPhilippSees()).toBe(2);
    // Löschen senkt die Zahl.
    await w.annaPushes(removed(second));
    expect(await w.mealsPhilippSees()).toBe(1);
    await w.annaPushes(removed(first));
    expect(await w.mealsPhilippSees()).toBe(0);
  });

  it('jeder Schreibweg invalidiert in derselben Transaktion den Tag vor und nach der Änderung', async () => {
    const w = await world();
    const entry = randomUUID();

    // Anlegen (heute), Mahlzeitwechsel (heute), Verschieben auf gestern (heute und gestern), Löschen (gestern).
    await w.annaPushes(food(entry, 'fruehstueck'), food(entry, 'snacks'), food(entry, 'snacks', { localDate: day(-1) }), removed(entry));
    expect(await nutritionInvalidations(w)).toEqual([day(-1), day(-1), worldToday, worldToday, worldToday]);

    // `confirmPhotoDraft` schreibt seine Einträge über denselben Weg: je Eintrag eine Invalidierung seines Tags.
    const draft = await analyzedDraft(w.backend, w.anna.device);
    const payload = confirmation(draft.result, { meal: { meal: 'abendessen' } });
    await w.annaPushes(confirmOp(payload));
    expect(payload.entries.length).toBeGreaterThan(1);
    expect(await nutritionInvalidations(w)).toEqual([day(-1), day(-1), ...Array<string>(3 + payload.entries.length).fill(worldToday)]);
  });

  it('Einträge aus `confirmPhotoDraft` zählen wie andere; ihr Mahlzeitwechsel und Löschen kommen an', async () => {
    const w = await world();
    await w.annaPushes(food(randomUUID(), 'fruehstueck'));
    expect(await w.mealsPhilippSees()).toBe(1);

    const draft = await analyzedDraft(w.backend, w.anna.device);
    const payload = confirmation(draft.result, { meal: { meal: 'mittagessen' } });
    await w.annaPushes(confirmOp(payload));
    expect(await w.mealsPhilippSees()).toBe(2);

    // Alle Fotoeinträge bis auf einen gelöscht, der letzte zum Frühstück verschoben.
    const [kept, ...others] = payload.entries;
    await w.annaPushes(...others.map(({ id }) => removed(id)));
    expect(await w.mealsPhilippSees()).toBe(2);
    await w.annaPushes(upsertOp(kept!.id, { ...kept!.entry, meal: 'fruehstueck' }, { entityType: 'nutrition_entry' }));
    expect(await w.mealsPhilippSees()).toBe(1);
  });

  it('Tagesgrenze: Ein Eintrag zählt an seinem lokalen Tag, 23:59 am Vortag nicht, 00:01 schon', async () => {
    const w = await world();

    // Berlin ist UTC+2: 21:59 UTC am 13.10. ist 23:59 am 13.10., 22:01 UTC ist 00:01 am 14.10.
    await w.annaPushes(
      food(randomUUID(), 'snacks', { localDate: day(-1), consumedAt: `${day(-1)}T21:59:00.000Z` }),
      food(randomUUID(), 'fruehstueck', { localDate: worldToday, consumedAt: `${day(-1)}T22:01:00.000Z` }),
    );

    expect(await w.mealsPhilippSees()).toBe(1);
  });

  it('Zeitzonenwechsel der Eigentümerin: Der Zeitraum folgt ihrem neuen lokalen Tag, die Einträge behalten ihren', async () => {
    const w = await world();
    // 22:30 UTC am 14.10. ist in Berlin schon der 15.10. (00:30), in New York noch der 14.10. (18:30).
    w.at('2026-10-14T22:30:00.000Z');
    await w.annaPushes(
      food(randomUUID(), 'fruehstueck'),
      food(randomUUID(), 'mittagessen'),
      food(randomUUID(), 'snacks', { localDate: day(1), consumedAt: '2026-10-14T22:20:00.000Z' }),
    );
    expect((await w.philippPulls()).nutrition).toMatchObject({ period: { localDate: day(1) }, content: { recordedMealCategories: 1 } });

    await w.annaPushes(timeZoneOp(w.anna.personId, 'America/New_York'));

    expect((await w.philippPulls()).nutrition).toMatchObject({ period: { localDate: worldToday }, content: { recordedMealCategories: 2 } });
  });

  it('eine Zusammenfassung entsteht nur bei der Freigabestufe zusammengefasst', async () => {
    const w = await world();
    await w.setAnnasSharing('privat');
    await w.annaPushes(food(randomUUID(), 'fruehstueck'), food(randomUUID(), 'abendessen'));

    expect((await w.philippPulls()).nutrition).toBeUndefined();
    const stored = await w.backend.database.db.select().from(partnerSummary)
      .where(and(eq(partnerSummary.ownerPersonId, w.anna.personId), eq(partnerSummary.area, 'ernaehrung')));
    expect(stored).toEqual([]);

    await w.setAnnasSharing('zusammengefasst');
    expect(await w.mealsPhilippSees()).toBe(2);
  });

  it('die Zusammenfassung enthält nur die Zahl der Mahlzeiten, keine Einträge, Lebensmittel, Mengen oder kcal', async () => {
    const w = await world();
    const ids = [randomUUID(), randomUUID()];
    await w.annaPushes(food(ids[0]!, 'fruehstueck'), food(ids[1]!, 'mittagessen'));

    const { changes, nutrition } = await w.philippPulls();

    expect(nutrition?.content).toEqual({ recordedMealCategories: 2 });
    // Alles im Pull außer Philipps eigener Person betrifft Anna oder die Kopplung.
    const serialized = JSON.stringify(changes.filter((change) => !(change.entityType === 'person' && change.entityId === w.philipp.personId)));
    for (const forbidden of [...ids, 'Hafer', 'C133000', '348000', 'fruehstueck', 'mittagessen', 'consumedAt', 'milliKcal', 'snapshot']) {
      expect(serialized, forbidden).not.toContain(forbidden);
    }
  });
});

import { describe, expect, it } from 'vitest';

import { seedIds, seedManifests, zielgewichtErreichtGoalWeightG, zielgewichtErreichtReadings } from '../seeds/index.ts';
import type { SeedRow } from '../seeds/manifest.ts';
import { PersonUpsert } from '../src/person.ts';
import { CreateGoalVersion } from '../src/plan.ts';
import { currentTrendG, weightTrend } from '../src/tracker-rules.ts';

// Nachweis für #152: das Seed-Szenario „Zielgewicht erreicht“ (Spezifikation 1, Abschnitt 12). Sein
// Ausgangszustand erfüllt die drei Bedingungen aus Abschnitt 8 (Zielversion mit Defizit, Trend ab drei
// Tagesgewichten, Trend auf oder unter dem Zielgewicht), ohne schon markiert zu sein; der Sollzustand nennt die
// Markierung samt Person-Upsert und sonst nichts. Dass das Plan-Modul ihn mit dem Fixture-Adapter aus #104
// erreicht, prüft `apps/mobile/src/plan/goal-weight-reached-seeds.test.ts`; mit dem echten Reader und
// idempotent wiederholt `apps/backend/test/seed-manifeste-app.test.ts`.

const key = 'zielgewicht-erreicht';
const iphone = 'philipp-iphone';
const manifest = seedManifests[key];
const rows = (table: string, state: 'initial' | 'target' = 'initial'): SeedRow[] => manifest[state].devices[iphone]!.rows[table] ?? [];

describe('Seed-Szenario „Zielgewicht erreicht“ (#152)', () => {
  it('eine Zielversion aus dem Zielrechner mit Defizit und Zielgewicht 84 kg', () => {
    const goals = rows('goal_version');
    expect(goals).toHaveLength(1);
    const [goal] = goals;
    expect(goal).toMatchObject({ valid_from: '2026-04-01', pace: 'entspannt', maintenance_reason: null, goal_weight_g: zielgewichtErreichtGoalWeightG });
    expect(Number(goal!.deficit_milli_kcal)).toBeGreaterThan(0);
    const payload = Object.fromEntries(Object.entries(goal!).filter(([column]) => !['id', 'person_id', 'created_at', 'updated_at', 'deleted_at', 'server_version'].includes(column))
      .map(([column, value]) => [column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
    expect(CreateGoalVersion.safeParse(payload).error?.issues ?? []).toEqual([]);
  });

  it('der Trend aus den Tagesgewichten liegt unter dem Zielgewicht; die Fixture-Eingaben entsprechen den Gewichtseinträgen', () => {
    const weighings = rows('weight_entry').map((row) => ({ localDate: String(row.local_date), weightG: Number(row.weight_g) }));
    expect(weighings).toEqual(zielgewichtErreichtReadings().dayWeights);
    const trend = weightTrend(weighings);
    expect(currentTrendG(trend)).toBe(83_934);
    expect(currentTrendG(trend)).toBeLessThanOrEqual(zielgewichtErreichtGoalWeightG);
  });

  it('der Ausgangszustand ist noch nicht markiert; der Sollzustand nennt Markierung und Person-Upsert, sonst nichts', () => {
    const [before] = rows('person');
    const [after] = rows('person', 'target');
    expect(before).toMatchObject({ goal_weight_reached_g: null, goal_weight_reached_at: null });
    expect(after).toEqual({ ...before, goal_weight_reached_g: zielgewichtErreichtGoalWeightG, goal_weight_reached_at: manifest.clock.instant, updated_at: manifest.clock.instant });

    const [upsert, ...others] = manifest.target.devices[iphone]!.outbox;
    expect(others).toEqual([]);
    expect(manifest.initial.devices[iphone]!.outbox).toEqual([]);
    expect(upsert).toMatchObject({
      type: 'upsert_entity',
      operationId: seedIds.operation.zielgewichtErreicht,
      entityType: 'person',
      entityId: seedIds.person.philipp,
      knownServerVersion: before!.server_version,
      payload: { goalWeightReachedG: zielgewichtErreichtGoalWeightG, goalWeightReachedAt: manifest.clock.instant },
    });
    expect(PersonUpsert.safeParse(upsert?.type === 'upsert_entity' ? upsert.payload : null).success).toBe(true);

    // Keine Energie, kein Insel-Ereignis, keine Benachrichtigung: Außer der Person ändert sich keine Tabelle.
    const withoutPerson = (state: 'initial' | 'target') => Object.entries(manifest[state].devices[iphone]!.rows).filter(([table]) => table !== 'person');
    expect(withoutPerson('target')).toEqual(withoutPerson('initial'));
    expect(manifest.target.server).toEqual(manifest.initial.server);
    expect(manifest.steps).toEqual([{ type: 'zielgewicht_pruefen', installation: iphone, operationIds: [seedIds.operation.zielgewichtErreicht] }]);
  });
});

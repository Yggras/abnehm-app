import type { Blueprint, FieldAssignment, FieldPlanEntry, LevelUnlock, StageArt } from '../src/catalog.ts';

// Helfer zum Schreiben von Katalogeinträgen.

/** Rechteckiger Block gleichartiger Felder ab (x, y), zeilenweise. */
export function rect(x: number, y: number, width: number, height: number, assignment: FieldAssignment): FieldPlanEntry[] {
  return Array.from({ length: width * height }, (_, index) => ({ x: x + (index % width), y: y + Math.floor(index / width), ...assignment }));
}

/** Grafikschlüssel je Stufe: `‹schlüssel›_1` bis `‹schlüssel›_3`. */
export function stageArt(key: string): StageArt {
  return [`${key}_1`, `${key}_2`, `${key}_3`];
}

/** Ein Level-Bauplan: das Level, das ihn freischaltet, sein Schlüssel und sein sichtbarer Name. */
export type LevelBlueprintEntry = readonly [level: number, key: string, name: string];

/**
 * Baupläne der Herkunft `level` einer Rolle samt Level-Freischaltungen. Der Preislevel ist das Level, das den
 * Bauplan freischaltet, wie bei den Entdeckungs-Bauplänen von Gebiet 1 (#204); so steigt der Preis mit dem Level.
 */
export function levelContent(role: Blueprint['role'], entries: readonly LevelBlueprintEntry[]): { blueprints: Blueprint[]; unlocks: LevelUnlock[] } {
  return {
    blueprints: entries.map(([level, key, name]) => ({ key, name, role, origin: 'level', priceLevel: level, art: stageArt(key) })),
    unlocks: entries.map(([level, key]) => ({ level, role, blueprint: key })),
  };
}

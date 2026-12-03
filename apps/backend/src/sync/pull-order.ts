import { createHash } from 'node:crypto';

import { getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';

// Reihenfolge der Entitätstypen im Pull (#352). Der Pull liefert jede Entität an der Position ihrer
// letzten Änderung. Ändert sich eine Zeile nach den Zeilen, die auf sie verweisen (etwa die Insel beim
// Entkoppeln und Reaktivieren nach ihren Feldern und Ereignissen), käme sie sonst nach ihnen an, und die
// App übernähme eine Seite mit verletztem Fremdschlüssel. Deshalb ordnet der Pull nach Entitätstyp, die
// Ziele von Fremdschlüsseln zuerst, und erst innerhalb eines Typs nach Position.

export type PullOrder = Readonly<{
  /** Entitätstypen, die Ziele von Fremdschlüsseln vor den Typen, die auf sie verweisen. */
  entityTypes: readonly string[];
  /** Kurzer Fingerabdruck der Reihenfolge; ein Seitentoken aus einer anderen Reihenfolge gilt nicht. */
  fingerprint: string;
  /** Rang eines Typs ab 1; ein nicht angemeldeter Typ hat Rang 0 und kommt zuerst, damit er auffällt. */
  rankOf(entityType: string): number;
}>;

/**
 * Ordnet die angemeldeten Entitäten topologisch nach den Fremdschlüsseln ihrer Tabellen im
 * Postgres-Schema. Das SQLite-Schema der App hat dieselben Fremdschlüssel (`test/schema-paritaet.test.ts`).
 * Dazu kommen ausdrücklich genannte Abhängigkeiten ohne Fremdschlüssel (`pullBefore`). Gleichrangige Typen
 * behalten die Reihenfolge der Anmeldung. Verweise einer Tabelle auf sich selbst zählen nicht: Sie gibt es
 * nur bei unveränderlichen Entitäten (Gegenbuchung → Buchung), deren Position nie wandert. Ein Kreis ist
 * ein Integrationsfehler.
 */
export function pullOrderOf(entities: readonly Readonly<{ entityType: string; table: PgTable; pullBefore?: readonly string[] }>[]): PullOrder {
  const typesOfTable = new Map<string, string[]>();
  for (const { entityType, table } of entities) typesOfTable.set(getTableName(table), [...(typesOfTable.get(getTableName(table)) ?? []), entityType]);
  const parentsOf = new Map(
    entities.map(({ entityType, table }) => {
      const own = getTableName(table);
      const targets = getTableConfig(table)
        .foreignKeys.map((foreignKey) => getTableName(foreignKey.reference().foreignTable))
        .filter((target) => target !== own);
      return [entityType, new Set(targets.flatMap((target) => typesOfTable.get(target) ?? []))];
    }),
  );
  for (const { entityType, pullBefore = [] } of entities) {
    for (const later of pullBefore) parentsOf.get(later)?.add(entityType);
  }

  const entityTypes: string[] = [];
  const remaining = entities.map(({ entityType }) => entityType);
  while (remaining.length > 0) {
    const next = remaining.findIndex((entityType) => [...parentsOf.get(entityType)!].every((parent) => entityTypes.includes(parent)));
    if (next < 0) throw new Error(`Fremdschlüssel im Kreis, keine Pull-Reihenfolge möglich: ${remaining.join(', ')}`);
    entityTypes.push(...remaining.splice(next, 1));
  }
  const ranks = new Map(entityTypes.map((entityType, index) => [entityType, index + 1]));
  return {
    entityTypes,
    fingerprint: createHash('sha256').update(entityTypes.join(',')).digest('hex').slice(0, 12),
    rankOf: (entityType) => ranks.get(entityType) ?? 0,
  };
}

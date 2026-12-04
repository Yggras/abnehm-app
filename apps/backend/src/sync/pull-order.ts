import { createHash } from 'node:crypto';

import { getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';

import type { SyncEntityType } from '@abnehm/contracts/sync';

// Reihenfolge der Entitätstypen im Pull (#352). Der Pull liefert jede Entität an der Position ihrer
// letzten Änderung. Ändert sich eine Zeile nach den Zeilen, die auf sie verweisen (etwa die Insel beim
// Entkoppeln und Reaktivieren nach ihren Feldern und Ereignissen), käme sie sonst nach ihnen an, und die
// App übernähme eine Seite mit verletztem Fremdschlüssel. Deshalb ordnet der Pull nach Entitätstyp, die
// Ziele von Fremdschlüsseln zuerst, und erst innerhalb eines Typs nach Position.

export type PullOrder = Readonly<{
  /** Entitätstypen, die Ziele von Fremdschlüsseln vor den Typen, die auf sie verweisen. */
  entityTypes: readonly SyncEntityType[];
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
 * nur bei unveränderlichen Entitäten (Gegenbuchung → Buchung), deren Position nie wandert. Ein Kreis und
 * ein `pullBefore` auf einen nicht angemeldeten Typ sind Integrationsfehler.
 */
export function pullOrderOf(entities: readonly Readonly<{ entityType: SyncEntityType; table: PgTable; pullBefore?: readonly SyncEntityType[] }>[]): PullOrder {
  const typesOfTable = new Map<string, SyncEntityType[]>();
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
    for (const later of pullBefore) {
      const parents = parentsOf.get(later);
      if (parents === undefined) throw new Error(`Sync-Entität ${entityType}: pullBefore nennt den nicht angemeldeten Typ ${later}`);
      parents.add(entityType);
    }
  }

  const entityTypes: SyncEntityType[] = [];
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

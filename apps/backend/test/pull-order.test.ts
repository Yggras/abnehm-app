import { getTableName, is } from 'drizzle-orm';
import { pgTable, text, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';

import * as localSchema from '../../mobile/src/local-db/schema/index.ts';
import { pullOrderOf } from '../src/sync/pull-order.ts';
import { createTestBackend } from './support/app.ts';

// Reihenfolge der Entitätstypen im Pull (#352): Ziele von Fremdschlüsseln vor den Typen, die auf sie
// verweisen, damit die App jede Seite ohne verletzten Fremdschlüssel übernimmt.

describe('Pull-Reihenfolge', () => {
  it('erfüllt für alle angemeldeten Entitäten die Fremdschlüssel des SQLite-Schemas der App', async () => {
    const backend = await createTestBackend();
    const order = backend.sync.pullOrder();
    const localTables = (Object.values(localSchema) as unknown[]).filter((value): value is SQLiteTable => is(value, SQLiteTable));

    // Jeder Entitätstyp ist eine lokale Tabelle gleichen Namens, sonst prüfte der Test nichts. Nur die
    // Revocation-Notice speichert die App nicht; sie löscht den Partnercache (`pullBefore`).
    const localNames = new Set(localTables.map((table) => getTableName(table)));
    expect(order.filter((entityType) => !localNames.has(entityType))).toEqual(['revocation_notice']);
    const violations = localTables.flatMap((table) => {
      const child = getTableName(table);
      if (!order.includes(child)) return [];
      return getTableConfig(table)
        .foreignKeys.map((key) => getTableName(key.reference().foreignTable))
        .filter((parent) => parent !== child && order.includes(parent) && order.indexOf(parent) > order.indexOf(child))
        .map((parent) => `${child} → ${parent}`);
    });
    expect(violations).toEqual([]);
  });

  it('liefert eine Entität vor den Typen, die sie ausdrücklich nach sich verlangt', () => {
    const cache = pgTable('cache', { id: text('id').primaryKey() });
    const notice = pgTable('notice', { id: text('id').primaryKey() });

    const order = pullOrderOf([
      { entityType: 'cache', table: cache },
      { entityType: 'notice', table: notice, pullBefore: ['cache'] },
    ]);
    expect(order.entityTypes).toEqual(['notice', 'cache']);
  });

  it('behält ohne Abhängigkeit die Reihenfolge der Anmeldung und übergeht Verweise auf sich selbst', () => {
    const parent = pgTable('parent', { id: text('id').primaryKey() });
    const child = pgTable('child', { id: text('id').primaryKey(), parentId: text('parent_id').references(() => parent.id) });
    const self = pgTable('self', { id: text('id').primaryKey(), originalId: text('original_id').references((): AnyPgColumn => self.id) });

    const order = pullOrderOf([
      { entityType: 'child', table: child },
      { entityType: 'self', table: self },
      { entityType: 'parent', table: parent },
    ]);
    expect(order.entityTypes).toEqual(['self', 'parent', 'child']);
    expect([order.rankOf('self'), order.rankOf('child'), order.rankOf('unbekannt')]).toEqual([1, 3, 0]);
  });

  it('meldet ein pullBefore auf einen nicht angemeldeten Typ als Integrationsfehler', () => {
    const notice = pgTable('notice', { id: text('id').primaryKey() });

    expect(() => pullOrderOf([{ entityType: 'notice', table: notice, pullBefore: ['cahce'] }])).toThrow('nicht angemeldeten Typ cahce');
  });

  it('meldet Fremdschlüssel im Kreis als Integrationsfehler', () => {
    const a = pgTable('a', { id: text('id').primaryKey(), bId: text('b_id').references((): AnyPgColumn => b.id) });
    const b = pgTable('b', { id: text('id').primaryKey(), aId: text('a_id').references((): AnyPgColumn => a.id) });

    expect(() => pullOrderOf([{ entityType: 'a', table: a }, { entityType: 'b', table: b }])).toThrow('Fremdschlüssel im Kreis');
  });
});

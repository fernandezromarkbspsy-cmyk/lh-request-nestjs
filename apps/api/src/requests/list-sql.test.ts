import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildListFilterSql, listPageSize, statusesFor } from './list-sql';

// vitest runs with the workspace cwd (apps/api).
const contract = JSON.parse(
  readFileSync(
    resolve(
      process.cwd(),
      '../../packages/contracts/src/fixtures/laravel-request-list.contract.json',
    ),
    'utf8',
  ),
);

const now = new Date('2026-01-15T04:00:00Z');

describe('request list WHERE clause matches the Laravel filters', () => {
  it('starts with the 12 hour window', () => {
    const { sql, params } = buildListFilterSql({ role: 'ops_pic' }, now);
    expect(sql.startsWith('requests.created_at >= $1 AND ')).toBe(true);
    expect(params[0]).toEqual(new Date('2026-01-14T16:00:00Z'));
  });

  it('searches the same columns the Laravel list searches', () => {
    const { sql } = buildListFilterSql({ role: 'ops_pic', search: ' LH-9 ' }, now);
    const clause = sql.split(' AND ')[1];
    expect(clause).toContain(contract.searchSql.replaceAll('$SEARCH', '$2'));
    for (const column of contract.searchColumns) {
      expect(clause).toContain(`LOWER(CAST(requests.${column} AS TEXT)) LIKE $2`);
    }
  });

  it('shows PENDING and REROUTED together for fte_mm and doc_officer', () => {
    for (const role of ['fte_mm', 'doc_officer']) {
      const { params } = buildListFilterSql({ role, status: 'PENDING' }, now);
      expect(params).toContainEqual(['PENDING', 'REROUTED']);
    }
    for (const role of ['fte_ops', 'ops_pic']) {
      const { params } = buildListFilterSql({ role, status: 'PENDING' }, now);
      expect(params).toContainEqual(['PENDING']);
    }
    expect(statusesFor('fte_mm', 'DOCKED')).toEqual(['DOCKED']);
    expect(statusesFor('fte_mm', undefined)).toEqual([]);
  });

  it('keeps an open date end when only date_from is sent, like Laravel', () => {
    const { sql, params } = buildListFilterSql(
      { role: 'ops_pic', dateFrom: '2026-01-01' },
      now,
    );
    expect(sql).toContain('requests.request_timestamp >= $2');
    expect(sql).not.toContain('requests.request_timestamp <=');
    expect(params).toHaveLength(2);
  });

  it('fills both default business dates when neither is sent', () => {
    // 04:00 UTC is 12:00 in Manila, so the default window is today only.
    const { sql, params } = buildListFilterSql({ role: 'ops_pic' }, now);
    expect(sql).toContain('requests.request_timestamp >= $2');
    expect(sql).toContain('requests.request_timestamp <= $3');
    expect(params).toHaveLength(3);
    expect((params[1] as Date).toISOString()).toBe('2026-01-14T16:00:00.000Z');
    expect((params[2] as Date).toISOString()).toBe('2026-01-15T15:59:59.999Z');
  });

  it('includes yesterday before 06:00 Manila', () => {
    const earlyManila = new Date('2026-01-15T20:00:00Z'); // 04:00 on 16 Jan in Manila
    const { params } = buildListFilterSql({ role: 'ops_pic' }, earlyManila);
    expect((params[1] as Date).toISOString()).toBe('2026-01-14T16:00:00.000Z');
    expect((params[2] as Date).toISOString()).toBe('2026-01-16T15:59:59.999Z');
  });

  it('clamps the page size to the Laravel maximum', () => {
    expect(listPageSize(500)).toBe(contract.defaults.maxPageSize);
    expect(listPageSize(20)).toBe(contract.defaults.pageSize);
  });
});

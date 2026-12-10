import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REQUEST_STATUSES } from './domain.js';
import {
  DEFAULT_REQUEST_LIST_PAGE_SIZE,
  DEFAULT_REQUEST_LIST_SORT,
  MAX_REQUEST_LIST_PAGE_SIZE,
  MAX_REQUEST_LIST_SEARCH_LENGTH,
  REQUEST_LIST_SEARCH_COLUMNS,
  REQUEST_LIST_SORT_COLUMNS,
  REQUEST_LIST_STATUS_WEIGHTS,
  REQUEST_LIST_STATUS_WEIGHT_FALLBACK,
  buildListOrderSql,
  buildListSearchPattern,
  buildListSearchSql,
  resolveListOrder,
} from './request-list.js';

const fixturePath = fileURLToPath(
  new URL('./fixtures/laravel-request-list.contract.json', import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

describe('request list contract matches the Laravel contract copy', () => {
  it('has the same sort columns', () => {
    expect([...REQUEST_LIST_SORT_COLUMNS]).toEqual(fixture.sortColumns);
  });

  it('has the same search columns, including the approval columns', () => {
    expect([...REQUEST_LIST_SEARCH_COLUMNS]).toEqual(fixture.searchColumns);
  });

  it('has the same status rank', () => {
    expect(REQUEST_LIST_STATUS_WEIGHTS).toEqual(fixture.statusWeights);
    expect(REQUEST_LIST_STATUS_WEIGHT_FALLBACK).toBe(fixture.statusWeightFallback);
    // Every stored status has an explicit rank; none falls to ELSE.
    expect(Object.keys(REQUEST_LIST_STATUS_WEIGHTS).sort()).toEqual(
      [...REQUEST_STATUSES].sort(),
    );
  });

  it('has the same defaults and limits', () => {
    expect(DEFAULT_REQUEST_LIST_SORT).toBe(fixture.defaults.sort);
    expect(resolveListOrder('status').direction).toBe(fixture.defaults.direction.status);
    expect(resolveListOrder('created_at').direction).toBe(fixture.defaults.direction.other);
    expect(DEFAULT_REQUEST_LIST_PAGE_SIZE).toBe(fixture.defaults.pageSize);
    expect(MAX_REQUEST_LIST_PAGE_SIZE).toBe(fixture.defaults.maxPageSize);
    expect(MAX_REQUEST_LIST_SEARCH_LENGTH).toBe(fixture.defaults.maxSearchLength);
  });

  it('builds the same ORDER BY clause for each recorded case', () => {
    const cases: Array<[keyof typeof fixture.orderSql, [string | undefined, string | undefined]]> = [
      ['statusAsc', ['status', 'asc']],
      ['statusDesc', ['status', 'desc']],
      ['statusDefault', ['status', undefined]],
      ['createdAt', ['created_at', undefined]],
      ['clusterAsc', ['cluster', 'asc']],
    ];
    for (const [key, [sort, direction]] of cases) {
      expect(buildListOrderSql(sort, direction)).toBe(fixture.orderSql[key].sql);
    }
  });

  it('keeps created_at and id as the tie-breakers', () => {
    for (const direction of ['asc', 'desc'] as const) {
      const sql = buildListOrderSql('status', direction);
      for (const tieBreaker of fixture.tieBreakers.status) {
        expect(sql).toContain(tieBreaker);
      }
    }
    expect(buildListOrderSql('cluster', 'asc').endsWith(fixture.tieBreakers.other[0])).toBe(true);
  });

  it('builds the same search predicate over every text column', () => {
    expect(buildListSearchSql()).toBe(fixture.searchSql);
  });

  it('trims and lowercases the search term, and drops an empty one', () => {
    expect(buildListSearchPattern('  LH-42 ')).toBe('%lh-42%');
    expect(buildListSearchPattern('   ')).toBeNull();
    expect(buildListSearchPattern(undefined)).toBeNull();
    expect(buildListSearchPattern('x'.repeat(80))).toBe(`%${'x'.repeat(50)}%`);
  });

  it('orders every accepted sort column the way the Laravel rule does', () => {
    for (const sort of REQUEST_LIST_SORT_COLUMNS) {
      const sql = buildListOrderSql(sort, 'desc');
      if (sort === 'status') {
        expect(sql.startsWith('CASE requests.status ')).toBe(true);
        expect(sql).toContain('END DESC, requests.created_at DESC, requests.id DESC');
      } else {
        expect(sql).toBe(`requests.${sort} desc, requests.id DESC`);
      }
    }
  });
});

describe('live Laravel contract check', () => {
  const rebuildRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const repositoryPath =
    rebuildRoot + '../backend/app/Features/Requests/RequestRepository.php';

  it.skipIf(!existsSync(repositoryPath))(
    'matches the running Laravel source, not only the saved copy',
    () => {
      const output = execFileSync(process.execPath, ['tools/laravel-parity.mjs'], {
        cwd: rebuildRoot,
        encoding: 'utf8',
      });
      const live = JSON.parse(output);
      delete live.source.readAt;
      const saved = JSON.parse(JSON.stringify(fixture));
      delete saved.source.readAt;
      expect(live).toEqual(saved);
    },
  );
});

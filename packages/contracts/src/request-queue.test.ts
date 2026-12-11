import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  QUEUE_DEFAULT_LIMIT,
  QUEUE_MAX_LIMIT,
  QUEUE_MIN_LIMIT,
  QUEUE_ORDER_SQL,
  QUEUE_ROLE_SCOPES,
  QueueCursorError,
  buildQueueCursorClause,
  buildQueueScopeSql,
  clampQueueLimit,
  decodeQueueCursor,
  encodeQueueCursor,
} from './request-queue.js';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('./fixtures/laravel-request-queue.contract.json', import.meta.url)),
    'utf8',
  ),
);

describe('queue contract matches the Laravel contract copy', () => {
  it('uses the same role scopes', () => {
    expect(QUEUE_ROLE_SCOPES).toEqual(fixture.roleScopes);
  });

  it('builds the same scope SQL for each role', () => {
    for (const [role, sql] of Object.entries(fixture.scopeSql)) {
      expect(buildQueueScopeSql(role)).toBe(sql);
    }
  });

  it('shows nothing to an unknown role', () => {
    expect(fixture.unknownRoleSeesNothing).toBe(true);
    expect(buildQueueScopeSql('unknown')).toBe('1 = 0');
  });

  it('orders newest first, then id', () => {
    expect(QUEUE_ORDER_SQL).toBe(fixture.orderSql);
  });

  it('clamps the limit the way Laravel does', () => {
    expect(QUEUE_DEFAULT_LIMIT).toBe(fixture.limit.default);
    expect(QUEUE_MIN_LIMIT).toBe(fixture.limit.min);
    expect(QUEUE_MAX_LIMIT).toBe(fixture.limit.max);
    expect(clampQueueLimit(undefined)).toBe(100);
    expect(clampQueueLimit(0)).toBe(1);
    expect(clampQueueLimit(-5)).toBe(1);
    expect(clampQueueLimit(1000)).toBe(100);
    expect(clampQueueLimit(42)).toBe(42);
  });

  it('does not reuse the list filters', () => {
    expect(fixture.filters.twelveHourWindow).toBe(false);
    expect(fixture.filters.listFilters).toBe(false);
    expect(fixture.filters.dateFrom).toBe(true);
    expect(fixture.filters.dateTo).toBe(true);
    expect(fixture.filters.defaultDates).toBe(true);
  });

  it('pages with a keyset cursor on created_at and id', () => {
    expect(fixture.cursor.createdAtLt).toBe(true);
    expect(fixture.cursor.idLtOnTie).toBe(true);
    expect(fixture.cursor.payloadKeys).toEqual(['created_at', 'id']);
    expect(fixture.cursor.base64Url).toBe(true);
    expect(buildQueueCursorClause()).toContain('requests.created_at < $CURSOR_AT');
    expect(buildQueueCursorClause()).toContain('requests.id < $CURSOR_ID');
  });

  it('reads a cursor from either app during the rollout', () => {
    const id = '00000000-0000-0000-0000-00000000000a';
    expect(decodeQueueCursor(encodeQueueCursor('2026-06-10T01:00:00.000Z', id))).toEqual({
      createdAt: '2026-06-10T01:00:00.000Z',
      id,
    });
    // Laravel writes the timestamp as `YYYY-MM-DD HH:MM:SS`.
    const laravelCursor = Buffer.from(
      JSON.stringify({ created_at: '2026-06-10 01:00:00', id }),
    ).toString('base64url');
    expect(decodeQueueCursor(laravelCursor)).toEqual({
      createdAt: '2026-06-10T01:00:00.000Z',
      id,
    });
    // Padded base64 is accepted too.
    const padded = Buffer.from(JSON.stringify({ created_at: '2026-06-10 01:00:00', id }))
      .toString('base64');
    expect(decodeQueueCursor(padded).id).toBe(id);
  });

  it('rejects a broken cursor', () => {
    expect(() => decodeQueueCursor('not-a-cursor')).toThrow(QueueCursorError);
    expect(() =>
      decodeQueueCursor(Buffer.from(JSON.stringify({ id: 'x' })).toString('base64url')),
    ).toThrow(QueueCursorError);
    expect(() =>
      decodeQueueCursor(
        Buffer.from(JSON.stringify({ created_at: 'nope', id: 'x' })).toString('base64url'),
      ),
    ).toThrow(QueueCursorError);
  });
});

describe('live Laravel queue check', () => {
  const rebuildRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const repositoryPath =
    rebuildRoot + '../backend/app/Features/Requests/RequestRepository.php';

  it.skipIf(!existsSync(repositoryPath))(
    'matches the running Laravel source, not only the saved copy',
    () => {
      const output = execFileSync(process.execPath, ['tools/laravel-queue-parity.mjs'], {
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

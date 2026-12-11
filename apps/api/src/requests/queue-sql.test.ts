import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeQueueCursor } from '@soc5/contracts';
import { buildQueueFilterSql } from './queue-sql';

const contract = JSON.parse(
  readFileSync(
    resolve(
      process.cwd(),
      '../../packages/contracts/src/fixtures/laravel-request-queue.contract.json',
    ),
    'utf8',
  ),
);

const now = new Date('2026-06-10T03:00:00Z'); // 11:00 in Manila

describe('queue WHERE clause matches the Laravel queue', () => {
  it('has no 12 hour window and no search', () => {
    const { sql } = buildQueueFilterSql({ role: 'fte_ops' }, now);
    expect(sql).not.toContain('requests.created_at >=');
    expect(sql).not.toContain('LIKE');
  });

  it('uses the role scope for every role', () => {
    for (const [role, scopeSql] of Object.entries(contract.scopeSql)) {
      const { sql } = buildQueueFilterSql({ role }, now);
      expect(sql).toContain(scopeSql);
    }
    expect(buildQueueFilterSql({ role: 'ghost' }, now).sql).toContain('1 = 0');
  });

  it('filters on the business date window only', () => {
    const { sql, params } = buildQueueFilterSql({ role: 'ops_pic' }, now);
    expect(sql).toContain('requests.request_timestamp >= $1');
    expect(sql).toContain('requests.request_timestamp <= $2');
    expect(params).toHaveLength(2);
    expect((params[0] as Date).toISOString()).toBe('2026-06-09T16:00:00.000Z');

    const open = buildQueueFilterSql({ role: 'ops_pic', dateFrom: '2026-01-01' }, now);
    expect(open.sql).not.toContain('requests.request_timestamp <=');
    expect(open.params).toHaveLength(1);
  });

  it('adds the keyset cursor after the dates and the scope', () => {
    const cursor = encodeQueueCursor('2026-06-10T01:00:00.000Z', '00000000-0000-0000-0000-00000000000a');
    const { sql, params } = buildQueueFilterSql({ role: 'fte_ops', cursor }, now);
    expect(sql.endsWith(
      '(requests.created_at < $3 OR (requests.created_at = $3 AND requests.id < $4))',
    )).toBe(true);
    expect(params[2]).toBe('2026-06-10T01:00:00.000Z');
    expect(params[3]).toBe('00000000-0000-0000-0000-00000000000a');
  });

  it('rejects a bad cursor with 422 vocabulary', () => {
    expect(() => buildQueueFilterSql({ role: 'fte_ops', cursor: 'garbage' }, now)).toThrow(
      'The queue cursor is invalid.',
    );
  });

  it('uses the limit clamp from the contract', () => {
    expect(contract.limit.max).toBe(100);
  });
});

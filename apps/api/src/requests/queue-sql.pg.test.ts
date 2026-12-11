import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { QUEUE_ORDER_SQL, clampQueueLimit, encodeQueueCursor } from '@soc5/contracts';
import { buildQueueFilterSql } from './queue-sql';

/**
 * Runs the queue SQL on PostgreSQL (PGlite) against real rows, to check the
 * role scope, the keyset cursor and the fact that the queue has no 12 hour
 * window.
 */

const now = new Date('2026-06-10T03:00:00Z'); // 11:00 in Manila on 10 June

interface Row {
  id: string;
  status: string;
  driverId: string | null;
  createdAt: string;
  requestTimestamp: string;
}

const id = (suffix: string) => `00000000-0000-0000-0000-0000000000${suffix}`;

const rows: Row[] = [
  { id: id('01'), status: 'PENDING', driverId: null, createdAt: '2026-06-10T01:00:00Z', requestTimestamp: '2026-06-10T01:00:00Z' },
  { id: id('02'), status: 'REROUTED', driverId: null, createdAt: '2026-06-10T02:00:00Z', requestTimestamp: '2026-06-10T02:00:00Z' },
  { id: id('03'), status: 'REQUESTED', driverId: null, createdAt: '2026-06-10T02:30:00Z', requestTimestamp: '2026-06-10T02:30:00Z' },
  { id: id('04'), status: 'DOCKING', driverId: null, createdAt: '2026-06-10T01:30:00Z', requestTimestamp: '2026-06-10T01:30:00Z' },
  { id: id('05'), status: 'DOCKING', driverId: '', createdAt: '2026-06-10T01:40:00Z', requestTimestamp: '2026-06-10T01:40:00Z' },
  { id: id('06'), status: 'DOCKING', driverId: '123', createdAt: '2026-06-10T02:10:00Z', requestTimestamp: '2026-06-10T02:10:00Z' },
  { id: id('07'), status: 'DOCKED', driverId: '123', createdAt: '2026-06-10T00:30:00Z', requestTimestamp: '2026-06-10T00:30:00Z' },
  { id: id('08'), status: 'REJECTED', driverId: null, createdAt: '2026-06-10T02:45:00Z', requestTimestamp: '2026-06-10T02:45:00Z' },
  // Dated 9 June in Manila, and 15.5 hours old: outside the list window, inside
  // the queue when the date filter opens up.
  { id: id('09'), status: 'PENDING', driverId: null, createdAt: '2026-06-09T15:30:00Z', requestTimestamp: '2026-06-09T15:30:00Z' },
  // Same created_at: the id tie-breaker must decide.
  { id: id('11'), status: 'PENDING', driverId: null, createdAt: '2026-06-10T02:50:00Z', requestTimestamp: '2026-06-10T02:50:00Z' },
  { id: id('12'), status: 'PENDING', driverId: null, createdAt: '2026-06-10T02:50:00Z', requestTimestamp: '2026-06-10T02:50:00Z' },
];

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TYPE request_status AS ENUM
      ('PENDING','REQUESTED','REJECTED','REROUTED','ASSIGNED','DOCKING','DOCKED','CANCELLED');
    CREATE TABLE requests (
      id uuid PRIMARY KEY,
      request_timestamp timestamptz NOT NULL,
      status request_status NOT NULL DEFAULT 'PENDING',
      driver_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  for (const row of rows) {
    await db.query(
      `INSERT INTO requests (id, status, driver_id, created_at, request_timestamp)
       VALUES ($1, $2, $3, $4, $5)`,
      [row.id, row.status, row.driverId, row.createdAt, row.requestTimestamp],
    );
  }
});

async function queueIds(
  role: string,
  options: { dateFrom?: string; dateTo?: string; cursor?: string; limit?: number } = {},
): Promise<string[]> {
  const limit = clampQueueLimit(options.limit);
  const filters = buildQueueFilterSql(
    { role, dateFrom: options.dateFrom, dateTo: options.dateTo, cursor: options.cursor },
    now,
  );
  const result = await db.query<{ id: string }>(
    `SELECT requests.id FROM requests WHERE ${filters.sql} ORDER BY ${QUEUE_ORDER_SQL} ` +
      `LIMIT $${filters.params.length + 1}`,
    [
      ...filters.params.map((value) => (value instanceof Date ? value.toISOString() : value)),
      limit,
    ],
  );
  return result.rows.map((row) => row.id);
}

describe('queue SQL on PostgreSQL', () => {
  it('gives fte_ops PENDING and REROUTED, newest first', async () => {
    expect(await queueIds('fte_ops')).toEqual([id('12'), id('11'), id('02'), id('01')]);
  });

  it('gives fte_mm only REQUESTED', async () => {
    expect(await queueIds('fte_mm')).toEqual([id('03')]);
  });

  it('gives doc_officer DOCKING rows with no driver', async () => {
    expect(await queueIds('doc_officer')).toEqual([id('05'), id('04')]);
  });

  it('gives ops_pic DOCKING with a driver, plus DOCKED', async () => {
    expect(await queueIds('ops_pic')).toEqual([id('06'), id('07')]);
  });

  it('gives an unknown role nothing', async () => {
    expect(await queueIds('guest')).toEqual([]);
  });

  it('has no 12 hour window, unlike the list', async () => {
    // Row 09 is older than 12 hours; opening the date shows it.
    expect(await queueIds('fte_ops')).not.toContain(id('09'));
    const opened = await queueIds('fte_ops', { dateFrom: '2026-06-09' });
    expect(opened).toContain(id('09'));
  });

  it('pages with a stable keyset cursor', async () => {
    const pageOne = await queueIds('fte_ops', { limit: 2 });
    expect(pageOne).toEqual([id('12'), id('11')]);

    const cursor = encodeQueueCursor('2026-06-10T02:50:00.000Z', id('11'));
    const pageTwo = await queueIds('fte_ops', { limit: 2, cursor });
    expect(pageTwo).toEqual([id('02'), id('01')]);

    expect([...pageOne, ...pageTwo]).toEqual(await queueIds('fte_ops', { limit: 10 }));
  });

  it('drops rows that are not in the date window', async () => {
    const limited = await queueIds('fte_ops', { dateFrom: '2026-06-10' });
    expect(limited).not.toContain(id('09'));
  });
});

import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildListOrderSql } from '@soc5/contracts';
import { buildListFilterSql, listPageSize } from './list-sql';

/**
 * These tests run the request list SQL on PostgreSQL (PGlite, a PostgreSQL
 * build that runs in Node) against real rows. They check the three rules the
 * Laravel list owns: the status rank order, the search over every column, and
 * the Manila business-date window.
 */

const now = new Date('2026-06-10T03:00:00Z'); // 11:00 in Manila on 10 June

interface Row {
  id: string;
  status: string;
  createdAt: string;
  requestTimestamp: string;
  cluster: string;
  region: string;
  rejectionRemarks?: string;
  driverId?: string;
  plateNumber?: string;
}

const rows: Row[] = [
  // Same created_at and different ids: the id tie-breaker must decide.
  { id: '00000000-0000-0000-0000-00000000000a', status: 'PENDING', createdAt: '2026-06-10T01:00:00Z', requestTimestamp: '2026-06-10T02:00:00Z', cluster: 'A', region: 'NCR' },
  { id: '00000000-0000-0000-0000-00000000000b', status: 'PENDING', createdAt: '2026-06-10T01:00:00Z', requestTimestamp: '2026-06-10T02:10:00Z', cluster: 'B', region: 'NCR' },
  { id: '00000000-0000-0000-0000-00000000000c', status: 'DOCKED', createdAt: '2026-06-10T02:00:00Z', requestTimestamp: '2026-06-10T02:20:00Z', cluster: 'C', region: 'NCR', driverId: '4815123' },
  { id: '00000000-0000-0000-0000-00000000000d', status: 'CANCELLED', createdAt: '2026-06-10T00:00:00Z', requestTimestamp: '2026-06-10T02:30:00Z', cluster: 'D', region: 'NCR', rejectionRemarks: 'Need bigger truck ZEBRA' },
  { id: '00000000-0000-0000-0000-00000000000e', status: 'REJECTED', createdAt: '2026-06-10T03:00:00Z', requestTimestamp: '2026-06-10T03:10:00Z', cluster: 'E', region: 'NCR' },
  { id: '00000000-0000-0000-0000-00000000000f', status: 'DOCKING', createdAt: '2026-06-10T03:30:00Z', requestTimestamp: '2026-06-10T03:40:00Z', cluster: 'F', region: 'NCR', plateNumber: 'ABC-1234' },
  // Outside the 12 hour window.
  { id: '00000000-0000-0000-0000-000000000010', status: 'REQUESTED', createdAt: '2026-06-09T12:00:00Z', requestTimestamp: '2026-06-09T13:00:00Z', cluster: 'G', region: 'NCR' },
  // Inside the 12 hour window, but dated yesterday in Manila (before 10 June).
  { id: '00000000-0000-0000-0000-000000000011', status: 'REQUESTED', createdAt: '2026-06-09T15:30:00Z', requestTimestamp: '2026-06-09T15:30:00Z', cluster: 'H', region: 'NCR' },
];

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TYPE request_status AS ENUM
      ('PENDING','REQUESTED','REJECTED','REROUTED','ASSIGNED','DOCKING','DOCKED','CANCELLED');
    CREATE TABLE requests (
      id uuid PRIMARY KEY,
      request_timestamp timestamptz NOT NULL,
      cluster text NOT NULL,
      region text NOT NULL,
      dock_no text NOT NULL DEFAULT 'D1',
      backlogs integer NOT NULL DEFAULT 0,
      backlogs_timestamp timestamptz,
      ob_fte text,
      truck_size text NOT NULL DEFAULT '4W',
      truck_type text NOT NULL DEFAULT 'DRYLEASE',
      plate_number text,
      provide_time timestamptz,
      linehaul_trip_no text,
      linehaul_trip_at timestamptz,
      docked_time timestamptz,
      status request_status NOT NULL DEFAULT 'PENDING',
      workflow varchar(16),
      rejection_remarks text,
      driver_id text,
      driver_assigned_at timestamptz,
      created_by uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      approval_status text,
      approved_by uuid,
      approved_at timestamptz,
      approval_source text,
      rejected_by uuid,
      rejected_at timestamptz,
      approval_version integer,
      approval_correlation_id uuid,
      rejection_return_role text,
      cancellation_remarks text
    );
  `);

  for (const row of rows) {
    await db.query(
      `INSERT INTO requests
         (id, request_timestamp, cluster, region, status, created_at,
          rejection_remarks, driver_id, plate_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        row.id,
        row.requestTimestamp,
        row.cluster,
        row.region,
        row.status,
        row.createdAt,
        row.rejectionRemarks ?? null,
        row.driverId ?? null,
        row.plateNumber ?? null,
      ],
    );
  }
});

interface ListQuery {
  status?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  sort?: string;
  direction?: string;
  page?: number;
  per_page?: number;
}

async function listIds(query: ListQuery, role = 'ops_pic'): Promise<string[]> {
  const filters = buildListFilterSql(
    {
      role,
      status: query.status,
      search: query.search,
      dateFrom: query.date_from,
      dateTo: query.date_to,
    },
    now,
  );
  const orderSql = buildListOrderSql(query.sort, query.direction);
  const perPage = listPageSize(query.per_page ?? 20);
  const offset = ((query.page ?? 1) - 1) * perPage;
  const result = await db.query<{ id: string }>(
    `SELECT requests.id FROM requests WHERE ${filters.sql} ORDER BY ${orderSql} ` +
      `LIMIT $${filters.params.length + 1} OFFSET $${filters.params.length + 2}`,
    [
      ...filters.params.map((value) =>
        value instanceof Date ? value.toISOString() : value,
      ),
      perPage,
      offset,
    ],
  );
  return result.rows.map((row) => row.id);
}

describe('request list SQL on PostgreSQL', () => {
  it('orders by status rank, then created_at DESC, then id DESC', async () => {
    expect(await listIds({})).toEqual([
      '00000000-0000-0000-0000-00000000000d', // CANCELLED
      '00000000-0000-0000-0000-00000000000e', // REJECTED
      '00000000-0000-0000-0000-00000000000b', // PENDING, newer id first
      '00000000-0000-0000-0000-00000000000a',
      '00000000-0000-0000-0000-00000000000f', // DOCKING
      '00000000-0000-0000-0000-00000000000c', // DOCKED
    ]);
  });

  it('reverses the status rank for direction=desc', async () => {
    expect(await listIds({ sort: 'status', direction: 'desc' })).toEqual([
      '00000000-0000-0000-0000-00000000000c',
      '00000000-0000-0000-0000-00000000000f',
      '00000000-0000-0000-0000-00000000000b',
      '00000000-0000-0000-0000-00000000000a',
      '00000000-0000-0000-0000-00000000000e',
      '00000000-0000-0000-0000-00000000000d',
    ]);
  });

  it('orders by created_at descending by default for that sort', async () => {
    expect(await listIds({ sort: 'created_at' })).toEqual([
      '00000000-0000-0000-0000-00000000000f',
      '00000000-0000-0000-0000-00000000000e',
      '00000000-0000-0000-0000-00000000000c',
      '00000000-0000-0000-0000-00000000000b',
      '00000000-0000-0000-0000-00000000000a',
      '00000000-0000-0000-0000-00000000000d',
    ]);
  });

  it('orders by cluster ascending, then id DESC', async () => {
    expect(await listIds({ sort: 'cluster', direction: 'asc' })).toEqual([
      '00000000-0000-0000-0000-00000000000a',
      '00000000-0000-0000-0000-00000000000b',
      '00000000-0000-0000-0000-00000000000c',
      '00000000-0000-0000-0000-00000000000d',
      '00000000-0000-0000-0000-00000000000e',
      '00000000-0000-0000-0000-00000000000f',
    ]);
  });

  it('searches columns the old five-column search did not touch', async () => {
    // rejection_remarks and driver_id are outside cluster/region/dock/plate/trip.
    expect(await listIds({ search: 'zebra' })).toEqual([
      '00000000-0000-0000-0000-00000000000d',
    ]);
    expect(await listIds({ search: 'ZEBRA' })).toEqual([
      '00000000-0000-0000-0000-00000000000d',
    ]);
    expect(await listIds({ search: '4815123' })).toEqual([
      '00000000-0000-0000-0000-00000000000c',
    ]);
    expect(await listIds({ search: 'abc-123' })).toEqual([
      '00000000-0000-0000-0000-00000000000f',
    ]);
    expect(await listIds({ search: 'nothing-matches' })).toEqual([]);
  });

  it('applies the 12 hour window', async () => {
    const ids = await listIds({});
    expect(ids).not.toContain('00000000-0000-0000-0000-000000000010');
  });

  it('applies the default Manila business date, and opens it with date_from', async () => {
    const today = await listIds({});
    // Row 11 is inside the 12 hour window but dated 9 June in Manila.
    expect(today).not.toContain('00000000-0000-0000-0000-000000000011');

    const withYesterday = await listIds({ date_from: '2026-06-09' });
    expect(withYesterday).toContain('00000000-0000-0000-0000-000000000011');
    // Still limited by the 12 hour window, as in Laravel.
    expect(withYesterday).not.toContain('00000000-0000-0000-0000-000000000010');
  });

  it('keeps one stable order across pages', async () => {
    const all = await listIds({ per_page: 100 });
    const pageOne = await listIds({ per_page: 2, page: 1 });
    const pageTwo = await listIds({ per_page: 2, page: 2 });
    const pageThree = await listIds({ per_page: 2, page: 3 });
    expect([...pageOne, ...pageTwo, ...pageThree]).toEqual(all);
    expect(new Set(all).size).toBe(all.length);
  });

  it('filters by status, with the fte_mm PENDING expansion', async () => {
    expect(await listIds({ status: 'PENDING' }, 'fte_mm')).toEqual([
      '00000000-0000-0000-0000-00000000000b',
      '00000000-0000-0000-0000-00000000000a',
    ]);
    expect(await listIds({ status: 'DOCKED' }, 'ops_pic')).toEqual([
      '00000000-0000-0000-0000-00000000000c',
    ]);
  });
});

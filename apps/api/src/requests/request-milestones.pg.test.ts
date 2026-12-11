import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { attachMilestoneTimes, buildMilestoneSql } from './request-milestones';

/**
 * Runs the milestone query on PostgreSQL (PGlite) against real event rows, to
 * check the latest-event rule of `RequestRepository::withWorkflowActors()`:
 * newest `created_at` first, then the highest `id`, one row per type.
 */

const first = '00000000-0000-0000-0000-0000000000b1';
const second = '00000000-0000-0000-0000-0000000000b2';
const third = '00000000-0000-0000-0000-0000000000b3';

const db = new PGlite();
/** Id of the event that the created_at tie must choose. */
let tieWinner = '';

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE request_events (
      id bigserial PRIMARY KEY,
      request_id uuid NOT NULL,
      event_type text NOT NULL,
      created_at timestamptz NOT NULL
    );
  `);

  const insert = async (requestId: string, eventType: string, createdAt: string) => {
    const result = await db.query<{ id: string | number }>(
      `INSERT INTO request_events (request_id, event_type, created_at) VALUES ($1, $2, $3) RETURNING id`,
      [requestId, eventType, createdAt],
    );
    return String(result.rows[0].id);
  };

  // Two assignments: the later one must win.
  await insert(first, 'TRUCK_ASSIGNED', '2026-06-10T04:00:00Z');
  await insert(first, 'TRUCK_ASSIGNED', '2026-06-10T06:00:00Z');
  await insert(first, 'TRUCK_DOCKED', '2026-06-10T07:00:00Z');
  await insert(first, 'TRUCK_DOCKED', '2026-06-10T05:00:00Z');
  // Same created_at: the higher id must win.
  await insert(second, 'TRUCK_ASSIGNED', '2026-06-10T06:00:00Z');
  tieWinner = await insert(second, 'TRUCK_ASSIGNED', '2026-06-10T06:00:00Z');
  // Other event types do not count.
  await insert(third, 'REQUEST_CREATED', '2026-06-10T09:00:00Z');
});

async function timesFor(ids: string[]) {
  const lookup = buildMilestoneSql(ids)!;
  const result = await db.query<{
    request_id: string;
    event_type: string;
    created_at: Date;
  }>(lookup.sql, lookup.params);
  const attached = attachMilestoneTimes(
    ids.map((id) => ({ id })),
    result.rows,
  );
  return new Map(attached.map((row) => [row.id, row]));
}

describe('milestone event times on PostgreSQL', () => {
  it('takes the latest event of each type', async () => {
    const times = await timesFor([first]);
    expect(times.get(first)!.provideTimeEventAt?.toISOString()).toBe('2026-06-10T06:00:00.000Z');
    expect(times.get(first)!.dockedTimeEventAt?.toISOString()).toBe('2026-06-10T07:00:00.000Z');
  });

  it('breaks a created_at tie with the highest id', async () => {
    const lookup = buildMilestoneSql([second])!;
    const result = await db.query<{ event_type: string; created_at: Date }>(
      lookup.sql.replace('created_at ', 'id, created_at '),
      lookup.params,
    );
    const chosen = result.rows.find((row) => row.event_type === 'TRUCK_ASSIGNED');
    expect(String((chosen as unknown as { id: string | number }).id)).toBe(String(tieWinner));
    expect((await timesFor([second])).get(second)!.provideTimeEventAt).not.toBeNull();
  });

  it('leaves both times null when the events are missing', async () => {
    const times = await timesFor([third]);
    expect(times.get(third)!.provideTimeEventAt).toBeNull();
    expect(times.get(third)!.dockedTimeEventAt).toBeNull();
  });

  it('loads a whole page with one query', async () => {
    const times = await timesFor([first, second, third]);
    expect(times.size).toBe(3);
    expect(times.get(first)!.dockedTimeEventAt).not.toBeNull();
    expect(times.get(second)!.dockedTimeEventAt).toBeNull();
  });

  it('does not query an empty page', () => {
    expect(buildMilestoneSql([])).toBeNull();
  });
});

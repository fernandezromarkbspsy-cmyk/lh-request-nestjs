import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { attachActorFields, buildActorSql } from './request-actors';

/**
 * Runs the actor query on PostgreSQL (PGlite) against real event rows, to
 * check `RequestRepository::withWorkflowActors()`: the latest event of each
 * type gives the actor id, and that actor's profile gives the name.
 */

const approved = '00000000-0000-0000-0000-0000000000d1';
const assigned = '00000000-0000-0000-0000-0000000000d2';
const driver = '00000000-0000-0000-0000-0000000000d3';
const gone = '00000000-0000-0000-0000-0000000000d4';

const first = '00000000-0000-0000-0000-0000000000e1';
const second = '00000000-0000-0000-0000-0000000000e2';
const third = '00000000-0000-0000-0000-0000000000e3';

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE profiles (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE request_events (
      id bigserial PRIMARY KEY,
      request_id uuid NOT NULL,
      event_type text NOT NULL,
      actor_id uuid,
      created_at timestamptz NOT NULL
    );
  `);
  const profile = (id: string, name: string) =>
    db.query(`INSERT INTO profiles (id, name) VALUES ($1, $2)`, [id, name]);
  await profile(approved, 'Ops Approver');
  await profile(assigned, 'MM Assigner');
  await profile(driver, 'Doc Officer');
  await profile(gone, 'Former Doc Officer');

  const insert = (requestId: string, eventType: string, actorId: string | null, at: string) =>
    db.query(
      `INSERT INTO request_events (request_id, event_type, actor_id, created_at)
       VALUES ($1, $2, $3::uuid, $4)`,
      [requestId, eventType, actorId, at],
    );

  // Two approvals: the later one must win.
  await insert(first, 'REQUEST_APPROVED', approved, '2026-06-10T02:00:00Z');
  await insert(first, 'REQUEST_APPROVED', gone, '2026-06-10T03:00:00Z');
  await insert(first, 'TRUCK_ASSIGNED', assigned, '2026-06-10T04:00:00Z');
  await insert(first, 'DRIVER_ASSIGNED', driver, '2026-06-10T05:00:00Z');
  // No actor on the event: both fields stay null.
  await insert(second, 'REQUEST_APPROVED', null, '2026-06-10T02:00:00Z');
  // Deleted profile: the id stays, the name is null.
  await insert(third, 'DRIVER_ASSIGNED', gone, '2026-06-10T06:00:00Z');
  await db.query(`DELETE FROM profiles WHERE id = $1`, [gone]);
});

async function fieldsFor(ids: string[]) {
  const lookup = buildActorSql(ids)!;
  const result = await db.query<{
    request_id: string;
    event_type: string;
    actor_id: string | null;
    actor_name: string | null;
  }>(lookup.sql, lookup.params);
  return new Map(
    attachActorFields(
      ids.map((id) => ({ id })),
      result.rows,
    ).map((row) => [row.id, row]),
  );
}

describe('workflow actors on PostgreSQL', () => {
  it('takes the actor id and name from the latest event of each type', async () => {
    const fields = (await fieldsFor([first])).get(first)!;
    expect(fields.fteOpsId).toBe(gone);
    expect(fields.fteOpsName).toBeNull();
    expect(fields.mmFteId).toBe(assigned);
    expect(fields.mmFteName).toBe('MM Assigner');
    expect(fields.docOfficerId).toBe(driver);
    expect(fields.docOfficerName).toBe('Doc Officer');
  });

  it('keeps both fields null when the event has no actor', async () => {
    const fields = (await fieldsFor([second])).get(second)!;
    expect(fields.fteOpsId).toBeNull();
    expect(fields.fteOpsName).toBeNull();
    expect(fields.mmFteId).toBeNull();
    expect(fields.docOfficerId).toBeNull();
  });

  it('keeps the id but not the name when the profile is deleted', async () => {
    const fields = (await fieldsFor([third])).get(third)!;
    expect(fields.docOfficerId).toBe(gone);
    expect(fields.docOfficerName).toBeNull();
  });

  it('fills nulls when the request has no such events', async () => {
    const fields = new Map(
      attachActorFields([{ id: first }], []).map((row) => [row.id, row]),
    ).get(first)!;
    expect(fields).toEqual({
      id: first,
      fteOpsId: null,
      fteOpsName: null,
      mmFteId: null,
      mmFteName: null,
      docOfficerId: null,
      docOfficerName: null,
    });
  });

  it('loads a whole page with one query', async () => {
    const fields = await fieldsFor([first, second, third]);
    expect(fields.size).toBe(3);
    expect(fields.get(first)!.mmFteName).toBe('MM Assigner');
    expect(fields.get(second)!.mmFteName).toBeNull();
  });

  it('does not query an empty page', () => {
    expect(buildActorSql([])).toBeNull();
  });
});

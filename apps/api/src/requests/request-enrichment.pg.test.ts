import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  attachEnrichment,
  buildEnrichmentSql,
  isProfileId,
  type EnrichmentRow,
} from './request-enrichment';

/**
 * Runs the one enrichment query on PostgreSQL (PGlite) against real rows. It
 * covers what three separate loaders used to check: the two profile names, the
 * milestone times and the workflow actors.
 */

const pic = '00000000-0000-0000-0000-0000000000a1';
const creator = '00000000-0000-0000-0000-0000000000a2';
const unknown = '00000000-0000-0000-0000-0000000000a3';
const approved = '00000000-0000-0000-0000-0000000000d1';
const assigned = '00000000-0000-0000-0000-0000000000d2';
const driver = '00000000-0000-0000-0000-0000000000d3';
const gone = '00000000-0000-0000-0000-0000000000d4';

const full = '00000000-0000-0000-0000-0000000000e1';
const legacy = '00000000-0000-0000-0000-0000000000e2';
const bare = '00000000-0000-0000-0000-0000000000e3';
const blank = '00000000-0000-0000-0000-0000000000e4';

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE profiles (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE requests (id uuid PRIMARY KEY, ob_fte text, created_by uuid);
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
  await profile(pic, 'Ops PIC One');
  await profile(creator, 'Request Creator');
  await profile(approved, 'Ops Approver');
  await profile(assigned, 'MM Assigner');
  await profile(driver, 'Doc Officer');
  await profile(gone, 'Former Doc Officer');

  const request = (id: string, obFte: string | null, createdBy: string | null) =>
    db.query(`INSERT INTO requests (id, ob_fte, created_by) VALUES ($1, $2, $3::uuid)`, [
      id,
      obFte,
      createdBy,
    ]);
  await request(full, pic, creator);
  await request(legacy, 'not-a-uuid', creator);
  await request(bare, unknown, unknown);
  await request(blank, '', creator);

  const insert = (requestId: string, eventType: string, actorId: string | null, at: string) =>
    db.query(
      `INSERT INTO request_events (request_id, event_type, actor_id, created_at)
       VALUES ($1, $2, $3::uuid, $4)`,
      [requestId, eventType, actorId, at],
    );

  // Full row: two approvals, two assignments and two docking events.
  await insert(full, 'REQUEST_APPROVED', approved, '2026-06-10T02:00:00Z');
  await insert(full, 'REQUEST_APPROVED', gone, '2026-06-10T03:00:00Z');
  await insert(full, 'TRUCK_ASSIGNED', assigned, '2026-06-10T04:00:00Z');
  await insert(full, 'TRUCK_ASSIGNED', assigned, '2026-06-10T06:00:00Z');
  await insert(full, 'TRUCK_DOCKED', assigned, '2026-06-10T05:00:00Z');
  await insert(full, 'TRUCK_DOCKED', assigned, '2026-06-10T07:00:00Z');
  await insert(full, 'DRIVER_ASSIGNED', driver, '2026-06-10T05:30:00Z');
  // Legacy ob_fte: an approval with no actor, and a created_at tie on assignment.
  await insert(legacy, 'REQUEST_APPROVED', null, '2026-06-10T02:00:00Z');
  await insert(legacy, 'TRUCK_ASSIGNED', approved, '2026-06-10T06:00:00Z');
  await insert(legacy, 'TRUCK_ASSIGNED', assigned, '2026-06-10T06:00:00Z');
  // Bare row: a deleted profile, and an event type that is not an actor field.
  await insert(bare, 'DRIVER_ASSIGNED', gone, '2026-06-10T06:00:00Z');
  await insert(bare, 'REQUEST_CREATED', pic, '2026-06-10T09:00:00Z');

  await db.query(`DELETE FROM profiles WHERE id = $1`, [gone]);
});

async function enrich(ids: string[]) {
  const lookup = buildEnrichmentSql(ids);
  if (!lookup) return [];
  const result = await db.query<EnrichmentRow>(lookup.sql, lookup.params);
  expect(result.rows).toHaveLength(ids.length);
  return attachEnrichment(
    ids.map((id) => ({ id })),
    result.rows,
  );
}

describe('request enrichment on PostgreSQL', () => {
  it('fills the Ops PIC name and the creator name', async () => {
    const [row] = await enrich([full]);
    expect(row.obFteName).toBe('Ops PIC One');
    expect(row.createdByName).toBe('Request Creator');
  });

  it('gives a null ob_fte_name for a legacy value that is not a UUID', async () => {
    const [row] = await enrich([legacy]);
    expect(row.obFteName).toBeNull();
    expect(row.createdByName).toBe('Request Creator');
  });

  it('keeps an empty ob_fte null and a missing profile null', async () => {
    const [empty, missing] = await enrich([blank, bare]);
    expect(empty.obFteName).toBeNull();
    expect(missing.obFteName).toBeNull();
    expect(missing.createdByName).toBeNull();
  });

  it('takes the latest TRUCK_ASSIGNED and TRUCK_DOCKED time', async () => {
    const [row] = await enrich([full]);
    expect(row.provideTimeEventAt?.toISOString()).toBe('2026-06-10T06:00:00.000Z');
    expect(row.dockedTimeEventAt?.toISOString()).toBe('2026-06-10T07:00:00.000Z');
  });

  it('breaks a created_at tie with the highest event id', async () => {
    const [row] = await enrich([legacy]);
    expect(row.mmFteId).toBe(assigned);
    expect(row.mmFteName).toBe('MM Assigner');
  });

  it('leaves a milestone null when the event is missing', async () => {
    const [row] = await enrich([bare]);
    expect(row.provideTimeEventAt).toBeNull();
    expect(row.dockedTimeEventAt).toBeNull();
  });

  it('takes each actor id from the latest event of the type', async () => {
    const [row] = await enrich([full]);
    expect(row.fteOpsId).toBe(gone);
    expect(row.fteOpsName).toBeNull();
    expect(row.mmFteId).toBe(assigned);
    expect(row.mmFteName).toBe('MM Assigner');
    expect(row.docOfficerId).toBe(driver);
    expect(row.docOfficerName).toBe('Doc Officer');
  });

  it('keeps both actor fields null when the event has no actor', async () => {
    const [row] = await enrich([legacy]);
    expect(row.fteOpsId).toBeNull();
    expect(row.fteOpsName).toBeNull();
  });

  it('ignores event types that are not an actor field', async () => {
    const [row] = await enrich([bare]);
    expect(row.fteOpsId).toBeNull();
    expect(row.mmFteId).toBeNull();
    expect(row.docOfficerId).toBe(gone);
  });

  it('enriches a whole page, and every row still gets values', async () => {
    const rows = await enrich([full, legacy, bare, blank]);
    expect(rows.map((row) => row.id)).toEqual([full, legacy, bare, blank]);
    expect(rows.map((row) => row.mmFteName)).toEqual(['MM Assigner', 'MM Assigner', null, null]);
  });

  it('uses one statement for the page', () => {
    const lookup = buildEnrichmentSql([full, legacy])!;
    expect(lookup.sql.match(/WHERE requests\.id IN/g)).toHaveLength(1);
    expect(lookup.sql).not.toContain(';');
    expect(lookup.params).toEqual([full, legacy]);
  });

  it('does not query an empty page', () => {
    expect(buildEnrichmentSql([])).toBeNull();
    expect(isProfileId('  ' + pic)).toBe(false);
  });

  it('gives nulls for a request that is no longer there', () => {
    const [row] = attachEnrichment([{ id: full }], []);
    expect(row.obFteName).toBeNull();
    expect(row.fteOpsId).toBeNull();
    expect(row.dockedTimeEventAt).toBeNull();
  });
});

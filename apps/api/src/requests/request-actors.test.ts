import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTOR_EVENTS, buildEnrichmentSql } from './request-enrichment';
import { serializeRequest } from './request-shape';

/**
 * Compares the rebuild with the contract that
 * `tools/laravel-actors-parity.mjs` reads from the Laravel repository.
 */

const contract = JSON.parse(
  readFileSync(
    resolve(
      process.cwd(),
      '../../packages/contracts/src/fixtures/laravel-request-actors.contract.json',
    ),
    'utf8',
  ),
);

const row = {
  id: '00000000-0000-0000-0000-000000000001',
  workflow: 'outbound',
  requestTimestamp: new Date('2026-06-10T01:00:00Z'),
  cluster: 'C1',
  region: 'R1',
  dockNo: 'D1',
  backlogs: 2,
  backlogsTimestamp: null,
  obFte: null,
  truckSize: 'W4',
  truckType: 'WETLEASE',
  plateNumber: 'ABC 123',
  provideTime: null,
  linehaulTripNo: null,
  linehaulTripAt: null,
  dockedTime: null,
  status: 'DOCKED',
  rejectionRemarks: null,
  driverId: '42',
  driverAssignedAt: null,
  createdBy: '00000000-0000-0000-0000-0000000000aa',
  createdAt: new Date('2026-06-10T01:00:00Z'),
  updatedAt: new Date('2026-06-10T01:30:00Z'),
  approvalStatus: 'APPROVED',
  approvedBy: null,
  approvedAt: null,
  approvalSource: null,
  rejectedBy: null,
  rejectedAt: null,
  approvalVersion: null,
  approvalCorrelationId: null,
  rejectionReturnRole: null,
  cancellationRemarks: null,
};

describe('workflow actor contract from the Laravel source', () => {
  it('reads the same event types for the same prefixes', () => {
    expect(ACTOR_EVENTS.map(({ prefix, eventType }) => ({ prefix, eventType }))).toEqual(
      contract.actors,
    );
  });

  it('writes the fields in the Laravel select order', () => {
    const body = serializeRequest(row, 'ops_pic', 'DOCKED', null);
    const keys = Object.keys(body);
    const start = keys.indexOf('created_by_name') + 1;
    expect(keys.slice(start, start + contract.fieldOrder.length)).toEqual(contract.fieldOrder);
    expect(keys.slice(start + contract.fieldOrder.length)).toEqual([
      'display_status',
      'next_action_role',
    ]);
  });

  it('takes the latest event by created_at, then by id, and only one', () => {
    expect(contract.orderBy).toEqual(['created_at DESC', 'id DESC']);
    expect(contract.limit).toBe(1);

    const lookup = buildEnrichmentSql([row.id])!;
    expect(
      lookup.sql.match(/ORDER BY e\.created_at DESC, e\.id DESC LIMIT 1/g),
    ).toHaveLength(5);
    expect(lookup.sql).toContain("e.event_type = 'REQUEST_APPROVED'");
  });

  it('takes the id from the event and the name from the actor profile', () => {
    expect(contract.joinsProfile).toBe(true);
    expect(contract.idSource).toBe(true);
    expect(contract.nameSource).toBe(true);
  });

  it('keeps the actor fields in the response', () => {
    expect(contract.removedByForActor).toEqual([]);
  });

  it('sends the six actor fields, and nulls when the event is missing', () => {
    const filled = serializeRequest(
      {
        ...row,
        fteOpsId: '00000000-0000-0000-0000-0000000000c1',
        fteOpsName: 'Ops Approver',
        mmFteId: '00000000-0000-0000-0000-0000000000c2',
        mmFteName: 'MM Assigner',
        docOfficerId: '00000000-0000-0000-0000-0000000000c3',
        docOfficerName: 'Doc Officer',
      },
      'ops_pic',
      'DOCKED',
      null,
    );
    expect(filled.fte_ops_id).toBe('00000000-0000-0000-0000-0000000000c1');
    expect(filled.fte_ops_name).toBe('Ops Approver');
    expect(filled.mm_fte_id).toBe('00000000-0000-0000-0000-0000000000c2');
    expect(filled.mm_fte_name).toBe('MM Assigner');
    expect(filled.doc_officer_id).toBe('00000000-0000-0000-0000-0000000000c3');
    expect(filled.doc_officer_name).toBe('Doc Officer');

    const empty = serializeRequest(row, 'ops_pic', 'DOCKED', null);
    for (const field of contract.fieldOrder) {
      expect(empty[field]).toBeNull();
    }
  });

  it('does not use the request creator as an actor name', () => {
    const body = serializeRequest(row, 'ops_pic', 'DOCKED', null);
    expect(body.created_by).toBe(row.createdBy);
    expect(body.fte_ops_name).toBeNull();
    expect(body.mm_fte_name).toBeNull();
    expect(body.doc_officer_name).toBeNull();
  });
});

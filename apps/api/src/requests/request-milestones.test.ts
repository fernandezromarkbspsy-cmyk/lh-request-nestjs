import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MILESTONE_EVENTS, buildEnrichmentSql } from './request-enrichment';
import { serializeRequest } from './request-shape';

/**
 * Compares the rebuild with the contract that
 * `tools/laravel-milestones-parity.mjs` reads from the Laravel repository.
 */

const contract = JSON.parse(
  readFileSync(
    resolve(
      process.cwd(),
      '../../packages/contracts/src/fixtures/laravel-request-milestones.contract.json',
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
  provideTime: new Date('2026-06-10T04:00:00Z'),
  linehaulTripNo: null,
  linehaulTripAt: null,
  dockedTime: new Date('2026-06-10T05:00:00Z'),
  status: 'DOCKED',
  rejectionRemarks: null,
  driverId: '42',
  driverAssignedAt: null,
  createdBy: '00000000-0000-0000-0000-0000000000aa',
  createdAt: new Date('2026-06-10T01:00:00Z'),
  updatedAt: new Date('2026-06-10T01:30:00Z'),
  approvalStatus: null,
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

describe('milestone contract from the Laravel source', () => {
  it('replaces the same two columns from the same two event types', () => {
    expect(MILESTONE_EVENTS.map(({ eventType, column }) => ({ eventType, column }))).toEqual(
      contract.events,
    );
  });

  it('takes the latest event by created_at, then by id, and only one', () => {
    expect(contract.orderBy).toEqual(['created_at DESC', 'id DESC']);
    expect(contract.limit).toBe(1);

    // One lateral subquery per event type: two milestones and three actors.
    const lookup = buildEnrichmentSql([row.id])!;
    expect(
      lookup.sql.match(/ORDER BY e\.created_at DESC, e\.id DESC LIMIT 1/g),
    ).toHaveLength(5);
    expect(lookup.sql).toContain("e.event_type = 'TRUCK_ASSIGNED'");
  });

  it('keeps the event time first and hides the alias keys', () => {
    expect(contract.precedence).toEqual([
      { column: 'provide_time', eventFirst: true },
      { column: 'docked_time', eventFirst: true },
    ]);
    expect(contract.hiddenKeys.sort()).toEqual(['docked_time_event_at', 'provide_time_event_at']);

    const body = serializeRequest(
      {
        ...row,
        provideTimeEventAt: new Date('2026-06-10T06:00:00Z'),
        dockedTimeEventAt: new Date('2026-06-10T07:00:00Z'),
      },
      'ops_pic',
      'DOCKED',
      null,
    );
    expect(body.provide_time).toBe('2026-06-10T06:00:00.000Z');
    expect(body.docked_time).toBe('2026-06-10T07:00:00.000Z');
    for (const key of contract.hiddenKeys) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it('keeps the stored column when the event does not exist', () => {
    const body = serializeRequest(row, 'ops_pic', 'DOCKED', null);
    expect(body.provide_time).toBe('2026-06-10T04:00:00.000Z');
    expect(body.docked_time).toBe('2026-06-10T05:00:00.000Z');
  });
});

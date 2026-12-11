import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializeRequest, serializeRequestEvent } from './request-shape';

const contract = JSON.parse(
  readFileSync(
    resolve(
      process.cwd(),
      '../../packages/contracts/src/fixtures/laravel-request-list.contract.json',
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
  status: 'DOCKING',
  rejectionRemarks: null,
  driverId: '42',
  driverAssignedAt: new Date('2026-06-10T02:00:00Z'),
  createdBy: '00000000-0000-0000-0000-0000000000aa',
  createdAt: new Date('2026-06-10T01:00:00Z'),
  updatedAt: new Date('2026-06-10T01:30:00Z'),
  approvalStatus: 'APPROVED',
  approvedBy: null,
  approvedAt: null,
  approvalSource: 'WEB',
  rejectedBy: null,
  rejectedAt: null,
  approvalVersion: 1,
  approvalCorrelationId: null,
  rejectionReturnRole: null,
  cancellationRemarks: null,
};

describe('request response shape', () => {
  it('uses the Laravel column names, in the Laravel select order', () => {
    const body = serializeRequest(row, 'doc_officer', 'DOCKING', 'doc_officer');
    expect(Object.keys(body)).toEqual([
      ...contract.searchColumns,
      'ob_fte_name',
      'created_by_name',
      'fte_ops_id',
      'fte_ops_name',
      'mm_fte_id',
      'mm_fte_name',
      'doc_officer_id',
      'doc_officer_name',
      'display_status',
      'next_action_role',
    ]);
  });

  it('has no camelCase key', () => {
    const body = serializeRequest(row, 'doc_officer', 'DOCKING', 'doc_officer');
    for (const key of Object.keys(body)) {
      expect(key).toBe(key.replace(/[A-Z]/g, () => ''));
    }
  });

  it('sends the truck size in the Laravel form', () => {
    const body = serializeRequest(row, 'doc_officer', 'DOCKING', 'doc_officer');
    expect(body.truck_size).toBe('4W');
    expect(body.truck_type).toBe('WETLEASE');
  });

  it('keeps timestamps and nulls readable', () => {
    const body = serializeRequest(row, 'doc_officer', 'DOCKING', null);
    expect(body.request_timestamp).toBe('2026-06-10T01:00:00.000Z');
    expect(body.created_at).toBe('2026-06-10T01:00:00.000Z');
    expect(body.backlogs_timestamp).toBeNull();
    expect(body.next_action_role).toBeNull();
    expect(body.display_status).toBe('DOCKING');
  });

  it('sends the profile names from the join', () => {
    const body = serializeRequest(
      { ...row, obFteName: 'Ops PIC One', createdByName: 'Request Creator' },
      'doc_officer',
      'DOCKING',
      'doc_officer',
    );
    expect(body.ob_fte_name).toBe('Ops PIC One');
    expect(body.created_by_name).toBe('Request Creator');
  });

  it('sends null names when the profiles are missing', () => {
    const body = serializeRequest(row, 'doc_officer', 'DOCKING', 'doc_officer');
    expect(body.ob_fte_name).toBeNull();
    expect(body.created_by_name).toBeNull();
  });

  it('uses snake_case for request events too', () => {
    const event = serializeRequestEvent({
      id: 7n,
      requestId: row.id,
      eventType: 'TRUCK_DOCKED',
      actorId: null,
      fromStatus: 'DOCKING',
      toStatus: 'DOCKED',
      metadata: { source: 'WEB' },
      correlationId: '00000000-0000-0000-0000-0000000000bb',
      createdAt: new Date('2026-06-10T03:00:00Z'),
    });
    expect(Object.keys(event)).toEqual([
      'id',
      'request_id',
      'event_type',
      'actor_id',
      'from_status',
      'to_status',
      'metadata',
      'correlation_id',
      'created_at',
    ]);
    expect(event.id).toBe('7');
    expect(event.created_at).toBe('2026-06-10T03:00:00.000Z');
  });
});

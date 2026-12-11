/**
 * Request responses use the Laravel column names.
 *
 * `RequestRepository::paginate()` selects `RequestRepository::COLUMNS` plus
 * `APPROVAL_COLUMNS`, then `forActor()` adds `display_status` and
 * `next_action_role`. The rows are returned as plain objects, so the JSON keys
 * are the SQL column names. Prisma uses camelCase field names; this module is
 * the one place that turns them back into the wire names.
 */

/** `requests.truck_size` is stored as the enum `W4`; Laravel sends `4W`. */
const TRUCK_SIZE_OUT: Record<string, string> = {
  W4: '4W',
  W6: '6W',
  W10: '10W',
  W6F: '6WF',
  W4AUV: '4WAUV',
  W4CV: '4WCV',
};

function iso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

export interface RequestRowShape {
  id: string;
  workflow: string | null;
  requestTimestamp: Date;
  cluster: string;
  region: string;
  dockNo: string;
  backlogs: number;
  backlogsTimestamp: Date | null;
  obFte: string | null;
  truckSize: string;
  truckType: string;
  plateNumber: string | null;
  provideTime: Date | null;
  linehaulTripNo: string | null;
  linehaulTripAt: Date | null;
  dockedTime: Date | null;
  status: string;
  rejectionRemarks: string | null;
  driverId: string | null;
  driverAssignedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  approvalStatus: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  approvalSource: string | null;
  rejectedBy: string | null;
  rejectedAt: Date | null;
  approvalVersion: number | null;
  approvalCorrelationId: string | null;
  rejectionReturnRole: string | null;
  cancellationRemarks: string | null;
  obFteName?: string | null;
  createdByName?: string | null;
  /** Latest `TRUCK_ASSIGNED` / `TRUCK_DOCKED` event time, from the event log. */
  provideTimeEventAt?: Date | null;
  dockedTimeEventAt?: Date | null;
  /** Workflow actors, from `withWorkflowActors()`: latest event of each type. */
  fteOpsId?: string | null;
  fteOpsName?: string | null;
  mmFteId?: string | null;
  mmFteName?: string | null;
  docOfficerId?: string | null;
  docOfficerName?: string | null;
}

export interface RequestEventRowShape {
  id: bigint;
  requestId: string;
  eventType: string;
  actorId: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  metadata: unknown;
  correlationId: string;
  createdAt: Date;
}

/** JSON keys of one request, in the Laravel select order. */
export function serializeRequest(
  row: RequestRowShape,
  actorRole: string,
  displayStatus: string,
  nextActionRole: string | null,
): Record<string, unknown> {
  return {
    id: row.id,
    workflow: row.workflow,
    request_timestamp: iso(row.requestTimestamp),
    cluster: row.cluster,
    region: row.region,
    dock_no: row.dockNo,
    backlogs: row.backlogs,
    backlogs_timestamp: iso(row.backlogsTimestamp),
    ob_fte: row.obFte,
    truck_size: TRUCK_SIZE_OUT[row.truckSize] ?? row.truckSize,
    truck_type: row.truckType,
    plate_number: row.plateNumber,
    // `forActor()` replaces the stored time with the milestone event time and
    // drops the `_event_at` keys, so the wire shape keeps the same keys.
    provide_time: iso(row.provideTimeEventAt ?? row.provideTime),
    linehaul_trip_no: row.linehaulTripNo,
    linehaul_trip_at: iso(row.linehaulTripAt),
    docked_time: iso(row.dockedTimeEventAt ?? row.dockedTime),
    status: row.status,
    rejection_remarks: row.rejectionRemarks,
    driver_id: row.driverId,
    driver_assigned_at: iso(row.driverAssignedAt),
    created_by: row.createdBy,
    created_at: iso(row.createdAt),
    updated_at: iso(row.updatedAt),
    approval_status: row.approvalStatus,
    approved_by: row.approvedBy,
    approved_at: iso(row.approvedAt),
    approval_source: row.approvalSource,
    rejected_by: row.rejectedBy,
    rejected_at: iso(row.rejectedAt),
    approval_version: row.approvalVersion,
    approval_correlation_id: row.approvalCorrelationId,
    rejection_return_role: row.rejectionReturnRole,
    cancellation_remarks: row.cancellationRemarks,
    ob_fte_name: row.obFteName ?? null,
    created_by_name: row.createdByName ?? null,
    // The actor subqueries are appended after the two names. The id comes from
    // the latest event of the type; the name comes from that actor's profile.
    fte_ops_id: row.fteOpsId ?? null,
    fte_ops_name: row.fteOpsName ?? null,
    mm_fte_id: row.mmFteId ?? null,
    mm_fte_name: row.mmFteName ?? null,
    doc_officer_id: row.docOfficerId ?? null,
    doc_officer_name: row.docOfficerName ?? null,
    display_status: displayStatus,
    next_action_role: nextActionRole,
  };
}

/** JSON keys of one request event. */
export function serializeRequestEvent(row: RequestEventRowShape): Record<string, unknown> {
  return {
    id: row.id.toString(),
    request_id: row.requestId,
    event_type: row.eventType,
    actor_id: row.actorId,
    from_status: row.fromStatus,
    to_status: row.toStatus,
    metadata: row.metadata,
    correlation_id: row.correlationId,
    created_at: iso(row.createdAt),
  };
}

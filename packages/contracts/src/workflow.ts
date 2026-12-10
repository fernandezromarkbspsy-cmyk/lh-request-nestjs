import type { ApprovalStatus, UserRole, WorkflowAction } from './domain.js';

/**
 * Inputs to a workflow decision.
 * Ported 1:1 from App\Features\Requests\WorkflowFacts.
 */
export interface WorkflowFacts {
  actorRole: UserRole | string;
  actorId: string | null;
  ownerId: string | null;
  status: string;
  driverId: string | null;
  approvalStatus: ApprovalStatus | string | null;
  rejectionReturnRole: UserRole | string | null;
  hasEditRemarks: boolean;
  hasRejectionRemarks: boolean;
  hasCancellationRemarks: boolean;
  hasPlateNumber: boolean;
  hasDriverId: boolean;
  hasTripNumber: boolean;
}

export type WorkflowDenialReason =
  | 'role_not_allowed'
  | 'status_not_allowed'
  | 'role_or_status_not_allowed'
  | 'approval_required'
  | 'edit_remarks_required'
  | 'rejection_remarks_required'
  | 'cancellation_remarks_required'
  | 'plate_number_required'
  | 'driver_id_required'
  | 'driver_already_assigned'
  | 'driver_not_assigned'
  | 'driver_required'
  | 'trip_number_required';

export interface WorkflowDecision {
  allowed: boolean;
  reason: WorkflowDenialReason | null;
}

const allow = (): WorkflowDecision => ({ allowed: true, reason: null });
const deny = (reason: WorkflowDenialReason): WorkflowDecision => ({
  allowed: false,
  reason,
});

const REQUEST_WRITERS = ['fte_ops', 'fte_mm'];
const TERMINAL = ['REJECTED', 'CANCELLED'];

/**
 * Ported 1:1 from App\Features\Requests\RequestWorkflowPolicy.
 * Do not change a rule here without changing the vectors and the PHP test.
 */
export function evaluateWorkflow(
  action: WorkflowAction,
  facts: WorkflowFacts,
): WorkflowDecision {
  switch (action) {
    case 'create':
      return facts.actorRole === 'ops_pic' || facts.actorRole === 'fte_ops'
        ? allow()
        : deny('role_not_allowed');

    case 'edit':
      if (!REQUEST_WRITERS.includes(facts.actorRole)) {
        return deny('role_or_status_not_allowed');
      }
      return facts.hasEditRemarks ? allow() : deny('edit_remarks_required');

    case 'approve':
      return approval(facts, 'fte_ops', ['PENDING', 'REROUTED']);

    case 'reject-ops':
    case 'reject-mm': {
      if (!REQUEST_WRITERS.includes(facts.actorRole)) {
        return deny('role_not_allowed');
      }
      if (TERMINAL.includes(facts.status)) return deny('status_not_allowed');
      return facts.hasRejectionRemarks
        ? allow()
        : deny('rejection_remarks_required');
    }

    case 'cancel': {
      const allowed =
        REQUEST_WRITERS.includes(facts.actorRole) &&
        !TERMINAL.includes(facts.status);
      if (!allowed) return deny('role_or_status_not_allowed');
      return facts.hasCancellationRemarks
        ? allow()
        : deny('cancellation_remarks_required');
    }

    case 'assign-truck':
      if (facts.status !== 'REQUESTED') return deny('status_not_allowed');
      if (facts.actorRole !== 'fte_mm') return deny('role_not_allowed');
      if (facts.approvalStatus !== 'APPROVED') return deny('approval_required');
      return facts.hasPlateNumber ? allow() : deny('plate_number_required');

    case 'mark-docked': {
      if (facts.status !== 'DOCKING') return deny('status_not_allowed');
      if (facts.actorRole === 'doc_officer') {
        if (facts.driverId !== null) return deny('driver_already_assigned');
        return facts.hasDriverId ? allow() : deny('driver_id_required');
      }
      if (
        facts.actorRole !== 'ops_pic' ||
        facts.ownerId === null ||
        facts.ownerId !== facts.actorId
      ) {
        return deny('role_not_allowed');
      }
      if (facts.driverId === null) return deny('driver_required');
      return facts.hasTripNumber ? allow() : deny('trip_number_required');
    }

    case 'reassign-driver':
      if (facts.actorRole !== 'doc_officer') return deny('role_not_allowed');
      if (facts.status !== 'DOCKING') return deny('status_not_allowed');
      if (facts.driverId === null) return deny('driver_not_assigned');
      return facts.hasDriverId ? allow() : deny('driver_id_required');

    case 'update-linehaul-trip':
      if (facts.actorRole !== 'ops_pic') return deny('role_not_allowed');
      if (['CANCELLED', 'REJECTED', 'DOCKED'].includes(facts.status)) {
        return deny('status_not_allowed');
      }
      return facts.hasTripNumber ? allow() : deny('trip_number_required');

    default:
      return deny('status_not_allowed');
  }
}

function approval(
  facts: WorkflowFacts,
  role: string,
  statuses: string[],
): WorkflowDecision {
  if (facts.actorRole !== role) return deny('role_not_allowed');
  return statuses.includes(facts.status) ? allow() : deny('status_not_allowed');
}

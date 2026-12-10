/**
 * Domain vocabulary shared by the API and the web app.
 * These values must stay byte-identical to the current Laravel/PostgreSQL values.
 */

export const USER_ROLES = ['ops_pic', 'fte_ops', 'fte_mm', 'doc_officer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const REQUEST_STATUSES = [
  'PENDING',
  'REQUESTED',
  'REJECTED',
  'REROUTED',
  'ASSIGNED',
  'DOCKING',
  'DOCKED',
  'CANCELLED',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const WORKFLOW_ACTIONS = [
  'create',
  'edit',
  'approve',
  'reject-ops',
  'reject-mm',
  'cancel',
  'assign-truck',
  'mark-docked',
  'reassign-driver',
  'update-linehaul-trip',
] as const;
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

export const TRUCK_SIZES = ['4W', '6W', '10W', '6WF', '4WAUV', '4WCV'] as const;
export type TruckSize = (typeof TRUCK_SIZES)[number];

export const TRUCK_TYPES = ['WETLEASE', 'DRYLEASE'] as const;
export type TruckType = (typeof TRUCK_TYPES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Next actor that must act on a request, from RequestStatus::nextActionRole(). */
export function nextActionRole(request: {
  status: string;
  driver_id?: string | null;
}): UserRole | null {
  switch (request.status) {
    case 'PENDING':
    case 'REROUTED':
      return 'fte_ops';
    case 'REQUESTED':
      return 'fte_mm';
    case 'ASSIGNED':
    case 'DOCKING':
      return request.driver_id ? 'ops_pic' : 'doc_officer';
    default:
      return null;
  }
}

/** Role-specific status label, from RequestStatus::displayFor(). */
export function displayStatusFor(role: UserRole | string, status: string): string {
  if (status === 'DOCKING' && role === 'fte_mm') return 'ASSIGNED';
  if (status === 'REROUTED' && (role === 'fte_mm' || role === 'doc_officer')) {
    return 'PENDING';
  }
  return status;
}

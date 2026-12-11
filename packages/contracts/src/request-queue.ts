/**
 * Contract of the action queue endpoint (`GET /requests/queue`), copied from
 * `backend/app/Features/Requests/RequestRepository.php::queue()`.
 *
 * The queue is not the list. It has:
 * - no 12 hour window and no status or search filter,
 * - a role scope that decides which rows are actionable,
 * - `created_at DESC, id DESC` order with an opaque `(created_at, id)` cursor.
 */

export const QUEUE_DEFAULT_LIMIT = 100;
export const QUEUE_MIN_LIMIT = 1;
export const QUEUE_MAX_LIMIT = 100;

export interface QueueRoleScope {
  /** Statuses the role acts on. */
  statuses: string[];
  /** Driver condition next to the status rule. */
  driver: 'any' | 'blank' | 'assigned';
  /** Extra statuses accepted as an alternative to the status rule. */
  orStatuses?: string[];
}

/** Role scopes from the `match` block in `applyQueueScope()`. */
export const QUEUE_ROLE_SCOPES: Record<string, QueueRoleScope> = {
  fte_ops: { statuses: ['PENDING', 'REROUTED'], driver: 'any' },
  fte_mm: { statuses: ['REQUESTED'], driver: 'any' },
  doc_officer: { statuses: ['DOCKING'], driver: 'blank' },
  ops_pic: { statuses: ['DOCKING'], driver: 'assigned', orStatuses: ['DOCKED'] },
};

/** Queue order: newest first, with `id` as the tie-breaker. */
export const QUEUE_ORDER_SQL = 'requests.created_at DESC, requests.id DESC';

/** Rows per page, clamped the way Laravel clamps `limit`. */
export function clampQueueLimit(limit?: number | null): number {
  const value = Math.trunc(Number(limit ?? QUEUE_DEFAULT_LIMIT));
  if (!Number.isFinite(value)) return QUEUE_DEFAULT_LIMIT;
  return Math.min(Math.max(value, QUEUE_MIN_LIMIT), QUEUE_MAX_LIMIT);
}

/** The SQL scope for one role. An unknown role sees nothing. */
export function buildQueueScopeSql(role: string): string {
  const scope = QUEUE_ROLE_SCOPES[role];
  if (!scope) return '1 = 0';

  const statusList = scope.statuses.map((status) => `'${status}'`).join(', ');
  const statusRule =
    scope.statuses.length === 1
      ? `requests.status::text = '${scope.statuses[0]}'`
      : `requests.status::text IN (${statusList})`;

  const driverRule =
    scope.driver === 'blank'
      ? ' AND (requests.driver_id IS NULL OR requests.driver_id = \'\')'
      : scope.driver === 'assigned'
        ? " AND requests.driver_id IS NOT NULL AND requests.driver_id <> ''"
        : '';

  const primary = `(${statusRule}${driverRule})`;
  if (!scope.orStatuses?.length) return primary;
  const alternatives = scope.orStatuses
    .map((status) => `requests.status::text = '${status}'`)
    .join(' OR ');
  return `${primary} OR ${alternatives}`;
}

export interface QueueCursor {
  createdAt: string;
  id: string;
}

export class QueueCursorError extends Error {
  constructor() {
    super('The queue cursor is invalid.');
  }
}

/** Cursor payload is base64url JSON: `{ created_at, id }`, as in Laravel. */
export function encodeQueueCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ created_at: createdAt, id })).toString('base64url');
}

/**
 * Reads a cursor. Both the rebuild format (ISO timestamp) and the Laravel
 * format (`YYYY-MM-DD HH:MM:SS`) are accepted, so a cursor from either app
 * works during the rollout.
 */
export function decodeQueueCursor(cursor: string): QueueCursor {
  let parsed: unknown;
  try {
    const json = Buffer.from(cursor.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'utf8',
    );
    parsed = JSON.parse(json);
  } catch {
    throw new QueueCursorError();
  }
  const payload = parsed as { created_at?: unknown; id?: unknown };
  if (typeof payload?.created_at !== 'string' || typeof payload?.id !== 'string') {
    throw new QueueCursorError();
  }
  const createdAt = new Date(payload.created_at.replace(' ', 'T'));
  if (Number.isNaN(createdAt.getTime())) throw new QueueCursorError();
  return { createdAt: createdAt.toISOString(), id: payload.id };
}

/** Keyset condition for the next page: older rows, then smaller ids on a tie. */
export function buildQueueCursorClause(): string {
  return '(requests.created_at < $CURSOR_AT OR (requests.created_at = $CURSOR_AT AND requests.id < $CURSOR_ID))';
}

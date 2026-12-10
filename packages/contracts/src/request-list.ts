/**
 * Contract of the request list endpoint (`GET /requests`), copied from the
 * Laravel app so both builds order and search the same rows:
 *
 * - ordering: `backend/app/Features/Requests/RequestRepository.php::paginate()`
 * - sort/direction rules: `backend/app/Features/Requests/RequestController.php`
 *
 * The list order is: a fixed status rank (CANCELLED first, DOCKED last), then
 * `created_at` DESC, then `id` DESC. Any other sort column orders by that column
 * and then `id` DESC only.
 *
 * Search is a case-insensitive substring match over every text column of the
 * row, including the approval columns. It is not limited to a few columns.
 */

import type { RequestStatus } from './domain.js';

export type SortDirection = 'asc' | 'desc';

/** Sort columns accepted by the Laravel list validation, in their order. */
export const REQUEST_LIST_SORT_COLUMNS = [
  'created_at',
  'request_timestamp',
  'cluster',
  'dock_no',
  'backlogs',
  'plate_number',
  'status',
] as const;
export type RequestListSortColumn = (typeof REQUEST_LIST_SORT_COLUMNS)[number];

/** Columns searched by `LOWER(CAST(requests.<column> AS TEXT)) LIKE '%term%'`. */
export const REQUEST_LIST_SEARCH_COLUMNS = [
  'id',
  'workflow',
  'request_timestamp',
  'cluster',
  'region',
  'dock_no',
  'backlogs',
  'backlogs_timestamp',
  'ob_fte',
  'truck_size',
  'truck_type',
  'plate_number',
  'provide_time',
  'linehaul_trip_no',
  'linehaul_trip_at',
  'docked_time',
  'status',
  'rejection_remarks',
  'driver_id',
  'driver_assigned_at',
  'created_by',
  'created_at',
  'updated_at',
  'approval_status',
  'approved_by',
  'approved_at',
  'approval_source',
  'rejected_by',
  'rejected_at',
  'approval_version',
  'approval_correlation_id',
  'rejection_return_role',
  'cancellation_remarks',
] as const;

/** Rank used when the list is sorted by status. Lower rank shows first. */
export const REQUEST_LIST_STATUS_WEIGHTS: Record<RequestStatus, number> = {
  CANCELLED: 0,
  REJECTED: 1,
  REROUTED: 2,
  ASSIGNED: 3,
  PENDING: 4,
  REQUESTED: 5,
  DOCKING: 6,
  DOCKED: 7,
};

/** Rank for a stored status that is not in the list (Laravel `ELSE 8`). */
export const REQUEST_LIST_STATUS_WEIGHT_FALLBACK = 8;

export const DEFAULT_REQUEST_LIST_SORT: RequestListSortColumn = 'status';
export const DEFAULT_REQUEST_LIST_PAGE_SIZE = 20;
export const MAX_REQUEST_LIST_PAGE_SIZE = 100;
export const MAX_REQUEST_LIST_SEARCH_LENGTH = 50;

export function isRequestListSortColumn(value: string): value is RequestListSortColumn {
  return (REQUEST_LIST_SORT_COLUMNS as readonly string[]).includes(value);
}

export interface ResolvedListOrder {
  sort: RequestListSortColumn;
  direction: SortDirection;
}

/**
 * Laravel defaults: sort is `status`, and direction is `asc` only for the
 * status sort. Every other sort defaults to `desc`.
 */
export function resolveListOrder(
  sort?: string | null,
  direction?: string | null,
): ResolvedListOrder {
  const resolvedSort =
    sort && isRequestListSortColumn(sort) ? sort : DEFAULT_REQUEST_LIST_SORT;
  const resolvedDirection: SortDirection =
    direction === 'asc' || direction === 'desc'
      ? direction
      : resolvedSort === 'status'
        ? 'asc'
        : 'desc';
  return { sort: resolvedSort, direction: resolvedDirection };
}

/** The exact ORDER BY clause the Laravel list sends to PostgreSQL. */
export function buildListOrderSql(sort?: string | null, direction?: string | null): string {
  const resolved = resolveListOrder(sort, direction);
  if (resolved.sort === 'status') {
    const cases = (Object.entries(REQUEST_LIST_STATUS_WEIGHTS) as Array<[RequestStatus, number]>)
      .sort((left, right) => left[1] - right[1])
      .map(([status, weight]) => `WHEN '${status}' THEN ${weight}`)
      .join(' ');
    return `CASE requests.status ${cases} ELSE ${REQUEST_LIST_STATUS_WEIGHT_FALLBACK} END ${resolved.direction.toUpperCase()}, requests.created_at DESC, requests.id DESC`;
  }
  return `requests.${resolved.sort} ${resolved.direction}, requests.id DESC`;
}

/**
 * The LIKE pattern for a search term, or null when the term is empty.
 * Laravel trims the term and lowercases it.
 */
export function buildListSearchPattern(search?: string | null): string | null {
  const term = (search ?? '').trim().slice(0, MAX_REQUEST_LIST_SEARCH_LENGTH);
  return term ? `%${term.toLowerCase()}%` : null;
}

/** The search predicate, one OR branch per searched column. */
export function buildListSearchSql(alias = 'requests'): string {
  return `(${REQUEST_LIST_SEARCH_COLUMNS.map(
    (column) => `LOWER(CAST(${alias}.${column} AS TEXT)) LIKE $SEARCH`,
  ).join(' OR ')})`;
}

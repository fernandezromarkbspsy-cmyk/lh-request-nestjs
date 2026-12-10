import {
  MAX_REQUEST_LIST_PAGE_SIZE,
  buildListSearchPattern,
  buildListSearchSql,
} from '@soc5/contracts';
import { defaultBusinessDates, manilaDayEnd, manilaDayStart } from '../common/manila';

export interface ListFilterInput {
  role: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Status-counts uses the same filters but without the selected status. */
  ignoreStatus?: boolean;
}

export interface ListFilterSql {
  sql: string;
  params: unknown[];
}

/**
 * WHERE clause of the request list, matching `RequestRepository::applyListFilters`:
 * the last 12 hours, the status filter, the search across every text column, and
 * the business-date window on `request_timestamp`.
 *
 * Laravel fills the default dates only when both `date_from` and `date_to` are
 * empty. If the caller sends one of them, the other side stays open.
 */
export function buildListFilterSql(input: ListFilterInput, now = new Date()): ListFilterSql {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const param = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  clauses.push(`requests.created_at >= ${param(new Date(now.getTime() - 12 * 3_600_000))}`);

  if (!input.ignoreStatus) {
    const statuses = statusesFor(input.role, input.status);
    if (statuses.length > 0) {
      clauses.push(`requests.status::text = ANY(${param(statuses)}::text[])`);
    }
  }

  const pattern = buildListSearchPattern(input.search);
  if (pattern) {
    clauses.push(buildListSearchSql('requests').replaceAll('$SEARCH', param(pattern)));
  }

  const hasExplicitDate = Boolean(input.dateFrom) || Boolean(input.dateTo);
  const defaults = defaultBusinessDates(now);
  const dateFrom = input.dateFrom ?? (hasExplicitDate ? undefined : defaults.dateFrom);
  const dateTo = input.dateTo ?? (hasExplicitDate ? undefined : defaults.dateTo);
  if (dateFrom) {
    clauses.push(`requests.request_timestamp >= ${param(manilaDayStart(dateFrom))}`);
  }
  if (dateTo) {
    clauses.push(`requests.request_timestamp <= ${param(manilaDayEnd(dateTo))}`);
  }

  return { sql: clauses.join(' AND '), params };
}

/** `fte_mm` and `doc_officer` see PENDING and REROUTED rows together. */
export function statusesFor(role: string, status?: string): string[] {
  if (!status) return [];
  if (status === 'PENDING' && (role === 'fte_mm' || role === 'doc_officer')) {
    return ['PENDING', 'REROUTED'];
  }
  return [status];
}

/** Page size is clamped to 100, as Laravel does. */
export function listPageSize(perPage: number): number {
  return Math.min(perPage, MAX_REQUEST_LIST_PAGE_SIZE);
}

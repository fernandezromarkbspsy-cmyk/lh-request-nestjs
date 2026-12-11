import {
  buildQueueCursorClause,
  buildQueueScopeSql,
  decodeQueueCursor,
} from '@soc5/contracts';
import { defaultBusinessDates, manilaDayEnd, manilaDayStart } from '../common/manila';

export interface QueueFilterInput {
  role: string;
  dateFrom?: string;
  dateTo?: string;
  cursor?: string;
}

export interface QueueFilterSql {
  sql: string;
  params: unknown[];
}

/**
 * WHERE clause of the action queue, matching `RequestRepository::queue()`:
 * the role scope, the optional business-date window and the cursor.
 *
 * It does not reuse the list filters: the queue has no 12 hour window, no
 * status filter and no search.
 */
export function buildQueueFilterSql(input: QueueFilterInput, now = new Date()): QueueFilterSql {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const param = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  const hasExplicitDate = Boolean(input.dateFrom) || Boolean(input.dateTo);
  const defaults = defaultBusinessDates(now);
  const dateFrom = input.dateFrom ?? (hasExplicitDate ? undefined : defaults.dateFrom);
  const dateTo = input.dateTo ?? (hasExplicitDate ? undefined : defaults.dateTo);
  if (dateFrom) clauses.push(`requests.request_timestamp >= ${param(manilaDayStart(dateFrom))}`);
  if (dateTo) clauses.push(`requests.request_timestamp <= ${param(manilaDayEnd(dateTo))}`);

  clauses.push(buildQueueScopeSql(input.role));

  if (input.cursor) {
    const cursor = decodeQueueCursor(input.cursor);
    clauses.push(
      buildQueueCursorClause()
        .replaceAll('$CURSOR_AT', param(cursor.createdAt))
        .replaceAll('$CURSOR_ID', param(cursor.id)),
    );
  }

  return { sql: clauses.join(' AND '), params };
}

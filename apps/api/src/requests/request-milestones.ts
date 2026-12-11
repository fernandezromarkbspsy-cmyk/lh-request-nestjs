/**
 * Milestone times that the Laravel reads take from the event log.
 *
 * `RequestRepository::withWorkflowActors()` adds two scalar subqueries:
 *
 *   SELECT created_at FROM request_events
 *   WHERE request_id = requests.id AND event_type = 'TRUCK_ASSIGNED'
 *   ORDER BY created_at DESC, id DESC LIMIT 1   AS provide_time_event_at
 *
 * `TRUCK_DOCKED` does the same for `docked_time_event_at`. Then `forActor()`
 * replaces `provide_time` and `docked_time` with those values, and removes the
 * `_event_at` keys, so the wire shape does not change. When a request has no
 * such event, the stored column stays.
 *
 * The rebuild loads the latest event per request and type in one query, for
 * the whole page.
 */

export interface MilestoneEvent {
  eventType: 'TRUCK_ASSIGNED' | 'TRUCK_DOCKED';
  /** Request column that the event time replaces. */
  column: 'provide_time' | 'docked_time';
  field: 'provideTimeEventAt' | 'dockedTimeEventAt';
}

export const MILESTONE_EVENTS: readonly MilestoneEvent[] = [
  { eventType: 'TRUCK_ASSIGNED', column: 'provide_time', field: 'provideTimeEventAt' },
  { eventType: 'TRUCK_DOCKED', column: 'docked_time', field: 'dockedTimeEventAt' },
];

export const MILESTONE_EVENT_TYPES = MILESTONE_EVENTS.map((event) => event.eventType);

/**
 * Latest event of each milestone type for a page of requests. The
 * `DISTINCT ON` keys repeat the leading `ORDER BY` keys, as PostgreSQL needs,
 * and the `id` tie-breaker matches Laravel's second `orderByDesc`.
 * Returns null for an empty page, so the caller never sends `IN ()`.
 */
export function buildMilestoneSql(
  requestIds: string[],
): { sql: string; params: string[] } | null {
  if (requestIds.length === 0) return null;
  const placeholders = requestIds.map((_, index) => `$${index + 1}::uuid`);
  const params = [...requestIds];
  const types = MILESTONE_EVENT_TYPES.map((type) => {
    params.push(type);
    return `$${params.length}`;
  });
  return {
    sql:
      `SELECT DISTINCT ON (request_id, event_type) ` +
      `request_id::text AS request_id, event_type, created_at ` +
      `FROM request_events ` +
      `WHERE request_id IN (${placeholders.join(', ')}) ` +
      `AND event_type IN (${types.join(', ')}) ` +
      `ORDER BY request_id, event_type, created_at DESC, id DESC`,
    params,
  };
}

export interface MilestoneTimes {
  provideTimeEventAt: Date | null;
  dockedTimeEventAt: Date | null;
}

export interface MilestoneRow {
  id: string;
}

/** Attach the milestone times; a request without such an event keeps null. */
export function attachMilestoneTimes<T extends MilestoneRow>(
  rows: T[],
  latest: Array<{ request_id: string; event_type: string; created_at: Date }>,
): Array<T & MilestoneTimes> {
  const byRequest = new Map<string, MilestoneTimes>();
  for (const row of latest) {
    const event = MILESTONE_EVENTS.find((item) => item.eventType === row.event_type);
    if (!event) continue;
    const times = byRequest.get(row.request_id) ?? {
      provideTimeEventAt: null,
      dockedTimeEventAt: null,
    };
    times[event.field] = new Date(row.created_at);
    byRequest.set(row.request_id, times);
  }
  return rows.map((row) => ({
    ...row,
    ...(byRequest.get(row.id) ?? { provideTimeEventAt: null, dockedTimeEventAt: null }),
  }));
}

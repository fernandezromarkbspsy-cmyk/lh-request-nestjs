/**
 * Workflow actor fields that the Laravel reads add to each request.
 *
 * `RequestRepository::withWorkflowActors()` adds one scalar subquery per actor
 * field, for the latest event of a given type:
 *
 *   'fte_ops'     => 'REQUEST_APPROVED'
 *   'mm_fte'      => 'TRUCK_ASSIGNED'
 *   'doc_officer' => 'DRIVER_ASSIGNED'
 *
 * Each pair takes `actor_id` from that event and `name` from the matching
 * profile (`leftJoin profiles as attribution_profile`). A missing event, a
 * null actor or a deleted profile all give null. The actor list is never
 * replaced with the request creator.
 *
 * The rebuild loads the latest event per request and type in one query for the
 * whole page, then takes the name from the same profiles table.
 */

export interface ActorEvent {
  /** Field prefix in the response, as in Laravel. */
  prefix: 'fte_ops' | 'mm_fte' | 'doc_officer';
  eventType: 'REQUEST_APPROVED' | 'TRUCK_ASSIGNED' | 'DRIVER_ASSIGNED';
  idField: 'fteOpsId' | 'mmFteId' | 'docOfficerId';
  nameField: 'fteOpsName' | 'mmFteName' | 'docOfficerName';
}

export const ACTOR_EVENTS: readonly ActorEvent[] = [
  { prefix: 'fte_ops', eventType: 'REQUEST_APPROVED', idField: 'fteOpsId', nameField: 'fteOpsName' },
  { prefix: 'mm_fte', eventType: 'TRUCK_ASSIGNED', idField: 'mmFteId', nameField: 'mmFteName' },
  {
    prefix: 'doc_officer',
    eventType: 'DRIVER_ASSIGNED',
    idField: 'docOfficerId',
    nameField: 'docOfficerName',
  },
];

export const ACTOR_EVENT_TYPES = ACTOR_EVENTS.map((event) => event.eventType);

/**
 * Latest event of each actor type for a page of requests, with the actor name.
 * `DISTINCT ON` keys repeat the leading `ORDER BY` keys, as PostgreSQL needs,
 * and the `id` tie-breaker matches Laravel's second `orderByDesc`.
 * Returns null for an empty page, so the caller never sends `IN ()`.
 */
export function buildActorSql(
  requestIds: string[],
): { sql: string; params: string[] } | null {
  if (requestIds.length === 0) return null;
  const placeholders = requestIds.map((_, index) => `$${index + 1}::uuid`);
  const params = [...requestIds];
  const types = ACTOR_EVENT_TYPES.map((type) => {
    params.push(type);
    return `$${params.length}`;
  });
  return {
    sql:
      `SELECT DISTINCT ON (e.request_id, e.event_type) ` +
      `e.request_id::text AS request_id, e.event_type, ` +
      `e.actor_id::text AS actor_id, p.name AS actor_name ` +
      `FROM request_events e ` +
      `LEFT JOIN profiles p ON p.id = e.actor_id ` +
      `WHERE e.request_id IN (${placeholders.join(', ')}) ` +
      `AND e.event_type IN (${types.join(', ')}) ` +
      `ORDER BY e.request_id, e.event_type, e.created_at DESC, e.id DESC`,
    params,
  };
}

export interface ActorFields {
  fteOpsId: string | null;
  fteOpsName: string | null;
  mmFteId: string | null;
  mmFteName: string | null;
  docOfficerId: string | null;
  docOfficerName: string | null;
}

export interface ActorRow {
  id: string;
}

export function emptyActorFields(): ActorFields {
  return {
    fteOpsId: null,
    fteOpsName: null,
    mmFteId: null,
    mmFteName: null,
    docOfficerId: null,
    docOfficerName: null,
  };
}

/** Attach the actor fields; a request without the event keeps nulls. */
export function attachActorFields<T extends ActorRow>(
  rows: T[],
  latest: Array<{
    request_id: string;
    event_type: string;
    actor_id: string | null;
    actor_name: string | null;
  }>,
): Array<T & ActorFields> {
  const byRequest = new Map<string, ActorFields>();
  for (const row of latest) {
    const event = ACTOR_EVENTS.find((item) => item.eventType === row.event_type);
    if (!event) continue;
    const fields = byRequest.get(row.request_id) ?? emptyActorFields();
    fields[event.idField] = row.actor_id;
    fields[event.nameField] = row.actor_name;
    byRequest.set(row.request_id, fields);
  }
  return rows.map((row) => ({ ...row, ...(byRequest.get(row.id) ?? emptyActorFields()) }));
}

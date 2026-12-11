/**
 * Everything that the Laravel reads add to a request row, in one query.
 *
 * `RequestRepository::paginate()`, `queue()` and `findVisible()` build one
 * query with two profile joins and a set of scalar subqueries. The rebuild
 * used to do that in three per-page loaders: profile names, milestone times
 * and workflow actors. Each new field meant a fourth loader and a fourth round
 * trip. This module keeps the same Laravel rules in a single statement:
 *
 *   leftJoin profiles as soc_pic  (id = guarded requests.ob_fte::uuid)
 *   leftJoin profiles as creator  (id = requests.created_by)
 *   latest TRUCK_ASSIGNED  -> provide_time_event_at
 *   latest TRUCK_DOCKED    -> docked_time_event_at
 *   latest REQUEST_APPROVED / TRUCK_ASSIGNED / DRIVER_ASSIGNED
 *                          -> fte_ops, mm_fte, doc_officer (id + profile name)
 *
 * To add a field, add it to `ENRICHMENT_COLUMNS` here. The read path does not
 * change.
 */

/** Same guard as Laravel `ownerIdJoinKey()`: only a UUID reaches profiles.id. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_PATTERN_SQL = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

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

export const MILESTONE_EVENT_TYPES = MILESTONE_EVENTS.map((event) => event.eventType);
export const ACTOR_EVENT_TYPES = ACTOR_EVENTS.map((event) => event.eventType);

export function isProfileId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export interface EnrichmentFields {
  obFteName: string | null;
  createdByName: string | null;
  provideTimeEventAt: Date | null;
  dockedTimeEventAt: Date | null;
  fteOpsId: string | null;
  fteOpsName: string | null;
  mmFteId: string | null;
  mmFteName: string | null;
  docOfficerId: string | null;
  docOfficerName: string | null;
}

/** One row of the enrichment query, as the SQL returns it. */
export interface EnrichmentRow {
  id: string;
  ob_fte_name: string | null;
  created_by_name: string | null;
  provide_time_event_at: Date | null;
  docked_time_event_at: Date | null;
  fte_ops_id: string | null;
  fte_ops_name: string | null;
  mm_fte_id: string | null;
  mm_fte_name: string | null;
  doc_officer_id: string | null;
  doc_officer_name: string | null;
}

/** SQL column aliases that the enrichment query selects, after `id`. */
export const ENRICHMENT_COLUMNS = [
  'ob_fte_name',
  'created_by_name',
  'provide_time_event_at',
  'docked_time_event_at',
  'fte_ops_id',
  'fte_ops_name',
  'mm_fte_id',
  'mm_fte_name',
  'doc_officer_id',
  'doc_officer_name',
] as const;

export function emptyEnrichment(): EnrichmentFields {
  return {
    obFteName: null,
    createdByName: null,
    provideTimeEventAt: null,
    dockedTimeEventAt: null,
    fteOpsId: null,
    fteOpsName: null,
    mmFteId: null,
    mmFteName: null,
    docOfficerId: null,
    docOfficerName: null,
  };
}

/**
 * The latest event of each type, as a lateral subquery. Laravel uses a scalar
 * subquery per field; the lateral join gives the same rows, once per type.
 */
function latestEventSql(eventType: string, columns: string, alias: string): string {
  return (
    `LEFT JOIN LATERAL (SELECT ${columns} FROM request_events e ` +
    `WHERE e.request_id = requests.id AND e.event_type = '${eventType}' ` +
    `ORDER BY e.created_at DESC, e.id DESC LIMIT 1) ${alias} ON true`
  );
}

/**
 * One statement that returns the enrichment fields for a page of requests.
 * Returns null for an empty page, so the caller never sends `IN ()`.
 */
export function buildEnrichmentSql(
  requestIds: string[],
): { sql: string; params: string[] } | null {
  if (requestIds.length === 0) return null;
  const placeholders = requestIds.map((_, index) => `$${index + 1}::uuid`);

  const select = [
    'requests.id::text AS id',
    'soc_pic.name AS ob_fte_name',
    'creator.name AS created_by_name',
    ...MILESTONE_EVENTS.map((event) => `${event.eventType.toLowerCase()}_event.created_at AS ${event.column}_event_at`),
    ...ACTOR_EVENTS.flatMap((event) => [
      `${event.prefix}_actor.actor_id::text AS ${event.prefix}_id`,
      `${event.prefix}_actor.actor_name AS ${event.prefix}_name`,
    ]),
  ];

  const joins = [
    `LEFT JOIN profiles soc_pic ON soc_pic.id = ` +
      `CASE WHEN requests.ob_fte ~* '${UUID_PATTERN_SQL}' THEN requests.ob_fte::uuid END`,
    'LEFT JOIN profiles creator ON creator.id = requests.created_by',
    ...MILESTONE_EVENTS.map((event) =>
      latestEventSql(event.eventType, 'e.created_at', `${event.eventType.toLowerCase()}_event`),
    ),
    ...ACTOR_EVENTS.map((event) =>
      latestEventSql(
        event.eventType,
        'e.actor_id, p.name AS actor_name',
        `${event.prefix}_actor`,
      ).replace(
        'FROM request_events e',
        'FROM request_events e LEFT JOIN profiles p ON p.id = e.actor_id',
      ),
    ),
  ];

  return {
    sql:
      `SELECT ${select.join(', ')} FROM requests ${joins.join(' ')} ` +
      `WHERE requests.id IN (${placeholders.join(', ')})`,
    params: [...requestIds],
  };
}

/** Attach the enrichment fields; a missing row or profile gives null. */
export function attachEnrichment<T extends { id: string }>(
  rows: T[],
  found: EnrichmentRow[],
): Array<T & EnrichmentFields> {
  const byId = new Map(found.map((row) => [row.id, row]));
  return rows.map((row) => {
    const values = byId.get(row.id);
    if (!values) return { ...row, ...emptyEnrichment() };
    return {
      ...row,
      obFteName: values.ob_fte_name,
      createdByName: values.created_by_name,
      provideTimeEventAt: values.provide_time_event_at
        ? new Date(values.provide_time_event_at)
        : null,
      dockedTimeEventAt: values.docked_time_event_at ? new Date(values.docked_time_event_at) : null,
      fteOpsId: values.fte_ops_id,
      fteOpsName: values.fte_ops_name,
      mmFteId: values.mm_fte_id,
      mmFteName: values.mm_fte_name,
      docOfficerId: values.doc_officer_id,
      docOfficerName: values.doc_officer_name,
    };
  });
}

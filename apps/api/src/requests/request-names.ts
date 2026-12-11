/**
 * The two profile names that the Laravel reads add to each request.
 *
 * `RequestRepository::paginate()`, `queue()` and `findVisible()` left join
 * `profiles` twice:
 *
 *   leftJoin profiles as soc_pic on soc_pic.id = <ownerIdJoinKey()>
 *   leftJoin profiles as creator on creator.id = requests.created_by
 *   select soc_pic.name as ob_fte_name, creator.name as created_by_name
 *
 * `requests.ob_fte` is text and may hold a legacy value that is not a UUID.
 * Laravel guards the cast and joins only well-formed UUIDs, so a malformed
 * value gives a NULL name instead of a SQL error. This module does the same:
 * it selects the names in one query and never casts a malformed value.
 */

/** Same pattern as Laravel's `~* '^[0-9a-f]{8}-...$'` guard. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NameableRow {
  /** `requests.ob_fte` holds the Ops PIC profile id. */
  obFte?: string | null;
  createdBy: string;
}

export interface ProfileNames {
  obFteName: string | null;
  createdByName: string | null;
}

export function isProfileId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Profile ids that a name lookup needs: both owners and creators. */
export function profileIdsFor(rows: NameableRow[]): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (isProfileId(row.createdBy)) ids.add(row.createdBy);
    if (isProfileId(row.obFte)) ids.add(row.obFte);
  }
  return [...ids];
}

/**
 * One `SELECT id, name` for a page of requests. Returns null for an empty page,
 * so the caller never sends `IN ()`.
 */
export function buildProfileNameSql(
  ids: string[],
): { sql: string; params: string[] } | null {
  if (ids.length === 0) return null;
  const placeholders = ids.map((_, index) => `$${index + 1}::uuid`);
  return {
    sql: `SELECT id::text AS id, name FROM profiles WHERE id IN (${placeholders.join(', ')})`,
    params: ids,
  };
}

/** Add the names to the rows; a missing profile or a malformed ob_fte gives null. */
export function attachProfileNames<T extends NameableRow>(
  rows: T[],
  names: Map<string, string>,
): Array<T & ProfileNames> {
  return rows.map((row) => ({
    ...row,
    obFteName: isProfileId(row.obFte) ? names.get(row.obFte) ?? null : null,
    createdByName: names.get(row.createdBy) ?? null,
  }));
}

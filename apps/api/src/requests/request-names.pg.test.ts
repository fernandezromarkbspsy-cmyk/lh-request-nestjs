import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  attachProfileNames,
  buildProfileNameSql,
  isProfileId,
  profileIdsFor,
} from './request-names';

/**
 * Checks the two profile names on PostgreSQL (PGlite), with the same left join
 * rule as `RequestRepository::ownerIdJoinKey()`: `requests.ob_fte` is text, and
 * only a well-formed UUID may reach `profiles.id`.
 */

const pic = '00000000-0000-0000-0000-0000000000a1';
const creator = '00000000-0000-0000-0000-0000000000a2';
const unknown = '00000000-0000-0000-0000-0000000000a3';

const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE profiles (id uuid PRIMARY KEY, name text NOT NULL);
  `);
  await db.query(`INSERT INTO profiles (id, name) VALUES ($1, $2)`, [pic, 'Ops PIC One']);
  await db.query(`INSERT INTO profiles (id, name) VALUES ($1, $2)`, [creator, 'Request Creator']);
});

async function namesFor(rows: Parameters<typeof profileIdsFor>[0]) {
  const lookup = buildProfileNameSql(profileIdsFor(rows));
  if (!lookup) return attachProfileNames(rows, new Map());
  const result = await db.query<{ id: string; name: string | null }>(lookup.sql, lookup.params);
  const names = new Map<string, string>();
  for (const row of result.rows) {
    if (row.name !== null) names.set(row.id, row.name);
  }
  return attachProfileNames(rows, names);
}

describe('request profile names on PostgreSQL', () => {
  it('fills the Ops PIC name and the creator name', async () => {
    const [row] = await namesFor([{ obFte: pic, createdBy: creator }]);
    expect(row.obFteName).toBe('Ops PIC One');
    expect(row.createdByName).toBe('Request Creator');
  });

  it('gives null names when the profiles are missing', async () => {
    const [row] = await namesFor([{ obFte: unknown, createdBy: unknown }]);
    expect(row.obFteName).toBeNull();
    expect(row.createdByName).toBeNull();
  });

  it('gives a null ob_fte_name for a legacy value that is not a UUID', async () => {
    const [row] = await namesFor([{ obFte: 'not-a-uuid', createdBy: creator }]);
    expect(row.obFteName).toBeNull();
    expect(row.createdByName).toBe('Request Creator');
  });

  it('keeps an empty ob_fte null, like a SQL left join', async () => {
    const [row] = await namesFor([{ obFte: '', createdBy: creator }]);
    expect(row.obFteName).toBeNull();
  });

  it('loads one page of rows with one query and no duplicate ids', async () => {
    const rows = [
      { obFte: pic, createdBy: creator },
      { obFte: pic, createdBy: pic },
      { obFte: 'bad', createdBy: creator },
    ];
    expect(profileIdsFor(rows).sort()).toEqual([pic, creator].sort());

    const named = await namesFor(rows);
    expect(named.map((row) => row.obFteName)).toEqual(['Ops PIC One', 'Ops PIC One', null]);
    expect(named.map((row) => row.createdByName)).toEqual([
      'Request Creator',
      'Ops PIC One',
      'Request Creator',
    ]);
  });

  it('does not query when a page has no profile ids', () => {
    expect(buildProfileNameSql(profileIdsFor([]))).toBeNull();
    expect(isProfileId('  ' + pic)).toBe(false);
  });
});

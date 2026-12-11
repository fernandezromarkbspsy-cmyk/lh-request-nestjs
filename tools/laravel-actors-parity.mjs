#!/usr/bin/env node
/**
 * Reads the Laravel workflow-actor contract from
 * `backend/app/Features/Requests/RequestRepository.php` and prints it as JSON.
 *
 * Usage:
 *   node tools/laravel-actors-parity.mjs [path-to-source-repo] > fixture.json
 *
 * The output is saved in
 * packages/contracts/src/fixtures/laravel-request-actors.contract.json.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const sourceRoot = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..'));
const repositoryPath = join(
  sourceRoot,
  'backend/app/Features/Requests/RequestRepository.php',
);

if (!existsSync(repositoryPath)) {
  process.stderr.write(`Laravel request repository not found under ${sourceRoot}\n`);
  process.exit(1);
}

const repository = readFileSync(repositoryPath, 'utf8');

function match(text, pattern, label) {
  const found = text.match(pattern);
  if (!found) throw new Error(`Cannot read ${label} from the Laravel request source.`);
  return found;
}

const mapBody = match(
  repository,
  /foreach \(\[([\s\S]*?)\] as \$prefix => \$eventType\)/,
  'actor event map',
)[1];

const actors = [...mapBody.matchAll(/'([a-z_]+)' => '([A-Z_]+)'/g)].map((item) => ({
  prefix: item[1],
  eventType: item[2],
}));

if (actors.length === 0) throw new Error('The actor event map is empty.');

const actorQuery = match(
  repository,
  /as attribution_event'[\s\S]*?->limit\(1\)/,
  'actor event subquery',
)[0];

const contract = {
  source: {
    repository: 'backend/app/Features/Requests/RequestRepository.php',
    readAt: new Date().toISOString().slice(0, 10),
  },
  actors,
  /** Each pair is appended to the select list, id first, then the name. */
  fieldOrder: actors.flatMap((actor) => [`${actor.prefix}_id`, `${actor.prefix}_name`]),
  orderBy: [
    /orderByDesc\('attribution_event\.created_at'\)/.test(actorQuery)
      ? 'created_at DESC'
      : null,
    /orderByDesc\('attribution_event\.id'\)/.test(actorQuery) ? 'id DESC' : null,
  ].filter(Boolean),
  limit: /->limit\(1\)/.test(actorQuery) ? 1 : null,
  joinsProfile:
    /leftJoin\('profiles as attribution_profile', 'attribution_profile\.id', '=', 'attribution_event\.actor_id'\)/.test(
      actorQuery,
    ),
  idSource: /select\('attribution_event\.actor_id'\)/.test(repository),
  nameSource: /select\('attribution_profile\.name'\)/.test(repository),
  /** Kept in the response; `forActor()` unsets only the milestone aliases. */
  removedByForActor: [
    ...match(repository, /public function forActor[\s\S]*?\n    \}/, 'forActor()')[0].matchAll(
      /unset\(((?:.|\n)*?)\);/g,
    ),
  ]
    .flatMap((item) => [...item[1].matchAll(/\$request->([a-z_]+)/g)].map((key) => key[1]))
    .filter((key) => key.includes('fte_ops') || key.includes('mm_fte') || key.includes('doc_officer')),
};

process.stdout.write(`${JSON.stringify(contract, null, 2)}\n`);

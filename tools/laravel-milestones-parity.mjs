#!/usr/bin/env node
/**
 * Reads the Laravel milestone-time contract from
 * `backend/app/Features/Requests/RequestRepository.php` and prints it as JSON.
 *
 * Usage:
 *   node tools/laravel-milestones-parity.mjs [path-to-source-repo] > fixture.json
 *
 * The output is saved in
 * packages/contracts/src/fixtures/laravel-request-milestones.contract.json.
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
  /private function withWorkflowActors[\s\S]*?foreach \(\[([\s\S]*?)\] as \$eventType => \$timestampColumn\)/,
  'milestone event map',
)[1];

const events = [...mapBody.matchAll(/'([A-Z_]+)' => '([a-z_]+)'/g)].map((item) => ({
  eventType: item[1],
  column: item[2],
}));

if (events.length === 0) throw new Error('The milestone event map is empty.');

const eventQuery = match(
  repository,
  /as milestone_event'[\s\S]*?->limit\(1\)/,
  'milestone event subquery',
)[0];

const forActor = match(
  repository,
  /public function forActor[\s\S]*?\n    \}/,
  'forActor()',
)[0];

const contract = {
  source: {
    repository: 'backend/app/Features/Requests/RequestRepository.php',
    readAt: new Date().toISOString().slice(0, 10),
  },
  events,
  aliasSuffix: 'event_at',
  orderBy: [
    /orderByDesc\('milestone_event\.created_at'\)/.test(eventQuery) ? 'created_at DESC' : null,
    /orderByDesc\('milestone_event\.id'\)/.test(eventQuery) ? 'id DESC' : null,
  ].filter(Boolean),
  limit: /->limit\(1\)/.test(eventQuery) ? 1 : null,
  /** `forActor()` keeps the event time when it exists, then drops the alias. */
  precedence: events.map((event) => {
    const line = match(
      forActor,
      new RegExp(`\\$request->${event.column} = \\$request->${event.column}_event_at \\?\\? \\$request->${event.column};`),
      `${event.column} precedence`,
    );
    return { column: event.column, eventFirst: line[0].includes('??') };
  }),
  hiddenKeys: [...forActor.matchAll(/unset\(([^)]*)\)/g)]
    .flatMap((item) => [...item[1].matchAll(/\$request->([a-z_]+)/g)].map((key) => key[1]))
    .sort(),
  appliedBy: /withWorkflowActors\(\$query\)/.test(repository) ? 'withWorkflowActors' : null,
};

process.stdout.write(`${JSON.stringify(contract, null, 2)}\n`);

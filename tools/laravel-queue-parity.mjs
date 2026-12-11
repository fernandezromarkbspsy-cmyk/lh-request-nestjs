#!/usr/bin/env node
/**
 * Reads the Laravel action queue contract from
 * `backend/app/Features/Requests/RequestRepository.php` and prints it as JSON.
 *
 * Usage:
 *   node tools/laravel-queue-parity.mjs [path-to-source-repo] > fixture.json
 *
 * The output is saved in
 * packages/contracts/src/fixtures/laravel-request-queue.contract.json.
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
  if (!found) throw new Error(`Cannot read ${label} from the Laravel queue source.`);
  return found;
}

const quoted = (list) => [...list.matchAll(/'([^']+)'/g)].map((item) => item[1]);

const queueBody = match(
  repository,
  /public function queue\([\s\S]*?\n    \}\n/,
  'queue()',
)[0];
const scopeBody = match(
  repository,
  /private function applyQueueScope[\s\S]*?\n    \}\n/,
  'applyQueueScope()',
)[0];

const limitDefaults = match(
  queueBody,
  /int \$limit = (\d+)/,
  'queue limit default',
);
const limitClamp = match(
  queueBody,
  /min\(max\(\$limit, (\d+)\), (\d+)\)/,
  'queue limit clamp',
);

function arm(role) {
  const start = scopeBody.indexOf(`'${role}' =>`);
  if (start < 0) return '';
  const rest = scopeBody.slice(start + role.length + 5);
  const end = rest.search(/'[a-z_]+' =>|default =>/);
  return end < 0 ? rest : rest.slice(0, end);
}

function roleScope(role) {
  const text = arm(role);
  if (!text) return null;
  const statuses = /whereIn\('requests\.status', \[/.test(text)
    ? quoted(match(text, /whereIn\('requests\.status', \[(.*?)\]\)/s, `${role} statuses`)[1])
    : [match(text, /where\('requests\.status', '([A-Z_]+)'\)/, `${role} status`)[1]];
  const driver = /whereNull\('requests\.driver_id'\)/.test(text)
    ? 'blank'
    : /whereNotNull\('requests\.driver_id'\)/.test(text)
      ? 'assigned'
      : 'any';
  const orStatuses = [...text.matchAll(/orWhere\('requests\.status', '([A-Z_]+)'\)/g)].map(
    (item) => item[1],
  );
  return orStatuses.length ? { statuses, driver, orStatuses } : { statuses, driver };
}

function scopeSql(scope) {
  const statusList = scope.statuses.map((status) => `'${status}'`).join(', ');
  const statusRule =
    scope.statuses.length === 1
      ? `requests.status::text = '${scope.statuses[0]}'`
      : `requests.status::text IN (${statusList})`;
  const driverRule =
    scope.driver === 'blank'
      ? ' AND (requests.driver_id IS NULL OR requests.driver_id = \'\')'
      : scope.driver === 'assigned'
        ? " AND requests.driver_id IS NOT NULL AND requests.driver_id <> ''"
        : '';
  const primary = `(${statusRule}${driverRule})`;
  if (!scope.orStatuses?.length) return primary;
  return `${primary} OR ${scope.orStatuses
    .map((status) => `requests.status::text = '${status}'`)
    .join(' OR ')}`;
}

const roles = ['fte_ops', 'fte_mm', 'doc_officer', 'ops_pic'];
const roleScopes = Object.fromEntries(roles.map((role) => [role, roleScope(role)]));

const contract = {
  source: {
    repository: 'backend/app/Features/Requests/RequestRepository.php',
    readAt: new Date().toISOString().slice(0, 10),
  },
  limit: {
    default: Number(limitDefaults[1]),
    min: Number(limitClamp[1]),
    max: Number(limitClamp[2]),
  },
  orderSql: /orderByDesc\('requests\.created_at'\)\s*->orderByDesc\('requests\.id'\)/.test(
    queueBody,
  )
    ? 'requests.created_at DESC, requests.id DESC'
    : null,
  filters: {
    // The queue must not reuse the list filters: no 12 hour window, no status,
    // no search.
    twelveHourWindow: /subHours\(12\)/.test(queueBody),
    listFilters: /applyListFilters/.test(queueBody),
    dateFrom: /whereBusinessDate\(\$query, '>=', \$dateFrom\)/.test(queueBody),
    dateTo: /whereBusinessDate\(\$query, '<=', \$dateTo\)/.test(queueBody),
    defaultDates: /withDefaultRequestDates/.test(queueBody),
  },
  cursor: {
    createdAtLt: /where\('requests\.created_at', '<', \$createdAt\)/.test(queueBody),
    idLtOnTie: /where\('requests\.id', '<', \$id\)/.test(queueBody),
    payloadKeys: quoted(
      match(repository, /json_encode\(\[(.*?)\]/s, 'queue cursor payload')[1],
    ),
    base64Url: /strtr\(base64_encode/.test(repository),
  },
  roleScopes,
  scopeSql: Object.fromEntries(
    roles.map((role) => [role, roleScopes[role] ? scopeSql(roleScopes[role]) : null]),
  ),
  unknownRoleSeesNothing: /default => \$queue->whereRaw\('1 = 0'\)/.test(scopeBody),
};

process.stdout.write(`${JSON.stringify(contract, null, 2)}\n`);

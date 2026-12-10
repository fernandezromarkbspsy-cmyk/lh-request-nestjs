#!/usr/bin/env node
/**
 * Reads the Laravel request list contract and prints it as JSON.
 *
 * Source files:
 *   backend/app/Features/Requests/RequestRepository.php   (columns, order, search)
 *   backend/app/Features/Requests/RequestController.php   (sort/direction rules)
 *
 * Usage:
 *   node tools/laravel-parity.mjs [path-to-source-repo]  > fixture.json
 *
 * The rebuild keeps a copy of this output in
 * packages/contracts/src/fixtures/laravel-request-list.contract.json.
 * The contracts test compares that copy with the TypeScript contract, and
 * re-runs this extractor when the source repo is present.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const sourceRoot = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..'));
const repositoryPath = join(
  sourceRoot,
  'backend/app/Features/Requests/RequestRepository.php',
);
const controllerPath = join(
  sourceRoot,
  'backend/app/Features/Requests/RequestController.php',
);

if (!existsSync(repositoryPath) || !existsSync(controllerPath)) {
  process.stderr.write(`Laravel request files not found under ${sourceRoot}\n`);
  process.exit(1);
}

const repository = readFileSync(repositoryPath, 'utf8');
const controller = readFileSync(controllerPath, 'utf8');

function match(text, pattern, label) {
  const found = text.match(pattern);
  if (!found) throw new Error(`Cannot read ${label} from the Laravel source.`);
  return found;
}

const quoted = (list) => [...list.matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);

const baseColumns = quoted(
  match(repository, /private const COLUMNS = \[(.*?)\];/s, 'COLUMNS')[1],
);
const approvalColumns = quoted(
  match(repository, /private const APPROVAL_COLUMNS = \[(.*?)\];/s, 'APPROVAL_COLUMNS')[1],
);
const sortColumns = quoted(
  match(controller, /'sort' => \['nullable', Rule::in\(\[(.*?)\]\)\]/s, 'sort rule')[1],
);

const statusWeights = Object.fromEntries(
  [...repository.matchAll(/WHEN '([A-Z_]+)' THEN (\d+)/g)].map((item) => [
    item[1],
    Number(item[2]),
  ]),
);
const statusWeightFallback = Number(
  match(repository, /ELSE (\d+)\s*\n\s*END \{\$statusDirection\}/, 'status fallback')[1],
);

const defaults = {
  sort: match(repository, /\$sort = \$filters\['sort'\] \?\? '([a-z_]+)'/, 'default sort')[1],
  direction: {
    status: match(
      repository,
      /\$direction = \$filters\['direction'\] \?\? \(\$sort === 'status' \? '([a-z]+)' : '[a-z]+'\)/,
      'status direction default',
    )[1],
    other: match(
      repository,
      /\$direction = \$filters\['direction'\] \?\? \(\$sort === 'status' \? '[a-z]+' : '([a-z]+)'\)/,
      'other direction default',
    )[1],
  },
  pageSize: Number(
    match(repository, /paginate\(min\(\(int\) \(\$filters\['per_page'\] \?\? (\d+)\)/, 'page size')[1],
  ),
  maxPageSize: Number(match(controller, /'per_page' => 'nullable\|integer\|min:1\|max:(\d+)'/, 'max page size')[1]),
  maxSearchLength: Number(match(controller, /'search' => 'nullable\|string\|max:(\d+)'/, 'max search length')[1]),
};

const tieBreakers = {
  status: /orderByRaw\([\s\S]*?\)->orderByDesc\('requests\.created_at'\)->orderByDesc\('requests\.id'\)/.test(
    repository,
  )
    ? ['requests.created_at DESC', 'requests.id DESC']
    : null,
  other: /orderBy\('requests\.'\.\$sort, \$direction\)->orderByDesc\('requests\.id'\)/.test(repository)
    ? ['requests.id DESC']
    : null,
};

function orderSql(sort, direction) {
  const resolvedDirection =
    direction ?? (sort === 'status' ? defaults.direction.status : defaults.direction.other);
  if (sort === 'status') {
    const cases = Object.entries(statusWeights)
      .sort((left, right) => left[1] - right[1])
      .map(([status, weight]) => `WHEN '${status}' THEN ${weight}`)
      .join(' ');
    return {
      sort,
      direction: resolvedDirection,
      sql: `CASE requests.status ${cases} ELSE ${statusWeightFallback} END ${resolvedDirection.toUpperCase()}, requests.created_at DESC, requests.id DESC`,
    };
  }
  return {
    sort,
    direction: resolvedDirection,
    sql: `requests.${sort} ${resolvedDirection}, requests.id DESC`,
  };
}

const searchColumns = [...baseColumns, ...approvalColumns];
const searchSql = `(${searchColumns
  .map((column) => `LOWER(CAST(requests.${column} AS TEXT)) LIKE $SEARCH`)
  .join(' OR ')})`;

const contract = {
  source: {
    repository: 'backend/app/Features/Requests/RequestRepository.php',
    controller: 'backend/app/Features/Requests/RequestController.php',
    readAt: new Date().toISOString().slice(0, 10),
  },
  sortColumns,
  searchColumns,
  statusWeights,
  statusWeightFallback,
  defaults,
  tieBreakers,
  orderSql: {
    statusAsc: orderSql('status', 'asc'),
    statusDesc: orderSql('status', 'desc'),
    statusDefault: orderSql('status', undefined),
    createdAt: orderSql('created_at', undefined),
    clusterAsc: orderSql('cluster', 'asc'),
  },
  searchSql,
};

process.stdout.write(`${JSON.stringify(contract, null, 2)}\n`);

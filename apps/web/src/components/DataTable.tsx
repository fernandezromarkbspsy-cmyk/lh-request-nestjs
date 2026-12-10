export function DataTable({
  title,
  rows,
  emptyText = 'No rows.',
}: {
  title?: string;
  rows: Array<Record<string, unknown>>;
  emptyText?: string;
}) {
  const columns = Array.from(
    new Set(rows.flatMap((row) => Object.keys(row))),
  ).slice(0, 7);

  return (
    <div className="surface overflow-hidden">
      {title ? (
        <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold">{title}</h2>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-ink-100/40 text-xs uppercase text-ink-600">
            <tr>
              {columns.map((column) => (
                <th key={column} className="px-3 py-2">
                  {column.replaceAll('_', ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className="border-t border-ink-100">
                {columns.map((column) => (
                  <td key={column} className="px-3 py-2">
                    {format(row[column])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? <p className="p-4 text-sm text-ink-600">{emptyText}</p> : null}
    </div>
  );
}

function format(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

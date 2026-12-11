import { serverApi } from '@/lib/server-api';

interface Summary {
  data: {
    metrics: Record<string, number>;
    truck_sizes: Record<string, number>;
    average_dwell_minutes: number | null;
    date_from: string;
    date_to: string;
  };
}

interface QueueRow {
  id: string;
  cluster: string;
  dock_no: string;
  status: string;
  display_status?: string;
  next_action_role?: string | null;
}

interface QueueResponse {
  data: QueueRow[];
  has_more: boolean;
}

export default async function DashboardPage() {
  const [summary, queue] = await Promise.all([
    serverApi<Summary>('/requests/summary').catch(() => null),
    serverApi<QueueResponse>('/requests/queue?limit=20').catch(() => null),
  ]);

  const metrics = summary?.data.metrics ?? {};
  const cards = [
    { label: 'Pending review', value: metrics.PENDING ?? 0 },
    { label: 'Waiting for truck', value: metrics.REQUESTED ?? 0 },
    { label: 'Docking', value: metrics.DOCKING ?? 0 },
    { label: 'Docked', value: metrics.DOCKED ?? 0 },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Overview</h1>
        <p className="text-sm text-ink-600">
          {summary ? `${summary.data.date_from} to ${summary.data.date_to}` : 'Today'}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="surface p-4">
            <p className="text-xs uppercase tracking-wide text-ink-600">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="surface p-4 lg:col-span-2">
          <h2 className="text-sm font-semibold">My action queue</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs uppercase text-ink-600">
              <tr>
                <th className="py-1">Cluster</th>
                <th className="py-1">Dock</th>
                <th className="py-1">Status</th>
                <th className="py-1">Next actor</th>
              </tr>
            </thead>
            <tbody>
              {(queue?.data ?? []).map((row) => (
                <tr key={row.id} className="border-t border-ink-100">
                  <td className="py-2">{row.cluster}</td>
                  <td className="py-2">{row.dock_no}</td>
                  <td className="py-2">{row.display_status ?? row.status}</td>
                  <td className="py-2">{row.next_action_role ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(queue?.data.length ?? 0) === 0 ? (
            <p className="mt-3 text-sm text-ink-600">Nothing needs your action right now.</p>
          ) : null}
        </div>

        <div className="surface p-4">
          <h2 className="text-sm font-semibold">Truck mix</h2>
          <ul className="mt-3 space-y-1 text-sm">
            {Object.entries(summary?.data.truck_sizes ?? {}).map(([size, count]) => (
              <li key={size} className="flex justify-between border-t border-ink-100 py-1">
                <span>{size}</span>
                <span className="font-medium">{count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-600">
            Average dwell:{' '}
            {summary?.data.average_dwell_minutes != null
              ? `${summary.data.average_dwell_minutes} min`
              : 'not enough data'}
          </p>
        </div>
      </div>
    </div>
  );
}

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

interface Intraday {
  data: { hourly: Array<{ hour: number; count: number }> };
}

export default async function KpiPage() {
  const [summary, intraday] = await Promise.all([
    serverApi<Summary>('/kpi/summary').catch(() => null),
    serverApi<Intraday>('/dispatch/intraday').catch(() => null),
  ]);

  const peak = Math.max(1, ...(intraday?.data.hourly ?? []).map((hour) => hour.count));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">KPI</h1>
        <p className="text-sm text-ink-600">
          {summary ? `${summary.data.date_from} to ${summary.data.date_to}` : 'Today'}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="surface p-4">
          <p className="text-xs uppercase text-ink-600">Average dwell</p>
          <p className="mt-1 text-2xl font-semibold">
            {summary?.data.average_dwell_minutes != null
              ? `${summary.data.average_dwell_minutes} min`
              : '-'}
          </p>
        </div>
        {Object.entries(summary?.data.metrics ?? {}).map(([status, count]) => (
          <div key={status} className="surface p-4">
            <p className="text-xs uppercase text-ink-600">{status}</p>
            <p className="mt-1 text-2xl font-semibold">{count}</p>
          </div>
        ))}
      </div>

      <div className="surface p-4">
        <h2 className="text-sm font-semibold">Requests by hour (Asia/Manila)</h2>
        <div className="mt-4 flex h-40 items-end gap-1">
          {(intraday?.data.hourly ?? []).map((hour) => (
            <div key={hour.hour} className="flex flex-1 flex-col items-center gap-1">
              <div
                className="w-full rounded-t bg-brand-500"
                style={{ height: `${Math.round((hour.count / peak) * 100)}%` }}
                title={`${hour.count} requests`}
              />
              <span className="text-[10px] text-ink-600">{hour.hour}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

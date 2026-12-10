import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

interface SeaTalkHealth {
  data: { outbox: Array<{ status: string; total: number }> };
}

export default async function SeaTalkHealthPage() {
  const health = await serverApi<SeaTalkHealth>('/admin/seatalk-health').catch(() => null);
  const rows = health?.data.outbox ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">SeaTalk health</h1>
        <p className="text-sm text-ink-600">
          Approval Center delivery state, grouped by outbox status.
        </p>
      </div>
      <DataTable rows={rows} emptyText="No SeaTalk outbox rows." />
    </div>
  );
}

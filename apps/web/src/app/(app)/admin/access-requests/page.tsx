import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

export default async function AccessRequestsPage() {
  const requests = await serverApi<{ data: Array<Record<string, unknown>> }>(
    '/admin/access-requests',
  ).catch(() => null);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Access requests</h1>
        <p className="text-sm text-ink-600">Requests from people who need portal access.</p>
      </div>
      <DataTable rows={requests?.data ?? []} emptyText="No access requests." />
    </div>
  );
}

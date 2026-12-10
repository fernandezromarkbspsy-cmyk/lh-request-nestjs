import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

interface EventRow {
  id: string;
  requestId: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorId: string | null;
  createdAt: string;
}

export default async function AuditLogPage() {
  const events = await serverApi<{ data: EventRow[] }>('/admin/audit-events?limit=100').catch(
    () => null,
  );
  const rows = (events?.data ?? []).map((event) => ({
    request: event.requestId,
    event: event.eventType,
    from: event.fromStatus,
    to: event.toStatus,
    actor: event.actorId,
    at: event.createdAt,
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="text-sm text-ink-600">Recent workflow events across all requests.</p>
      </div>
      <DataTable rows={rows} emptyText="No events loaded." />
    </div>
  );
}

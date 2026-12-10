import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

interface DirectoryHealth {
  data: { total: number; inactive: number; without_email: number };
}

export default async function DirectoryHealthPage() {
  const health = await serverApi<DirectoryHealth>('/admin/directory-health').catch(() => null);
  const rows = health
    ? [
        { metric: 'Profiles', value: health.data.total },
        { metric: 'Inactive', value: health.data.inactive },
        { metric: 'Missing email', value: health.data.without_email },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Directory health</h1>
        <p className="text-sm text-ink-600">Profile and identity checks for the portal.</p>
      </div>
      <DataTable rows={rows} emptyText="No directory data loaded." />
    </div>
  );
}

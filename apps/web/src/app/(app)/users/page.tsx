import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

interface UserRow {
  id: string;
  name: string;
  role: string;
  email: string | null;
  opsId: string | null;
  isActive: boolean;
}

export default async function UsersPage() {
  const users = await serverApi<{ data: UserRow[] }>('/users').catch(() => null);
  const rows = (users?.data ?? []).map((user) => ({
    name: user.name,
    role: user.role,
    email: user.email,
    ops_id: user.opsId,
    active: user.isActive,
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Users</h1>
        <p className="text-sm text-ink-600">Directory of portal accounts and their roles.</p>
      </div>
      <DataTable rows={rows} emptyText="No users loaded." />
    </div>
  );
}

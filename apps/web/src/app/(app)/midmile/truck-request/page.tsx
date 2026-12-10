import { RequestsPage } from '@/components/RequestsPage';
import { getMe } from '@/lib/me';

export default async function MidmileRequestsPage() {
  const me = await getMe();
  return (
    <RequestsPage
      title="Midmile requests"
      description="Truck requests handed from outbound to midmile operations."
      role={me.role}
      workflow="outbound"
      actions={['reject-mm', 'cancel', 'assign-truck']}
    />
  );
}

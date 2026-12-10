import { RequestsPage } from '@/components/RequestsPage';
import { getMe } from '@/lib/me';

export default async function OutboundRequestsPage() {
  const me = await getMe();
  return (
    <RequestsPage
      title="Outbound requests"
      description="Create and track linehaul truck requests for outbound clusters."
      role={me.role}
      workflow="outbound"
      actions={['approve', 'reject-ops', 'cancel', 'assign-truck', 'mark-docked']}
    />
  );
}

import { RequestsPage } from '@/components/RequestsPage';
import { getMe } from '@/lib/me';

export default async function DockingPage() {
  const me = await getMe();
  return (
    <RequestsPage
      title="Docking confirmation"
      description="Assign the driver, then confirm the arrival with the linehaul trip number."
      role={me.role}
      actions={['mark-docked', 'reassign-driver', 'cancel']}
    />
  );
}

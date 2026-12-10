import { DataTable } from '@/components/DataTable';
import { serverApi } from '@/lib/server-api';

interface ClusterRow {
  clusterName: string;
  hubName: string;
  region: string;
  dockNumber: string;
  backlogs: number;
  active: boolean;
}

export default async function ClusterMappingPage() {
  const clusters = await serverApi<{ data: ClusterRow[] }>('/config/cluster-mappings').catch(
    () => null,
  );
  const rows = (clusters?.data ?? []).map((cluster) => ({
    cluster: cluster.clusterName,
    hub: cluster.hubName,
    region: cluster.region,
    dock: cluster.dockNumber,
    backlogs: cluster.backlogs,
    active: cluster.active,
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Cluster mapping</h1>
        <p className="text-sm text-ink-600">Cluster, hub, region and dock reference data.</p>
      </div>
      <DataTable rows={rows} emptyText="No clusters loaded." />
    </div>
  );
}

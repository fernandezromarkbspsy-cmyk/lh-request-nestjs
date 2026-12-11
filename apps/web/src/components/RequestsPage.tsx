'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  evaluateWorkflow,
  REQUEST_STATUSES,
  type RequestStatus,
  type UserRole,
  type WorkflowAction,
} from '@soc5/contracts';
import { api, ApiError } from '@/lib/api';

interface RequestRow {
  id: string;
  cluster: string;
  region: string;
  dock_no: string;
  truck_size: string;
  truck_type: string;
  plate_number: string | null;
  linehaul_trip_no: string | null;
  driver_id: string | null;
  status: RequestStatus;
  approval_status: string | null;
  created_at: string;
  display_status?: string;
  next_action_role?: string | null;
}

interface ListResponse {
  data: RequestRow[];
  meta: { total: number; current_page: number; per_page: number; last_page: number };
}

interface CountsResponse {
  by_status: Record<string, number>;
  total: number;
}

const ACTION_LABELS: Record<string, string> = {
  approve: 'Approve',
  'reject-ops': 'Reject',
  'cancel': 'Cancel',
  'assign-truck': 'Assign truck',
  'mark-docked': 'Mark docked',
  'reassign-driver': 'Reassign driver',
};

export function RequestsPage({
  title,
  description,
  role,
  workflow,
  actions,
}: {
  title: string;
  description: string;
  role: UserRole;
  workflow?: 'outbound' | 'linehaul';
  actions: WorkflowAction[];
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RequestStatus | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<{ action: WorkflowAction; row: RequestRow } | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams({ per_page: '50' });
    if (status !== 'ALL') params.set('status', status);
    if (search.trim()) params.set('search', search.trim());
    if (workflow) params.set('workflow', workflow);
    return params.toString();
  }, [status, search, workflow]);

  const list = useQuery({
    queryKey: ['requests', query],
    queryFn: () => api<ListResponse>(`/requests?${query}`),
  });

  const counts = useQuery({
    queryKey: ['requests', 'status-counts', workflow, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      return api<CountsResponse>(`/requests/status-counts?${params.toString()}`);
    },
  });

  const mutation = useMutation({
    mutationFn: async (input: { action: WorkflowAction; id: string; body: Record<string, string> }) => {
      return api(`/requests/${input.id}/${input.action}`, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(input.body),
      });
    },
    onSuccess: async () => {
      setDialog(null);
      setForm({});
      setNotice('Saved.');
      await queryClient.invalidateQueries({ queryKey: ['requests'] });
      setTimeout(() => setNotice(null), 2500);
    },
    onError: (error) => {
      setNotice(error instanceof ApiError ? error.message : 'The action failed.');
    },
  });

  function can(action: WorkflowAction, row: RequestRow) {
    if (!actions.includes(action)) return false;
    return evaluateWorkflow(action, {
      actorRole: role,
      actorId: 'current',
      ownerId: row.id,
      status: row.status,
      driverId: row.driver_id,
      approvalStatus: row.approval_status,
      rejectionReturnRole: null,
      hasEditRemarks: true,
      hasRejectionRemarks: true,
      hasCancellationRemarks: true,
      hasPlateNumber: true,
      hasDriverId: true,
      hasTripNumber: true,
    }).allowed;
  }

  function fieldsFor(action: WorkflowAction): Array<{ name: string; label: string }> {
    switch (action) {
      case 'assign-truck':
        return [{ name: 'plate_number', label: 'Plate number' }];
      case 'mark-docked':
      case 'update-linehaul-trip':
        return [{ name: 'linehaul_trip_no', label: 'Linehaul trip number' }];
      case 'reject-ops':
      case 'reject-mm':
        return [{ name: 'rejection_remarks', label: 'Rejection remarks' }];
      case 'cancel':
        return [{ name: 'cancellation_remarks', label: 'Cancellation remarks' }];
      case 'reassign-driver':
        return [{ name: 'driver_id', label: 'Driver ID (digits)' }];
      default:
        return [];
    }
  }

  const tabs: Array<RequestStatus | 'ALL'> = ['ALL', ...REQUEST_STATUSES];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-ink-600">{description}</p>
      </div>

      <div className="surface overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search cluster, dock, plate, trip"
            className="rounded-lg border border-ink-100 px-3 py-1.5 text-sm"
          />
          <div className="flex flex-wrap gap-1">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatus(tab)}
                className={`rounded-full px-2.5 py-1 text-xs ${
                  status === tab ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'
                }`}
              >
                {tab === 'ALL' ? 'All' : tab}
                {tab !== 'ALL' && counts.data ? ` (${counts.data.by_status[tab] ?? 0})` : ''}
              </button>
            ))}
          </div>
        </div>

        {notice ? <p className="border-b border-ink-100 bg-brand-50 px-3 py-2 text-sm">{notice}</p> : null}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-ink-100/40 text-xs uppercase text-ink-600">
              <tr>
                <th className="px-3 py-2">Cluster</th>
                <th className="px-3 py-2">Dock</th>
                <th className="px-3 py-2">Truck</th>
                <th className="px-3 py-2">Plate / Trip</th>
                <th className="px-3 py-2">Driver</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((row) => (
                <tr key={row.id} className="border-t border-ink-100">
                  <td className="px-3 py-2">
                    <p className="font-medium">{row.cluster}</p>
                    <p className="text-xs text-ink-600">{row.region}</p>
                  </td>
                  <td className="px-3 py-2">{row.dock_no}</td>
                  <td className="px-3 py-2">
                    {row.truck_size} / {row.truck_type}
                  </td>
                  <td className="px-3 py-2">{row.plate_number ?? row.linehaul_trip_no ?? '-'}</td>
                  <td className="px-3 py-2">{row.driver_id ?? '-'}</td>
                  <td className="px-3 py-2">
                    <span className="rounded-full bg-ink-100 px-2 py-0.5 text-xs">
                      {row.display_status ?? row.status}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {actions
                        .filter((action) => can(action, row))
                        .map((action) => (
                          <button
                            key={action}
                            type="button"
                            onClick={() => {
                              setDialog({ action, row });
                              setForm({});
                            }}
                            className="rounded-md border border-ink-100 px-2 py-1 text-xs hover:bg-ink-100/60"
                          >
                            {ACTION_LABELS[action] ?? action}
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {list.isLoading ? <p className="p-4 text-sm text-ink-600">Loading requests...</p> : null}
        {list.isError ? (
          <p className="p-4 text-sm text-red-600">
            {list.error instanceof ApiError ? list.error.message : 'Could not load requests.'}
          </p>
        ) : null}
        {!list.isLoading && (list.data?.data.length ?? 0) === 0 ? (
          <p className="p-4 text-sm text-ink-600">No requests match these filters.</p>
        ) : null}
      </div>

      {dialog ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4">
          <form
            className="surface w-full max-w-sm p-5"
            onSubmit={(event) => {
              event.preventDefault();
              mutation.mutate({ action: dialog.action, id: dialog.row.id, body: form });
            }}
          >
            <h2 className="text-base font-semibold">
              {ACTION_LABELS[dialog.action] ?? dialog.action}
            </h2>
            <p className="mt-1 text-xs text-ink-600">
              {dialog.row.cluster} / dock {dialog.row.dock_no}
            </p>
            <div className="mt-4 space-y-3">
              {fieldsFor(dialog.action).map((field) => (
                <label key={field.name} className="block text-sm">
                  <span className="text-ink-600">{field.label}</span>
                  <input
                    required
                    value={form[field.name] ?? ''}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, [field.name]: event.target.value }))
                    }
                    className="mt-1 w-full rounded-lg border border-ink-100 px-3 py-2"
                  />
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                className="rounded-lg px-3 py-2 text-sm text-ink-600"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={mutation.isPending}
                className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {mutation.isPending ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

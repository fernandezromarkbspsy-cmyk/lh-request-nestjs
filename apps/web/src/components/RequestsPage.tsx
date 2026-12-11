'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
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
  'reject-mm': 'Reject',
  'cancel': 'Cancel',
  'assign-truck': 'Assign truck',
  'mark-docked': 'Mark docked',
  'reassign-driver': 'Reassign driver',
  'update-linehaul-trip': 'Update trip',
};

/** The one action a row offers in the table. The rest stay in the panel. */
const PRIMARY_ACTIONS: WorkflowAction[] = [
  'approve',
  'assign-truck',
  'mark-docked',
  'reassign-driver',
  'update-linehaul-trip',
];

const NEXT_ACTION_ORDER: WorkflowAction[] = [
  ...PRIMARY_ACTIONS,
  'reject-ops',
  'reject-mm',
  'cancel',
];

/** Fixed status order and one colour per status, on every screen. */
const STATUS_STYLES: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-700 ring-amber-200',
  REQUESTED: 'bg-brand-50 text-brand-700 ring-brand-100',
  ASSIGNED: 'bg-brand-50 text-brand-700 ring-brand-100',
  DOCKING: 'bg-violet-50 text-violet-700 ring-violet-200',
  DOCKED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  REROUTED: 'bg-amber-50 text-amber-700 ring-amber-200',
  REJECTED: 'bg-rose-50 text-rose-700 ring-rose-200',
  CANCELLED: 'bg-ink-100 text-ink-600 ring-ink-100',
};

const ORDERED_STATUSES: RequestStatus[] = [...REQUEST_STATUSES].sort(
  (left, right) => statusRank(left) - statusRank(right),
);

/** Display order of the stored statuses, so chips never move between rows. */
function statusRank(status: string): number {
  const order = ['PENDING', 'REQUESTED', 'ASSIGNED', 'DOCKING', 'DOCKED', 'REROUTED', 'REJECTED', 'CANCELLED'];
  const index = order.indexOf(status);
  return index === -1 ? order.length : index;
}

function chipClass(status: string): string {
  return STATUS_STYLES[status] ?? 'bg-ink-100 text-ink-600 ring-ink-100';
}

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
  const [selected, setSelected] = useState<RequestRow | null>(null);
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
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const counts = useQuery({
    queryKey: ['requests', 'status-counts', workflow, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      return api<CountsResponse>(`/requests/status-counts?${params.toString()}`);
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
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
      setSelected(null);
      setNotice('Saved.');
      await queryClient.invalidateQueries({ queryKey: ['requests'] });
      setTimeout(() => setNotice(null), 2500);
    },
    onError: (error) => {
      setNotice(error instanceof ApiError ? error.message : 'The action failed.');
    },
  });

  useEffect(() => {
    if (!selected) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [selected]);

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

  function allowedFor(row: RequestRow): WorkflowAction[] {
    return actions.filter((action) => can(action, row));
  }

  function nextActionFor(row: RequestRow): WorkflowAction | null {
    const allowed = allowedFor(row);
    return PRIMARY_ACTIONS.find((action) => allowed.includes(action)) ?? null;
  }

  function start(action: WorkflowAction, row: RequestRow) {
    setDialog({ action, row });
    setForm({});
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

  const rows = list.data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-600">Operations</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-900">{title}</h1>
          <p className="text-sm text-ink-600">{description}</p>
        </div>
        <div className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 ring-1 ring-brand-100">
          {list.data ? `${list.data.meta.total} requests` : 'Loading...'}
        </div>
      </div>

      <div className="surface overflow-hidden">
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-white/90 p-3 backdrop-blur">
          <label className="sr-only" htmlFor="request-search">
            Search requests
          </label>
          <input
            id="request-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search cluster, dock, plate, trip"
            className="w-64 rounded-lg border border-ink-100 px-3 py-1.5 text-sm outline-none focus:border-brand-500"
          />
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by status">
            {['ALL', ...ORDERED_STATUSES].map((tab) => {
              const active = status === tab;
              const count = tab === 'ALL' ? counts.data?.total : counts.data?.by_status[tab] ?? 0;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatus(tab as RequestStatus | 'ALL')}
                  aria-pressed={active}
                  className={`rounded-full px-2.5 py-1 text-xs ring-1 ${
                    active
                      ? 'bg-brand-600 text-white ring-brand-600'
                      : `${tab === 'ALL' ? 'bg-white text-ink-600 ring-ink-100' : chipClass(tab)} hover:bg-brand-50`
                  }`}
                >
                  {tab === 'ALL' ? 'All' : tab}
                  {counts.data ? ` ${count}` : ''}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              const header = [
                'Cluster',
                'Region',
                'Dock',
                'Truck size',
                'Truck type',
                'Plate / Trip',
                'Driver',
                'Status',
              ];
              const lines = [header.join(',')];
              for (const row of rows) {
                lines.push(
                  [
                    row.cluster,
                    row.region,
                    row.dock_no,
                    row.truck_size,
                    row.truck_type,
                    row.plate_number ?? row.linehaul_trip_no ?? '',
                    row.driver_id ?? '',
                    row.display_status ?? row.status,
                  ]
                    .map((value) => `"${String(value).replace(/"/g, '""')}"`)
                    .join(','),
                );
              }
              const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `requests-${new Date().toISOString().slice(0, 10)}.csv`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            }}
            className="ml-auto rounded-lg border border-ink-100 px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-50"
          >
            Export CSV
          </button>
        </div>

        {notice ? (
          <p role="status" className="border-b border-ink-100 bg-brand-50 px-3 py-2 text-sm">
            {notice}
          </p>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-wide text-ink-600">
              <tr className="border-b border-ink-100">
                <th className="px-3 py-1.5 font-medium">Cluster</th>
                <th className="px-3 py-1.5 font-medium">Dock</th>
                <th className="px-3 py-1.5 font-medium">Truck</th>
                <th className="px-3 py-1.5 font-medium">Plate / Trip</th>
                <th className="px-3 py-1.5 font-medium">Driver</th>
                <th className="px-3 py-1.5 font-medium">Status</th>
                <th className="px-3 py-1.5 text-right font-medium">Next action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isSelected = selected?.id === row.id;
                const next = nextActionFor(row);
                return (
                  <tr
                    key={row.id}
                    onClick={() => setSelected(row)}
                    className={`cursor-pointer border-b border-ink-100/60 transition-colors ${
                      isSelected ? 'bg-brand-50/80' : 'hover:bg-brand-50/50'
                    }`}
                  >
                    <td className="px-3 py-1.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelected(row);
                        }}
                        className="text-left font-medium hover:text-brand-700"
                      >
                        {row.cluster}
                      </button>
                      <p className="text-[11px] text-ink-600">{row.region}</p>
                    </td>
                    <td className="px-3 py-1.5">{row.dock_no}</td>
                    <td className="px-3 py-1.5">
                      {row.truck_size}
                      <span className="text-ink-600"> / {row.truck_type}</span>
                    </td>
                    <td className="px-3 py-1.5">{row.plate_number ?? row.linehaul_trip_no ?? '-'}</td>
                    <td className="px-3 py-1.5">{row.driver_id ?? '-'}</td>
                    <td className="px-3 py-1.5">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${chipClass(
                          row.display_status ?? row.status,
                        )}`}
                      >
                        {row.display_status ?? row.status}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {next ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            start(next, row);
                          }}
                          className="rounded-md border border-brand-500 px-2 py-1 text-[12px] font-medium text-brand-700 hover:bg-brand-50"
                        >
                          {ACTION_LABELS[next] ?? next}
                        </button>
                      ) : (
                        <span className="text-xs text-ink-600">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {list.isError ? (
          <p className="p-4 text-sm text-red-600">
            {list.error instanceof ApiError ? list.error.message : 'Could not load requests.'}
          </p>
        ) : null}
        {!list.isLoading && rows.length === 0 ? (
          <p className="p-4 text-sm text-ink-600">No requests match these filters.</p>
        ) : null}
      </div>

      {selected ? (
        <div className="fixed inset-0 z-40 flex justify-end">
          <button
            type="button"
            aria-label="Close details"
            onClick={() => setSelected(null)}
            className="absolute inset-0 bg-ink-900/30"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`Request ${selected.cluster}`}
            className="relative flex h-full w-full max-w-md flex-col border-l border-ink-100 bg-white shadow-2xl"
          >
            <header className="flex items-start justify-between gap-3 border-b border-ink-100 p-4">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-ink-600">Request</p>
                <h2 className="text-base font-semibold">{selected.cluster}</h2>
                <p className="text-xs text-ink-600">
                  {selected.region} / dock {selected.dock_no}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-md px-2 py-1 text-sm text-ink-600 hover:bg-ink-100"
                >
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-md px-2 py-1 text-sm text-ink-600 hover:bg-ink-100"
                >
                  Close
                </button>
              </div>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${chipClass(
                    selected.display_status ?? selected.status,
                  )}`}
                >
                  {selected.display_status ?? selected.status}
                </span>
                {selected.next_action_role ? (
                  <span className="text-[11px] text-ink-600">Needs {selected.next_action_role}</span>
                ) : null}
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {[
                  ['Truck', `${selected.truck_size} / ${selected.truck_type}`],
                  ['Plate', selected.plate_number ?? '-'],
                  ['Trip', selected.linehaul_trip_no ?? '-'],
                  ['Driver', selected.driver_id ?? '-'],
                  ['Approval', selected.approval_status ?? '-'],
                  ['Requested', new Date(selected.created_at).toLocaleString()],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-[11px] uppercase tracking-wide text-ink-600">{label}</dt>
                    <dd className="truncate">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="space-y-2 border-t border-ink-100 pt-4">
                <p className="text-[11px] uppercase tracking-wide text-ink-600">Actions</p>
                {allowedFor(selected).length === 0 ? (
                  <p className="text-sm text-ink-600">No action is available for your role.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {allowedFor(selected).map((action, index) => (
                      <button
                        key={action}
                        type="button"
                        onClick={() => start(action, selected)}
                        className={
                          index === 0
                            ? 'rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700'
                            : 'rounded-lg border border-ink-100 px-3 py-1.5 text-sm text-ink-600 hover:bg-ink-100/60'
                        }
                      >
                        {ACTION_LABELS[action] ?? action}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      ) : null}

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

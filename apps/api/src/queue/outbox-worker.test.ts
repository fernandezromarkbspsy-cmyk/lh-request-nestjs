import { describe, expect, it, vi } from 'vitest';
import { OutboxWorkerModule } from './outbox-worker.module';

interface OutboxRow {
  id: string;
  eventType: string;
  payload: unknown;
  aggregateId: string | null;
  status: string;
  attempts: number;
  availableAt: Date;
  processingStartedAt: Date | null;
  lastError: string | null;
  completedAt: Date | null;
  deadLetteredAt: Date | null;
}

function makePrisma() {
  const outbox = new Map<string, OutboxRow>();
  const notifications: any[] = [];

  const prisma: any = {
    workflowOutbox: {
      update: vi.fn(async ({ where, data }: any) => {
        const row = outbox.get(where.id);
        if (!row) throw new Error('not found');
        if (data.status) row.status = data.status;
        if (data.attempts?.increment) row.attempts += data.attempts.increment;
        if (data.processingStartedAt !== undefined) row.processingStartedAt = data.processingStartedAt;
        if (data.lastError !== undefined) row.lastError = data.lastError;
        if (data.availableAt) row.availableAt = data.availableAt;
        if (data.completedAt) row.completedAt = data.completedAt;
        if (data.deadLetteredAt) row.deadLetteredAt = data.deadLetteredAt;
        return row;
      }),
      findMany: vi.fn(async () => []),
    },
    notification: {
      create: vi.fn(async ({ data }: any) => {
        const n = { id: notifications.length + 1, ...data };
        notifications.push(n);
        return n;
      }),
      findFirst: vi.fn(async () => null),
    },
    _outbox: outbox,
    _notifications: notifications,
  };
  return prisma;
}

describe('OutboxWorkerModule.processRow', () => {
  it('success: writes a notification row and marks the outbox row completed', async () => {
    const prisma = makePrisma();
    const row: OutboxRow = {
      id: 'row-1',
      eventType: 'notification',
      payload: {
        requestId: 'req-1',
        eventType: 'REQUEST_CREATED',
        title: 'New request',
        body: 'A truck request needs review.',
        targetRole: 'fte_ops',
      },
      aggregateId: 'req-1',
      status: 'PENDING',
      attempts: 0,
      availableAt: new Date(),
      processingStartedAt: null,
      lastError: null,
      completedAt: null,
      deadLetteredAt: null,
    };
    prisma._outbox.set(row.id, row);

    const worker = new OutboxWorkerModule(prisma);
    const result = await worker.processRow(row);

    expect(result).toBe('completed');
    expect(prisma._notifications).toHaveLength(1);
    expect(prisma._notifications[0].title).toBe('New request');
    expect(prisma._notifications[0].targetRole).toBe('fte_ops');
    expect(row.status).toBe('COMPLETED');
    expect(row.completedAt).not.toBeNull();
  });

  it('retry: unknown error leaves the row pending with lastError and rethrows', async () => {
    const prisma = makePrisma();
    const row: OutboxRow = {
      id: 'row-2',
      eventType: 'notification',
      payload: null, // missing title etc. is fine; handler still runs
      aggregateId: null,
      status: 'PENDING',
      attempts: 0,
      availableAt: new Date(),
      processingStartedAt: null,
      lastError: null,
      completedAt: null,
      deadLetteredAt: null,
    };
    // Force the handler to throw an unknown error by using a bad event type.
    row.eventType = 'totally-unknown';
    prisma._outbox.set(row.id, row);

    const worker = new OutboxWorkerModule(prisma);
    await expect(worker.processRow(row)).rejects.toThrow(/Unknown event type/);

    expect(row.status).toBe('PENDING');
    expect(row.lastError).toContain('Unknown event type');
    expect(row.processingStartedAt).toBeNull();
    expect(prisma._notifications).toHaveLength(0);
  });

  it('dead-letter: classified error marks the row dead-lettered immediately', async () => {
    const prisma = makePrisma();
    const row: OutboxRow = {
      id: 'row-3',
      eventType: 'seatalk.sync',
      payload: { requestId: 'req-3' },
      aggregateId: 'req-3',
      status: 'PENDING',
      attempts: 0,
      availableAt: new Date(),
      processingStartedAt: null,
      lastError: null,
      completedAt: null,
      deadLetteredAt: null,
    };
    prisma._outbox.set(row.id, row);

    const worker = new OutboxWorkerModule(prisma);
    const result = await worker.processRow(row);

    expect(result).toBe('dead-lettered');
    expect(row.status).toBe('DEAD_LETTER');
    expect(row.deadLetteredAt).not.toBeNull();
    expect(row.lastError).toContain('SeaTalk is not configured');
  });
});

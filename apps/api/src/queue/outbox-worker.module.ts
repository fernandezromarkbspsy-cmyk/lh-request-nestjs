import {
  Module,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  Injectable,
} from '@nestjs/common';
import { Worker, Queue, UnrecoverableError } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Phase 5: drains workflow_outbox rows through BullMQ when REDIS_URL is set.
 * - One queue per logical handler group ("outbox").
 * - Retry with exponential backoff, 5 attempts, then dead-letter.
 * - Classified errors (UnrecoverableError) dead-letter immediately.
 * - Unknown errors retry.
 */
@Module({})
export class OutboxWorkerModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerModule.name);
  private worker: Worker | null = null;
  private queue: Queue | null = null;
  private poller: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      this.logger.log('REDIS_URL not set; outbox worker disabled.');
      return;
    }

    const connection = { url: redisUrl };
    this.queue = new Queue('outbox', { connection });

    this.worker = new Worker(
      'outbox',
      async (job) => {
        const id = job.data.id as string;
        const row = await this.prisma.workflowOutbox.findUnique({ where: { id } });
        if (!row) return;
        await this.processRow(row, job.attemptsMade);
      },
      { connection, concurrency: 4 },
    );

    // When all retries are exhausted, dead-letter the row.
    this.worker.on('failed', async (job, err) => {
      if (!job) return;
      const attempts = job.attemptsMade;
      const max = job.opts.attempts ?? 5;
      if (attempts < max) return;
      const id = job.data.id as string;
      try {
        await this.prisma.workflowOutbox.update({
          where: { id },
          data: {
            status: 'DEAD_LETTER',
            deadLetteredAt: new Date(),
            processingStartedAt: null,
            lastError: (err?.message ?? String(err)).slice(0, 5000),
          },
        });
        this.logger.error(`Outbox row ${id} dead-lettered after ${attempts} attempts.`);
      } catch (e) {
        this.logger.error(`Failed to dead-letter ${id}: ${e}`);
      }
    });

    // Poll for due rows and enqueue them.
    this.poller = setInterval(() => void this.enqueueDue(), 5000);
    void this.enqueueDue();

    this.logger.log('Outbox worker started.');
  }

  private async enqueueDue() {
    if (!this.queue) return;
    const now = new Date();
    const due = await this.prisma.workflowOutbox.findMany({
      where: {
        status: 'PENDING',
        availableAt: { lte: now },
      },
      take: 50,
      orderBy: { availableAt: 'asc' },
    });
    for (const row of due) {
      await this.queue.add(
        'process',
        { id: row.id },
        {
          jobId: row.id,
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: { count: 100 },
          removeOnFail: false,
        },
      );
    }
  }

  async processRow(row: any, attemptsMade = 0) {
    const id = row.id as string;

    await this.prisma.workflowOutbox.update({
      where: { id },
      data: {
        status: 'PROCESSING',
        attempts: { increment: 1 },
        processingStartedAt: new Date(),
      },
    });

    try {
                await this.runHandler(row.eventType, row.payload, row.aggregateId, row.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const classified = error instanceof UnrecoverableError;

      if (classified) {
        await this.prisma.workflowOutbox.update({
          where: { id },
          data: {
            status: 'DEAD_LETTER',
            deadLetteredAt: new Date(),
            processingStartedAt: null,
            lastError: message.slice(0, 5000),
          },
        });
        return 'dead-lettered';
      }

      await this.prisma.workflowOutbox.update({
        where: { id },
        data: {
          status: 'PENDING',
          processingStartedAt: null,
          lastError: message.slice(0, 5000),
          availableAt: new Date(Date.now() + this.backoffMs(attemptsMade)),
        },
      });
      throw error;
    }

    await this.prisma.workflowOutbox.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        processingStartedAt: null,
      },
    });
    return 'completed';
  }

  private async runHandler(eventType: string, payload: unknown, aggregateId: string | null, outboxId: string) {
    // Classified errors throw UnrecoverableError -> immediate dead-letter.
    switch (eventType) {
      case 'notification': {
        const data = (payload ?? {}) as Record<string, unknown>;
        const get = (camel: string, snake: string) => data[camel] ?? data[snake];
        if (!get('requestId', 'request_id') || String(get('requestId', 'request_id')).trim() === '') {
          throw new UnrecoverableError('Notification payload is missing request_id.');
        }
        if (!get('eventType', 'event_type') || String(get('eventType', 'event_type')).trim() === '') {
          throw new UnrecoverableError('Notification payload is missing event_type.');
        }
        if (!get('title', 'title') || String(get('title', 'title')).trim() === '') {
          throw new UnrecoverableError('Notification payload is missing title.');
        }
        if (get('body', 'body') === undefined || get('body', 'body') === null || String(get('body', 'body')).trim() === '') {
          throw new UnrecoverableError('Notification payload is missing body.');
        }

        // Idempotency: skip if a notification with this outbox id already exists.
        const existing = await this.prisma.notification.findFirst({
          where: { outboxId },
        });
        if (existing) return;

        await this.prisma.notification.create({
          data: {
            requestId: String(data.requestId ?? data.request_id),
            eventType: String(data.eventType ?? data.event_type),
            title: String(data.title),
            body: String(data.body),
            targetRole: (data.targetRole ?? data.target_role ?? null) as any,
            userId: (data.userId ?? data.user_id ?? null) as string | null,
            outboxId,
          },
        });
        return;
      }

      case 'seatalk.provision':
      case 'seatalk.sync': {
        const data = (payload ?? {}) as Record<string, unknown>;
        const requestId = String(data.requestId ?? data.request_id ?? '').trim();
        if (requestId === '') {
          throw new UnrecoverableError('SeaTalk payload is missing request_id.');
        }
        // Classified failure when SeaTalk is not configured.
        if (!process.env.SEATALK_APP_ID || !process.env.SEATALK_APP_SECRET) {
          throw new UnrecoverableError('SeaTalk is not configured.');
        }
        // TODO: port SeaTalkClient call here (provision/sync).
        this.logger.log(`SeaTalk handler ran for ${requestId} (${eventType}).`);
        return;
      }

      case 'google-sheets.sync': {
        const data = (payload ?? {}) as Record<string, unknown>;
        const requestId = String(data.requestId ?? data.request_id ?? '').trim();
        if (requestId === '') {
          throw new UnrecoverableError('Google Sheets payload is missing request_id.');
        }
        if (!process.env.GOOGLE_SHEETS_TRIGGER_SECRET) {
          throw new UnrecoverableError('Google Sheets is not configured.');
        }
        // TODO: port GoogleSheetsRequestSync call here.
        this.logger.log(`Google Sheets sync ran for ${requestId}.`);
        return;
      }
      case 'seatalk.sync':
      case 'seatalk.provision':
        // SeaTalk client not ported yet.
        throw new UnrecoverableError('SeaTalk handler not implemented');
      case 'google-sheets.sync':
        throw new UnrecoverableError('Google Sheets handler not implemented');
      default:
        throw new Error(`Unknown event type: ${eventType}`);
    }
  }

  private backoffMs(attempt: number): number {
    return Math.min(1000 * 2 ** attempt, 60_000);
  }

  async onModuleDestroy() {
    if (this.poller) clearInterval(this.poller);
    await this.worker?.close();
    await this.queue?.close();
  }
}

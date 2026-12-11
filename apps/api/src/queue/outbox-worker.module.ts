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
      await this.runHandler(row.eventType, row.payload, row.aggregateId);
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

  private async runHandler(eventType: string, payload: unknown, aggregateId: string | null) {
    // Classified errors throw UnrecoverableError -> immediate dead-letter.
    switch (eventType) {
      case 'notification': {
        const data = (payload ?? {}) as Record<string, unknown>;
        await this.prisma.notification.create({
          data: {
            requestId: (data.requestId as string) ?? aggregateId ?? undefined,
            eventType: String(data.eventType ?? 'NOTIFICATION'),
            title: String(data.title ?? 'Notification'),
            body: String(data.body ?? ''),
            targetRole: (data.targetRole as any) ?? null,
            userId: (data.userId as string) ?? null,
          },
        });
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

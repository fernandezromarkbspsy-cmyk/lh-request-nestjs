import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type OutboxEventType =
  | 'notification'
  | 'seatalk.sync'
  | 'seatalk.provision'
  | 'google-sheets.sync';

/**
 * Writes durable side-effect intents inside the caller's transaction.
 * A BullMQ worker (see REBUILD_PLAN Phase 5) drains the rows after commit.
 */
@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(
    tx: Prisma.TransactionClient,
    input: {
      eventType: OutboxEventType;
      idempotencyKey: string;
      aggregateType?: string;
      aggregateId?: string;
      payload: Prisma.InputJsonValue;
    },
  ): Promise<string> {
    const row = await tx.workflowOutbox.create({
      data: {
        id: randomUUID(),
        idempotencyKey: input.idempotencyKey,
        eventType: input.eventType,
        aggregateType: input.aggregateType ?? 'request',
        aggregateId: input.aggregateId,
        payload: input.payload,
        status: 'PENDING',
      },
      select: { id: true },
    });
    return row.id;
  }
}

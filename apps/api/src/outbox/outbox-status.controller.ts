import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('outbox')
@Controller()
export class OutboxStatusController {
  constructor(private readonly prisma: PrismaService) {}

  @Roles('ops_pic')
  @Get('operations/outbox/status')
  async show() {
    const now = new Date();
    const stale = new Date(now.getTime() - 300_000);
    const row = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT
        SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END)::int AS pending,
        SUM(CASE WHEN status = 'PROCESSING' THEN 1 ELSE 0 END)::int AS processing,
        SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END)::int AS completed,
        SUM(CASE WHEN status = 'DEAD_LETTER' THEN 1 ELSE 0 END)::int AS dead_letter,
        MIN(CASE WHEN status = 'PENDING' THEN created_at END) AS oldest_pending,
        MIN(CASE WHEN status = 'DEAD_LETTER' THEN created_at END) AS oldest_dead_letter,
        SUM(CASE WHEN status = 'PENDING' AND available_at <= ${now} THEN 1 ELSE 0 END)::int AS due_pending,
        SUM(CASE WHEN status = 'PENDING' AND available_at > ${now} THEN 1 ELSE 0 END)::int AS delayed_pending,
        SUM(CASE WHEN status = 'PROCESSING' AND processing_started_at <= ${stale} THEN 1 ELSE 0 END)::int AS stale_processing,
        MIN(CASE WHEN status = 'PENDING' AND available_at <= ${now} THEN available_at END) AS oldest_due_available_at,
        MIN(CASE WHEN status = 'PROCESSING' THEN processing_started_at END) AS oldest_processing_started_at
      FROM workflow_outbox
    `;
    const r = row[0] ?? {};
    return {
      counts: {
        PENDING: r.pending ?? 0,
        PROCESSING: r.processing ?? 0,
        COMPLETED: r.completed ?? 0,
        DEAD_LETTER: r.dead_letter ?? 0,
      },
      oldest_pending: r.oldest_pending ?? null,
      oldest_dead_letter: r.oldest_dead_letter ?? null,
      due_pending: r.due_pending ?? 0,
      delayed_pending: r.delayed_pending ?? 0,
      stale_processing: r.stale_processing ?? 0,
      oldest_due_available_at: r.oldest_due_available_at ?? null,
      oldest_processing_started_at: r.oldest_processing_started_at ?? null,
    };
  }
}

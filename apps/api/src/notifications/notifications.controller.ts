import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Actor } from '../common/actor';
import { CurrentActor } from '../common/decorators';
import { ZodBody } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const readRequestSchema = z.object({
  request_id: z.string().uuid(),
});

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentActor() actor: Actor, @Query('limit') limit?: string) {
    const take = Math.min(Number(limit ?? 30) || 30, 100);
    const [rows, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where: {
          OR: [{ userId: actor.id }, { targetRole: actor.effectiveRole }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
      }),
      this.prisma.notification.count({
        where: {
          readAt: null,
          OR: [{ userId: actor.id }, { targetRole: actor.effectiveRole }],
        },
      }),
    ]);
    return {
      data: rows.map((row) => ({ ...row, id: row.id.toString() })),
      meta: { unread, limit: take },
    };
  }

  @Patch('read-all')
  async readAll(@CurrentActor() actor: Actor) {
    const result = await this.prisma.notification.updateMany({
      where: {
        readAt: null,
        OR: [{ userId: actor.id }, { targetRole: actor.effectiveRole }],
      },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  @Patch(':id/read')
  async read(@CurrentActor() actor: Actor, @Param('id') id: string) {
    const result = await this.prisma.notification.updateMany({
      where: {
        id: BigInt(id),
        OR: [{ userId: actor.id }, { targetRole: actor.effectiveRole }],
      },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  @Patch('read-request')
  async readRequest(
    @CurrentActor() actor: Actor,
    @Body(new ZodBody(readRequestSchema)) body: z.infer<typeof readRequestSchema>,
  ) {
    const now = new Date();
    await this.prisma.notification.updateMany({
      where: {
        requestId: body.request_id,
        userId: actor.id,
        readAt: null,
      },
      data: { readAt: now },
    });

    // Role-targeted notifications use the notification_reads table so one user
    // reading does not mark them read for everyone else.
    const roleRows = await this.prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM notifications
      WHERE request_id = ${body.request_id}::uuid
        AND target_role::text = ${actor.effectiveRole}
        AND (user_id IS NULL OR user_id <> ${actor.id}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM notification_reads nr
          WHERE nr.notification_id = notifications.id AND nr.user_id = ${actor.id}::uuid
        )
    `;
    if (roleRows.length > 0) {
      await this.prisma.$executeRaw`
        INSERT INTO notification_reads (notification_id, user_id, read_at)
        SELECT id, ${actor.id}::uuid, ${now}
        FROM notifications
        WHERE request_id = ${body.request_id}::uuid
          AND target_role::text = ${actor.effectiveRole}
          AND (user_id IS NULL OR user_id <> ${actor.id}::uuid)
        ON CONFLICT DO NOTHING
      `;
    }

    return { ok: true };
  }
}

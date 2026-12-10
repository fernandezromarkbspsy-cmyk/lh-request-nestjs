import { Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Actor } from '../common/actor';
import { CurrentActor } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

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
}

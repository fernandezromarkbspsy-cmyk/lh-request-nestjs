import { Body, ConflictException, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodBody } from '../common/zod.pipe';
import { ApiTags } from '@nestjs/swagger';
import { CurrentActor, Roles } from '../common/decorators';
import type { Actor } from '../common/actor';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('admin')
@Roles('ops_pic')
@Controller('admin')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('audit-events')
  async auditEvents(@Query('limit') limit?: string) {
    const rows = await this.prisma.requestEvent.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Number(limit ?? 100) || 100, 200),
    });
    return { data: rows.map((row) => ({ ...row, id: row.id.toString() })) };
  }

  @Get('access-requests')
  async accessRequests() {
    // Backed by public.access_requests in the current schema.
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM access_requests ORDER BY created_at DESC LIMIT 200
    `.catch(() => []);
    return { data: rows };
  }

  @Patch('access-requests/:id')
  @Roles('ops_pic')
  async decideAccessRequest(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(new ZodBody(z.object({ decision: z.enum(['approve', 'reject']), note: z.string().max(500).optional().nullable() }))) body: { decision: 'approve' | 'reject'; note?: string | null },
  ) {
    const status = body.decision === 'approve' ? 'approved' : 'rejected';
    const result = await this.prisma.$executeRaw`
      UPDATE access_requests
      SET status = ${status},
          decided_by = ${actor.id}::uuid,
          decided_at = now(),
          decision_note = ${body.note ?? null}
      WHERE id = ${id}::uuid AND status = 'pending'
    `;
    if (result !== 1) {
      throw new ConflictException('This access request is no longer pending.');
    }
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM access_requests WHERE id = ${id}::uuid
    `;
    return rows[0] ?? { ok: true };
  }

  @Get('directory-health')
  async directoryHealth() {
    const [inactive, withoutEmail, total] = await this.prisma.$transaction([
      this.prisma.profile.count({ where: { isActive: false } }),
      this.prisma.profile.count({ where: { email: null } }),
      this.prisma.profile.count(),
    ]);
    return { data: { total, inactive, without_email: withoutEmail } };
  }

  @Get('seatalk-health')
  async seatalkHealth() {
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT status, count(*)::int AS total
      FROM workflow_outbox
      WHERE event_type LIKE 'seatalk%'
      GROUP BY status
    `.catch(() => []);
    return { data: { outbox: rows } };
  }
}

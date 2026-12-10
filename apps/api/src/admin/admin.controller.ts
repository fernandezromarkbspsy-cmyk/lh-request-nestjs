import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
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

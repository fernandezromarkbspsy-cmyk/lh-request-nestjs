import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../common/decorators';
import { ZodBody } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const accessRequestSchema = z.object({
  name: z.string().min(2).max(120),
  ops_id: z.string().regex(/^ops[0-9]+$/i, 'Ops ID must look like ops123'),
});

@ApiTags('access-requests')
@Controller('access-requests')
export class AccessRequestsController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Throttle({ default: { ttl: 600_000, limit: 3 } })
  @Post()
  async store(@Body(new ZodBody(accessRequestSchema)) body: z.infer<typeof accessRequestSchema>) {
    const name = body.name.trim();
    const opsId = body.ops_id.trim().toLowerCase();
    const notificationBody = `${name} requested Backroom access with Ops ID ${opsId}. Create the account from User Management after verification.`;

    // One pending request per Ops ID, enforced by a partial unique index.
    // A repeat submission hits the index, inserts nothing, and is acknowledged silently.
    const created = await this.prisma.$executeRaw`
      INSERT INTO access_requests (id, name, ops_id, status, requested_at)
      VALUES (gen_random_uuid(), ${name}, ${opsId}, 'pending', now())
      ON CONFLICT DO NOTHING
    `;

    if (created === 1) {
      await this.prisma.$executeRaw`
        INSERT INTO notifications (target_role, event_type, title, body, created_at, updated_at)
        VALUES
          ('fte_ops'::"UserRole", 'BACKROOM_ACCESS_REQUESTED', 'Backroom access requested', ${notificationBody}, now(), now()),
          ('fte_mm'::"UserRole", 'BACKROOM_ACCESS_REQUESTED', 'Backroom access requested', ${notificationBody}, now(), now())
      `;
    }

    return { ok: true };
  }
}

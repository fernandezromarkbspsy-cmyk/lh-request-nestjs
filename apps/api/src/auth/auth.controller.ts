import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Actor } from '../common/actor';
import { CurrentActor, Public } from '../common/decorators';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  /** Mirrors GET /api/auth/status: the browser uses it to detect a bad deploy. */
  @Public()
  @Get('status')
  status() {
    const configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY);
    if (!configured) {
      return { statusCode: 503, configured: false };
    }
    return { configured: true };
  }

  @Get('me')
  me(@CurrentActor() actor: Actor) {
    return {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      viewRole: actor.viewRole,
      email: actor.email,
      opsId: actor.opsId,
      isActive: actor.isActive,
    };
  }
}

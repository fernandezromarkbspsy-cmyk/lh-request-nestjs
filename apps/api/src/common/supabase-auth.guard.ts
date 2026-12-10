import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { UserRole } from '@soc5/contracts';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from './actor';
import { PUBLIC_ROUTE } from './decorators';

const PROFILE_CACHE_TTL_MS = 30_000;
const VIEW_ROLES: UserRole[] = ['ops_pic', 'fte_ops', 'fte_mm', 'doc_officer'];

interface CachedProfile {
  actor: Actor;
  expiresAt: number;
}

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  private readonly logger = new Logger(SupabaseAuthGuard.name);
  private readonly jwks: JWTVerifyGetKey;
  private readonly issuer: string;
  private readonly cache = new Map<string, CachedProfile>();

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {
    const supabaseUrl = (process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
    if (!supabaseUrl) {
      throw new Error('SUPABASE_URL is required to verify access tokens');
    }
    this.issuer = `${supabaseUrl}/auth/v1`;
    this.jwks = createRemoteJWKSet(new URL(`${this.issuer}/.well-known/jwks.json`));
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const token = readToken(request);
    if (!token) throw new UnauthorizedException('Missing access token');

    const subject = await this.verify(token);
    const actor = await this.loadActor(subject);
    const viewRole = readViewRole(request.headers['x-view-role'], actor);

    request.actor = { ...actor, viewRole, effectiveRole: viewRole ?? actor.role } as Actor;
    return true;
  }

  private async verify(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        audience: 'authenticated',
      });
      if (typeof payload.sub !== 'string') throw new Error('token has no subject');
      return payload.sub;
    } catch (error) {
      if (error instanceof Error && /fetch|ECONN|timeout|JWKS/i.test(error.message)) {
        this.logger.error(`Supabase JWKS unavailable: ${error.message}`);
        throw new ServiceUnavailableException('Authentication service unavailable');
      }
      throw new UnauthorizedException('Invalid or expired session');
    }
  }

  private async loadActor(userId: string): Promise<Actor> {
    const cached = this.cache.get(userId);
    if (cached && cached.expiresAt > Date.now()) return cached.actor;

    const profile = await this.prisma.profile.findUnique({ where: { id: userId } });
    if (!profile) {
      throw new ForbiddenException('Your account is not provisioned for this application.');
    }
    if (!profile.isActive) {
      throw new ForbiddenException('This account is disabled.');
    }

    const actor: Actor = {
      id: profile.id,
      name: profile.name,
      role: profile.role as UserRole,
      email: profile.email,
      opsId: profile.opsId,
      isActive: profile.isActive,
      viewRole: null,
      effectiveRole: profile.role as UserRole,
    };
    this.cache.set(userId, { actor, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
    return actor;
  }
}

function readToken(request: any): string | null {
  const header = request.headers?.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const cookieHeader = request.headers?.cookie;
  if (typeof cookieHeader === 'string') {
    for (const part of cookieHeader.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === 'sb-access-token') return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

/**
 * Only an ops_pic (the admin role in this system) may preview another role.
 * Everyone else gets their own role, so a forged header cannot widen access.
 */
function readViewRole(header: unknown, actor: Actor): UserRole | null {
  if (actor.role !== 'ops_pic' || typeof header !== 'string') return null;
  return VIEW_ROLES.includes(header as UserRole) ? (header as UserRole) : null;
}

import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Observable, from, of, switchMap } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from './actor';

const RETENTION_HOURS = 24;

/**
 * Same contract as App\Http\Middleware\IdempotencyMiddleware:
 * - the header is `Idempotency-Key`
 * - a repeated key with the same body returns the stored response
 * - a repeated key with a different body is a 409
 * - failed responses are not stored
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    const key = request.headers['idempotency-key'];
    const method = (request.method ?? 'GET').toUpperCase();
    const actor = request.actor as Actor | undefined;

    if (!actor || !key || typeof key !== 'string' || method === 'GET' || method === 'HEAD') {
      return next.handle();
    }

    const path = String(request.url ?? '').split('?')[0];
    const requestHash = createHash('sha256')
      .update(JSON.stringify(request.body ?? {}))
      .digest('hex');

    return from(this.lookup(actor.id, key, requestHash, method, path)).pipe(
      switchMap((stored) => {
        if (stored) return of(stored);
        return next.handle();
      }),
    );
  }

  private async lookup(
    actorId: string,
    key: string,
    requestHash: string,
    method: string,
    path: string,
  ): Promise<unknown | null> {
    const now = new Date();
    await this.prisma.idempotencyKey.deleteMany({
      where: { key, expiresAt: { lte: now } },
    });

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { actorId_key: { actorId, key } },
    });

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException(
          'This Idempotency-Key was already used with a different request body.',
        );
      }
      if (existing.responseStatus && existing.responseBody !== null) {
        return existing.responseBody;
      }
      return null;
    }

    const expiresAt = new Date(now.getTime() + RETENTION_HOURS * 3_600_000);
    try {
      await this.prisma.idempotencyKey.create({
        data: { key, actorId, method, path, requestHash, expiresAt },
      });
    } catch (error) {
      // A concurrent request inserted the key first; let it own the response.
      this.logger.debug(`Idempotency key race for ${key}: ${String(error)}`);
    }
    return null;
  }
}

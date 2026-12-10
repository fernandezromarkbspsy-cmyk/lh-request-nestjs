import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';

/**
 * Keeps the Laravel error envelope: { message, errors? } and X-Request-ID.
 * Clients already parse this shape, so it must not change.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const request = host.switchToHttp().getRequest();
    const requestId = (request.headers?.['x-request-id'] as string) ?? randomUUID();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const body =
        typeof payload === 'string'
          ? { message: payload }
          : (payload as Record<string, unknown>);
      const message =
        Array.isArray(body.message) ? (body.message as string[]).join(' ') : body.message;

      reply
        .status(status)
        .header('X-Request-ID', requestId)
        .send({
          message: typeof message === 'string' ? message : exception.message,
          ...(body.errors ? { errors: body.errors } : {}),
        });
      return;
    }

    this.logger.error(
      `Unhandled error on ${request.method} ${request.url}: ${
        exception instanceof Error ? exception.stack : String(exception)
      }`,
    );
    reply
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .header('X-Request-ID', requestId)
      .send({ message: 'Server error. Try again later.' });
  }
}

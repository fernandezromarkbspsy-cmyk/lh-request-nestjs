import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

type Next = (error?: unknown) => void;

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: any, res: any, next: Next): void {
    const incoming = req.headers?.['x-request-id'];
    const requestId =
      typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader?.('X-Request-ID', requestId);
    next();
  }
}

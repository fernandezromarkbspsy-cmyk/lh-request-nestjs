import type { ApiErrorBody } from '@soc5/contracts';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: Record<string, string[]> = {},
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Single API client for browser and server.
 * Auth is a cookie set by /api/auth/session, so no token is read from storage.
 */
export async function api<T>(
  path: string,
  init: RequestInit & { accessToken?: string | null } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (init.accessToken) headers.set('Authorization', `Bearer ${init.accessToken}`);

  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const errorBody = (body ?? {}) as ApiErrorBody;
    throw new ApiError(
      errorBody.message ?? `Request failed (${response.status})`,
      response.status,
      errorBody.errors ?? {},
      response.headers.get('X-Request-ID') ?? undefined,
    );
  }
  return body as T;
}

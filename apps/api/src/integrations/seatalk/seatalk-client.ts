import { Logger } from '@nestjs/common';

export interface SeaTalkResponse {
  status: number;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
}

export class SeaTalkProviderException extends Error {
  constructor(
    message: string,
    public readonly category: string,
    public readonly httpStatus = 0,
    public readonly previous?: Error,
  ) {
    super(message);
    this.name = 'SeaTalkProviderException';
  }
  static contract(message: string) {
    return new SeaTalkProviderException(message, 'contract');
  }
  static validation(message: string) {
    return new SeaTalkProviderException(message, 'validation', 422);
  }
}

export class SeaTalkTokenProvider {
  private cache = new Map<string, { token: string; expiresAt: number }>();
  private logger = new Logger('SeaTalkTokenProvider');

  constructor(
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly tokenUrl: string,
    private readonly connectTimeout = 5000,
    private readonly timeout = 10000,
  ) {}

  async token(): Promise<string> {
    if (!this.appId || !this.appSecret) {
      throw new SeaTalkProviderException(
        'SeaTalk Approval Center credentials are not configured.',
        'authentication',
      );
    }
    const cached = this.cache.get(this.appId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.token;
    }

    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), this.timeout);
    let res: Response;
    try {
      res = await fetch(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
        signal: controller.signal,
      });
    } catch (e) {
      throw new SeaTalkProviderException(
        'Unable to reach SeaTalk token API.',
        'transient',
        0,
        e as Error,
      );
    } finally {
      clearTimeout(t);
    }

    let json: any;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    const token = json?.app_access_token;
    if (!res.ok || (json?.code !== undefined && Number(json.code) !== 0) || typeof token !== 'string' || !token) {
      const category =
        res.status === 429
          ? 'rate_limit'
          : res.status >= 500
            ? 'transient'
            : 'authentication';
      throw new SeaTalkProviderException(
        'SeaTalk token API rejected the credentials.',
        category,
        res.status,
      );
    }
    const expiresIn = Math.max(1, Number(json?.expire_in ?? 3600) - 60);
    this.cache.set(this.appId, { token, expiresAt: Date.now() + expiresIn * 1000 });
    return token;
  }
}

export class SeaTalkClient {
  private logger = new Logger('SeaTalkClient');

  constructor(
    private readonly tokens: SeaTalkTokenProvider,
    private readonly baseUrl: string,
    private readonly connectTimeout = 5000,
    private readonly timeout = 10000,
  ) {}

  async request(method: string, path: string, payload: Record<string, unknown>): Promise<SeaTalkResponse> {
    if (!path || !path.startsWith('/')) {
      throw SeaTalkProviderException.contract('SeaTalk Approval Center endpoint path is not configured or is invalid.');
    }
    const base = this.baseUrl.replace(/\/$/, '');
    if (!base) {
      throw SeaTalkProviderException.contract('SeaTalk Approval Center base URL is not configured.');
    }
    const token = await this.tokens.token();

    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), this.timeout);
    let res: Response;
    try {
      res = await fetch(base + path, {
        method: method.toUpperCase(),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (e) {
      throw new SeaTalkProviderException('Unable to reach SeaTalk Approval Center.', 'transient', 0, e as Error);
    } finally {
      clearTimeout(t);
    }

    let json: any;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      const category =
        res.status === 401
          ? 'authentication'
          : res.status === 403
            ? 'permission'
            : res.status === 409 || res.status === 422
              ? 'validation'
              : res.status === 429
                ? 'rate_limit'
                : res.status >= 500
                  ? 'transient'
                  : 'validation';
      throw new SeaTalkProviderException('SeaTalk Approval Center rejected the request.', category, res.status);
    }
    if (!json || typeof json !== 'object') {
      throw new SeaTalkProviderException('SeaTalk Approval Center returned an invalid response.', 'transient', res.status);
    }
    if (Object.prototype.hasOwnProperty.call(json, 'code') && Number(json.code) !== 0) {
      throw new SeaTalkProviderException('SeaTalk Approval Center returned a provider error.', 'validation', res.status);
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { status: res.status, payload: json as Record<string, unknown>, headers };
  }
}

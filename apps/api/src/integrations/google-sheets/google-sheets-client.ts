import { Logger } from '@nestjs/common';
import * as crypto from 'node:crypto';

export interface GoogleSheetsConfig {
  credentialsJson: string;
  spreadsheetId: string;
  sheetName: string;
}

export class GoogleSheetsClient {
  private logger = new Logger('GoogleSheetsClient');
  private accessToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly config: GoogleSheetsConfig) {}

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now()) {
      return this.accessToken.token;
    }
    let creds: any;
    try {
      creds = JSON.parse(this.config.credentialsJson);
    } catch {
      throw new Error('Google Sheets credentials are missing or invalid.');
    }
    if (!creds.client_email || !creds.private_key) {
      throw new Error('Google Sheets credentials are missing client_email or private_key.');
    }

    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    };
    const b64 = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj)).toString('base64url');
    const unsigned = `${b64(header)}.${b64(claim)}`;
    const sign = crypto.createSign('RSA-SHA256');
    sign.update(unsigned);
    const signature = sign.sign(creds.private_key, 'base64url');
    const jwt = `${unsigned}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok || !json?.access_token) {
      throw new Error(`Google Sheets token request failed: ${json?.error_description ?? res.statusText}`);
    }
    this.accessToken = {
      token: json.access_token,
      expiresAt: Date.now() + (Number(json.expires_in ?? 3600) - 60) * 1000,
    };
    return this.accessToken.token;
  }

  async appendRow(values: unknown[]): Promise<void> {
    const token = await this.getAccessToken();
    const range = `${this.config.sheetName}!A1`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.config.spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [values] }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Sheets append failed (${res.status}): ${text.slice(0, 500)}`);
    }
  }
}

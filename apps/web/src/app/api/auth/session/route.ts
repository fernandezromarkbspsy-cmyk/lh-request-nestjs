import { NextResponse } from 'next/server';

const ACCESS_COOKIE = 'sb-access-token';
const REFRESH_COOKIE = 'sb-refresh-token';
const MAX_AGE = 60 * 60 * 8;

/**
 * Exchanges a Supabase session for httpOnly cookies.
 * This replaces the current app's localStorage tokens (audit finding: High).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string }
    | null;

  if (!body?.access_token) {
    return NextResponse.json({ message: 'access_token is required' }, { status: 400 });
  }

  const secure = process.env.NODE_ENV === 'production';
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: body.access_token,
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: MAX_AGE,
  });
  if (body.refresh_token) {
    response.cookies.set({
      name: REFRESH_COOKIE,
      value: body.refresh_token,
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(ACCESS_COOKIE);
  response.cookies.delete(REFRESH_COOKIE);
  return response;
}

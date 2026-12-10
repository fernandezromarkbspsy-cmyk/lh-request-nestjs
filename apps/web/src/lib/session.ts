import { cookies } from 'next/headers';

export const ACCESS_COOKIE = 'sb-access-token';

/** Reads the httpOnly access token set by /api/auth/session. */
export async function getAccessToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(ACCESS_COOKIE)?.value ?? null;
}

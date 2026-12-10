import { api } from './api';
import { getAccessToken } from './session';

/** Server-side API call that forwards the httpOnly access cookie as a bearer token. */
export function serverApi<T>(path: string): Promise<T> {
  return getAccessToken().then((token) => api<T>(path, { accessToken: token }));
}

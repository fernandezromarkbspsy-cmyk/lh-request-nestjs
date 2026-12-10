import type { UserRole } from '@soc5/contracts';
import { redirect } from 'next/navigation';
import { api } from './api';
import { getAccessToken } from './session';

export interface Me {
  id: string;
  name: string;
  role: UserRole;
  email: string | null;
}

export async function getMe(): Promise<Me> {
  const token = await getAccessToken();
  if (!token) redirect('/login');
  try {
    return await api<Me>('/auth/me', { accessToken: token });
  } catch {
    redirect('/login');
  }
}

import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import type { UserRole } from '@soc5/contracts';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { getAccessToken } from '@/lib/session';

interface Me {
  id: string;
  name: string;
  role: UserRole;
  email: string | null;
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const token = await getAccessToken();
  if (!token) redirect('/login');

  let me: Me;
  try {
    me = await api<Me>('/auth/me', { accessToken: token });
  } catch {
    redirect('/login');
  }

  return <AppShell actor={me}>{children}</AppShell>;
}

'use client';

import { clsx } from 'clsx';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import type { UserRole } from '@soc5/contracts';
import { navFor } from '@/lib/nav';

export interface ShellActor {
  id: string;
  name: string;
  role: UserRole;
  email: string | null;
}

export function AppShell({ actor, children }: { actor: ShellActor; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const items = navFor(actor.role);

  async function signOut() {
    await fetch('/api/auth/session', { method: 'DELETE' });
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-ink-100 bg-white p-4 md:flex">
        <p className="px-2 text-xs font-semibold tracking-widest text-brand-600">SOC5 OUTBOUND</p>
        <nav className="mt-6 space-y-1">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={clsx(
                'block rounded-lg px-3 py-2 text-sm',
                pathname === item.href
                  ? 'bg-brand-50 font-medium text-brand-700'
                  : 'text-ink-600 hover:bg-ink-100/60',
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto border-t border-ink-100 pt-4 text-sm">
          <p className="font-medium">{actor.name}</p>
          <p className="text-xs text-ink-600">{actor.role}</p>
          <button type="button" onClick={() => void signOut()} className="mt-3 text-xs text-brand-600">
            Sign out
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between border-b border-ink-100 bg-white px-5 py-3">
          <p className="text-sm font-medium">
            {items.find((item) => item.href === pathname)?.label ?? 'Overview'}
          </p>
          <p className="text-xs text-ink-600">{actor.email ?? actor.role}</p>
        </header>
        <main className="p-5">{children}</main>
      </div>
    </div>
  );
}

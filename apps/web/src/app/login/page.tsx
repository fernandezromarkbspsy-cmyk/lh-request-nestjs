'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { supabaseBrowser, supabaseConfigured } from '@/lib/supabase-browser';

type Mode = 'otp' | 'password';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('otp');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function persistSession(session: { access_token: string; refresh_token?: string }) {
    const response = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
    });
    if (!response.ok) throw new Error('Could not start your session.');
    router.replace('/dashboard');
    router.refresh();
  }

  async function sendOtp() {
    setBusy(true);
    setError(null);
    try {
      const { error: sendError } = await supabaseBrowser().auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false },
      });
      if (sendError) throw sendError;
      setOtpSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    setBusy(true);
    setError(null);
    try {
      const { data, error: verifyError } = await supabaseBrowser().auth.verifyOtp({
        email,
        token: otp,
        type: 'email',
      });
      if (verifyError) throw verifyError;
      if (!data.session) throw new Error('No session returned.');
      await persistSession(data.session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function signInWithPassword() {
    setBusy(true);
    setError(null);
    try {
      const { data, error: signInError } = await supabaseBrowser().auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) throw signInError;
      if (!data.session) throw new Error('No session returned.');
      await persistSession(data.session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <div className="surface p-8">
        <p className="text-xs font-semibold tracking-widest text-brand-600">SOC5 OUTBOUND</p>
        <h1 className="mt-2 text-2xl font-semibold">Sign in</h1>
        <p className="mt-1 text-sm text-ink-600">
          Use your work email. Access is checked against the user directory.
        </p>

        {!supabaseConfigured() ? (
          <p className="mt-6 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and
            NEXT_PUBLIC_SUPABASE_ANON_KEY.
          </p>
        ) : null}

        <div className="mt-6 flex gap-2 text-sm">
          {(['otp', 'password'] as Mode[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMode(option)}
              className={`rounded-lg px-3 py-1.5 ${
                mode === option ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'
              }`}
            >
              {option === 'otp' ? 'Email code' : 'Password'}
            </button>
          ))}
        </div>

        <form
          className="mt-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (mode === 'password') void signInWithPassword();
            else if (otpSent) void verifyOtp();
            else void sendOtp();
          }}
        >
          <label className="block text-sm">
            <span className="text-ink-600">Work email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded-lg border border-ink-100 px-3 py-2"
            />
          </label>

          {mode === 'password' ? (
            <label className="block text-sm">
              <span className="text-ink-600">Password</span>
              <input
                type="password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ink-100 px-3 py-2"
              />
            </label>
          ) : null}

          {mode === 'otp' && otpSent ? (
            <label className="block text-sm">
              <span className="text-ink-600">6-digit code</span>
              <input
                inputMode="numeric"
                required
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ink-100 px-3 py-2"
              />
            </label>
          ) : null}

          {error ? <p className="text-sm text-red-600">{error}</p> : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-brand-600 px-4 py-2 font-medium text-white disabled:opacity-60"
          >
            {busy ? 'Please wait...' : mode === 'password' ? 'Sign in' : otpSent ? 'Verify code' : 'Send code'}
          </button>
        </form>
      </div>
      <p className="mt-4 text-center text-xs text-ink-600">
        Sessions are stored in httpOnly cookies. No token is kept in localStorage.
      </p>
    </main>
  );
}

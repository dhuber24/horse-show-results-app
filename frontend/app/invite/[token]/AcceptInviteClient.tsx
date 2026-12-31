'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import TermsAgreement, { TERMS_NOT_ACCEPTED } from '@/components/TermsAgreement';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  bg: 'var(--surface)',
  warn: 'var(--text-deep)',
} as const;

/**
 * Make the account an invite is for.
 *
 * An invite from a show's staff page carries the name the office typed, so
 * only a password is asked, and they sign in after. One from My Organizations
 * (migration 218) is an address alone: they type their name, and are signed
 * in and sent on through `/welcome` to `next` — the shows they now work.
 */
export default function AcceptInviteClient({
  token,
  email,
  askName = false,
  next,
  confirms = false,
}: {
  token: string;
  email?: string;
  askName?: boolean;
  next?: string;
  /** The account is made already: a password confirms it. */
  confirms?: boolean;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [agreed, setAgreed] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (askName && (!firstName.trim() || !lastName.trim())) {
      setError('Type your first and last name.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!agreed) {
      setError(TERMS_NOT_ACCEPTED);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(
        `/api/user-invites/by-token/${encodeURIComponent(token)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            askName
              ? { password, first_name: firstName.trim(), last_name: lastName.trim(), accept_terms: agreed }
              : { password, accept_terms: agreed },
          ),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.detail || 'Failed to accept invite.');
        return;
      }
      setDone(true);
      if (next && email) {
        // Signed straight in, as the sign-up forms do; if that fails,
        // `/welcome` sends them to sign in and back.
        await signIn('credentials', { email, password, redirect: false });
        window.location.assign(`/welcome?next=${encodeURIComponent(next)}`);
        return;
      }
      setTimeout(() => router.push('/login?invited=1'), 1500);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div
        className="rounded border px-3 py-3 text-sm"
        style={{ borderColor: 'var(--success-border)', backgroundColor: 'var(--success-bg)', color: 'var(--success-strong)' }}
      >
        {confirms
          ? 'Account confirmed. Redirecting you to sign in…'
          : next
            ? 'Account created. Signing you in…'
            : 'Account created. Redirecting you to sign in…'}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {error && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {error}
        </div>
      )}
      {askName && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              First name
            </span>
            <input
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
              autoComplete="given-name"
              maxLength={100}
              required
            />
          </label>
          <label className="block">
            <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
              Last name
            </span>
            <input
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
              autoComplete="family-name"
              maxLength={100}
              required
            />
          </label>
        </div>
      )}
      <label className="block">
        <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
          Choose a password (≥ 8 chars)
        </span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full border rounded px-3 py-2 font-mono"
          style={{ borderColor: COLORS.border }}
          autoComplete="new-password"
          required
        />
      </label>
      <label className="block">
        <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
          Confirm password
        </span>
        <input
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className="w-full border rounded px-3 py-2 font-mono"
          style={{ borderColor: COLORS.border }}
          autoComplete="new-password"
          required
        />
      </label>
      <TermsAgreement checked={agreed} onChange={setAgreed} />
      <button
        type="submit"
        disabled={busy}
        className="text-sm rounded px-4 py-2 disabled:opacity-50"
        style={{ backgroundColor: COLORS.warn, color: 'var(--surface)' }}
      >
        {confirms
          ? busy
            ? 'Confirming…'
            : 'Confirm my account'
          : busy
            ? 'Creating account…'
            : 'Accept invite & create account'}
      </button>
    </form>
  );
}

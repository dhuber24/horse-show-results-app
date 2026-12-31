import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import AcceptInviteClient from './AcceptInviteClient';
import JoinCompany from './JoinCompany';
import SwitchAccount from './SwitchAccount';
import { INVITE_ROLE_NAMES, joinedLanding, withArticle } from './landing';

type InvitePayload = {
  /** None on an invite from My Organizations until it is accepted (migration 218). */
  first_name: string | null;
  last_name: string | null;
  email: string;
  role: string;
  show_id: string | null;
  show_name: string | null;
  /** An invite from My Organizations (migration 169). */
  company_name?: string | null;
  expires_at: string;
  status: string;
  /** Migration 258: a show office made the account already, and this confirms it. */
  confirms?: boolean;
  // Migration 218: an invite from My Organizations, and whoever opened it.
  company_id?: string | null;
  kind?: 'staff' | 'crew' | null;
  has_account?: boolean;
  /** That account is one a show office made, waiting to be confirmed. */
  confirm_first?: boolean;
  signed_in?: boolean;
  email_matches?: boolean;
  already_joined?: boolean;
  account_role?: string | null;
  becomes?: string | null;
  refusal?: string | null;
};

/** What the invite asks them to do, by the role it makes them. */
const INVITE_JOB: Record<string, string> = {
  SCRIBE: 'scorekeep',
  GATE_STEWARD: 'run the in-gate',
  SHOW_SECRETARY: 'be a show secretary',
  SHOW_MANAGER: 'be a show manager',
};

/** The invite, read as whoever is signed in — so an invite from My Organizations
 *  can say what accepting it does to their account. */
async function fetchInvite(token: string): Promise<InvitePayload | { error: string }> {
  const headers = (await getAuthHeaders()) ?? {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.INTERNAL_API_KEY || '',
  };
  const res = await fetch(`${API_URL}/user-invites/by-token/${encodeURIComponent(token)}`, {
    headers,
    cache: 'no-store',
  }).catch(() => null);
  if (!res?.ok) {
    return { error: res?.status === 404 ? 'Invite not found.' : 'Could not load invite.' };
  }
  return ((await readJsonBody(res)) as InvitePayload | null) ?? { error: 'Could not load invite.' };
}

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  bg: 'var(--surface)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="max-w-md mx-auto p-6 mt-12">
      <div className="rounded-lg border p-5" style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft }}>
        <h1 className="text-xl font-bold" style={{ color: COLORS.text }}>
          {title}
        </h1>
        <div className="text-sm mt-2 space-y-2" style={{ color: COLORS.text }}>
          {children}
        </div>
      </div>
    </main>
  );
}

/**
 * Where an invite link lands.
 *
 * **An invite from My Organizations** (migration 218, `company_invites.py`) is an
 * address and a role, and the link is how it is accepted:
 *   not signed in, the address has an account → sign in, and back here
 *   not signed in, it has none                 → make one here, typing a name
 *   signed in as somebody else                 → sign out and in as the address
 *   signed in as the address                   → joined on arrival — or, where
 *                                                accepting changes the account
 *                                                (an exhibitor joining the
 *                                                staff), after saying so
 * and then on to the shows they now work.
 *
 * **An invite from a show's staff page** carries the name the office typed,
 * and asks only for a password. Since 2026-12-30 it confirms an account the office
 * has made already (`confirms`, `backend/account_setup.py`).
 */
export default async function AcceptInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const here = `/invite/${encodeURIComponent(token)}`;
  const result = await fetchInvite(token);

  if ('error' in result) {
    return (
      <main className="max-w-md mx-auto p-6 mt-12">
        <div
          className="rounded border p-6 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
        >
          {result.error}
        </div>
      </main>
    );
  }

  const company = result.company_id ? result.company_name ?? 'the organization' : null;

  if (result.status !== 'pending') {
    const label =
      result.status === 'accepted'
        ? company
          ? `This invite has already been accepted. Sign in to work for ${company}.`
          : result.confirms
            ? 'Your account is confirmed already. Sign in with the password you set.'
            : 'This invite has already been accepted. Sign in with the password you set.'
        : result.status === 'expired'
          ? `This invite has expired. Ask ${company ?? 'the show secretary'} to send a new one.`
          : result.status === 'cancelled'
            ? 'This invite has been cancelled.'
            : `This invite is ${result.status}.`;
    return (
      <main className="max-w-md mx-auto p-6 mt-12">
        <div
          className="rounded border p-6 text-sm"
          style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft, color: COLORS.text }}
        >
          {label}
        </div>
      </main>
    );
  }

  if (company && result.company_id) {
    const job = INVITE_ROLE_NAMES[result.role] ?? 'member of staff';
    const where = result.kind === 'crew' ? `${company}'s crew` : `${company}'s staff`;

    if (!result.signed_in) {
      if (result.confirm_first) {
        return (
          <Notice title="Confirm your account first">
            <p>
              A show office has already made you a GaitDesk account under {result.email}. Open the email we sent there
              asking you to confirm it, and choose a password. Then open this link again to join {where}.
            </p>
          </Notice>
        );
      }
      if (result.has_account) {
        redirect(`/login?${new URLSearchParams({ next: here, email: result.email })}`);
      }
      return (
        <main className="max-w-md mx-auto p-6 mt-12 space-y-4">
          <h1 className="text-2xl font-bold" style={{ color: COLORS.text }}>
            Join {company} on GaitDesk
          </h1>
          <p className="text-sm" style={{ color: COLORS.muted }}>
            You&apos;ve been invited to work for {company} as {withArticle(job)}. Make your GaitDesk account to accept —
            it takes a minute.
          </p>
          <p className="text-sm" style={{ color: COLORS.text }}>
            <span style={{ color: COLORS.muted }}>Email:</span> {result.email}
          </p>
          <AcceptInviteClient
            token={token}
            email={result.email}
            askName
            next={joinedLanding(result.role, result.company_id)}
          />
          <p className="text-xs" style={{ color: COLORS.muted }}>
            Already have an account under a different email? Ask {company} to invite that one instead.
          </p>
        </main>
      );
    }

    if (!result.email_matches) {
      return (
        <Notice title={`This invite is for ${result.email}`}>
          <p>
            You&apos;re signed in with a different account. Only the account under {result.email} can join {where}.
          </p>
          <p>If that address isn&apos;t yours to sign in with, ask {company} to invite the one you use.</p>
          <SwitchAccount email={result.email} here={here} />
        </Notice>
      );
    }

    if (result.already_joined) {
      return (
        <Notice title={`You're already on ${where}`}>
          <Link
            href={joinedLanding(result.account_role, result.company_id)}
            className="inline-block mt-2 font-medium hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            Go to your shows
          </Link>
        </Notice>
      );
    }

    if (result.refusal) {
      return (
        <Notice title={`You can't join ${where} with this account`}>
          <p>{result.refusal}</p>
        </Notice>
      );
    }

    const becomes = result.becomes ? INVITE_ROLE_NAMES[result.becomes] ?? result.becomes : null;
    return (
      <main className="max-w-md mx-auto p-6 mt-12">
        <JoinCompany
          token={token}
          companyName={company}
          confirm={
            becomes
              ? {
                  title: `Join ${company} as ${withArticle(becomes)}?`,
                  lines: [
                    `Accepting makes your GaitDesk account ${withArticle(becomes)} account, on ${where}.`,
                    'You keep your exhibitor profile, your horses and your entries, and you still sign up for shows as an exhibitor.',
                  ],
                  button: `Accept and join ${company}`,
                }
              : undefined
          }
        />
      </main>
    );
  }

  return (
    <main className="max-w-md mx-auto p-6 mt-12 space-y-4">
      <h1 className="text-2xl font-bold" style={{ color: COLORS.text }}>
        Welcome, {result.first_name}.
      </h1>
      <p className="text-sm" style={{ color: COLORS.muted }}>
        {result.confirms ? (
          <>
            {result.company_name ?? result.show_name ?? 'A show office'} made you a GaitDesk account as{' '}
            {withArticle(INVITE_ROLE_NAMES[result.role] ?? 'member of staff')}
            {result.company_name ? ', and you work every show it runs' : ''}. Choose a password to confirm it.
          </>
        ) : (
          <>
            You&apos;ve been invited to {INVITE_JOB[result.role] ?? 'join GaitDesk'}
            {result.show_name ? ` for ${result.show_name}` : ''}. Set a password to finish creating your account.
          </>
        )}
      </p>
      <div
        className="rounded border p-3 text-sm space-y-1"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft, color: COLORS.text }}
      >
        <p>
          <span style={{ color: COLORS.muted }}>Name:</span>{' '}
          {result.first_name} {result.last_name}
        </p>
        <p>
          <span style={{ color: COLORS.muted }}>Email:</span> {result.email}
        </p>
        <p>
          <span style={{ color: COLORS.muted }}>Role:</span> {INVITE_ROLE_NAMES[result.role] ?? result.role}
        </p>
      </div>
      <AcceptInviteClient token={token} confirms={result.confirms} />
    </main>
  );
}

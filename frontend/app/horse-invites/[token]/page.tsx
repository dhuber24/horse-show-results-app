import Link from 'next/link';
import { redirect } from 'next/navigation';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { HorseInviteByToken } from '@/lib/horse-invites';
import RespondToInvite from './RespondToInvite';
import SignOutToSwitch from './SignOutToSwitch';

const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';

/**
 * Where a horse invite email lands (migration 235): an owner inviting somebody
 * to ride their horse, or offering it to them.
 *
 * Only the account under the address the invite went to can answer it. So:
 *   not signed in  → sign in where the address has a GaitDesk account, or make
 *                    an exhibitor account under it where it has not — both
 *                    come straight back here through `?next=`
 *   signed in as that account → Accept or Decline
 *   signed in as anybody else → said so, with a way to switch accounts
 *   used, declined, withdrawn, run out, or the horse sold since → said so
 */
async function loadInvite(token: string): Promise<HorseInviteByToken | null> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_URL}/horse-invites/by-token/${encodeURIComponent(token)}`, {
    headers: authHeaders ?? { 'Content-Type': 'application/json', 'X-API-Key': INTERNAL_API_KEY },
    cache: 'no-store',
  });
  const json = await readJsonBody(res);
  return res.ok ? (json as HorseInviteByToken) : null;
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: 'warn' | 'error' | 'neutral';
  title: string;
  children: React.ReactNode;
}) {
  const palette = {
    warn: { bg: 'var(--warning-bg)', border: 'var(--warning-border)', text: 'var(--warning)' },
    error: { bg: 'var(--error-bg)', border: 'var(--error-border)', text: 'var(--error-strong)' },
    neutral: { bg: 'var(--background)', border: 'var(--border)', text: 'var(--text-deep)' },
  }[tone];
  return (
    <div className="rounded-lg border p-5" style={{ backgroundColor: palette.bg, borderColor: palette.border }}>
      <h1 className="text-xl font-bold" style={{ color: palette.text }}>{title}</h1>
      <div className="text-sm mt-2 space-y-2" style={{ color: palette.text }}>{children}</div>
    </div>
  );
}

const linkButton = {
  className: 'inline-block mt-4 text-sm font-medium px-3 py-2 rounded border',
  style: { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' },
};

function MyHorsesLink() {
  return (
    <Link href="/profile?tab=horses" {...linkButton}>
      Go to my horses
    </Link>
  );
}

export default async function HorseInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const here = `/horse-invites/${encodeURIComponent(token)}`;
  const invite = await loadInvite(token);

  if (invite && invite.state === 'open' && !invite.signed_in) {
    // The address the invite went to starts the form filled in: the invite is
    // for the account under it.
    const query = new URLSearchParams({ next: here, email: invite.email });
    redirect(`${invite.has_account ? '/login' : '/register'}?${query}`);
  }

  const transfer = invite?.kind === 'transfer';

  return (
    <main className="max-w-xl mx-auto p-4 md:p-6">
      {!invite ? (
        <Notice tone="error" title="This invite link isn’t valid">
          <p>
            It may have been mistyped, or replaced by a newer invite — check for a later email, or
            ask the horse&apos;s owner to send it again.
          </p>
        </Notice>
      ) : invite.state === 'accepted' ? (
        <Notice tone="neutral" title="This invite has already been accepted">
          {invite.for_you && invite.already_done ? (
            <p>
              {invite.horse_name} is on your profile{transfer ? ', and you are its owner' : ''}.
            </p>
          ) : (
            <p>Ask {invite.invited_by} to send you an invite of your own.</p>
          )}
          {invite.for_you && <MyHorsesLink />}
        </Notice>
      ) : invite.state === 'declined' ? (
        <Notice tone="neutral" title="This invite was declined">
          <p>If that was a mistake, ask {invite.invited_by} to send it again.</p>
        </Notice>
      ) : invite.state === 'withdrawn' ? (
        <Notice tone="warn" title="This invite was withdrawn">
          <p>{invite.invited_by} withdrew it. Ask them if you think that was a mistake.</p>
        </Notice>
      ) : invite.state === 'expired' ? (
        <Notice tone="warn" title="This invite has run out">
          <p>Invites last 30 days. Ask {invite.invited_by} to send it again.</p>
        </Notice>
      ) : invite.state === 'superseded' ? (
        <Notice tone="warn" title="This invite no longer works">
          <p>
            {invite.horse_name} has a new owner since {invite.invited_by} sent it. Ask the new
            owner if you should {transfer ? 'take the horse over' : 'ride it'}.
          </p>
        </Notice>
      ) : !invite.for_you ? (
        <Notice tone="warn" title="This invite is for another account">
          <p>
            {invite.invited_by} sent this invite to <strong>{invite.email}</strong>, and only the
            GaitDesk account under that address can answer it. You&apos;re signed in as{' '}
            <strong>{invite.signed_in_email}</strong>.
          </p>
          <p>
            Sign out, then sign in or sign up with {invite.email}. Or ask {invite.invited_by} to
            send the invite to the address you use.
          </p>
          <SignOutToSwitch next={here} />
        </Notice>
      ) : !invite.is_exhibitor ? (
        <Notice tone="warn" title="This invite needs an exhibitor account">
          <p>
            Riding and owning horses on GaitDesk takes an exhibitor account, and the account under{' '}
            {invite.email} isn&apos;t one. Ask {invite.invited_by} to send the invite to another
            address, or contact GaitDesk.
          </p>
        </Notice>
      ) : (
        <RespondToInvite token={token} invite={invite} />
      )}
    </main>
  );
}

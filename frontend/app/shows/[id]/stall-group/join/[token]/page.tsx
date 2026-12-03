import Link from 'next/link';
import { redirect } from 'next/navigation';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { GroupPays } from '@/lib/stall-groups';
import JoinGroup from './JoinGroup';

const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';

export type GroupInviteSummary = {
  show_id: string;
  show_name: string;
  start_date: string | null;
  end_date: string | null;
  group_name: string;
  leader_name: string | null;
  pays: GroupPays;
  invited_by: string | null;
  email: string;
  state: 'open' | 'accepted' | 'revoked' | 'closed';
  closes: string;
  has_account: boolean;
  signed_in: boolean;
  already_member: boolean;
  your_group: { name: string; you_lead: boolean; members: number } | null;
};

/**
 * Where a stalling-group invite email lands (migration 216).
 *
 * The link is the invitation; being signed in is who accepts it. So:
 *   not signed in  → sign in where the address has a GaitDesk account, or make
 *                    one (the exhibitor sign-up form) where it has not — both
 *                    come straight back here through `?next=`
 *   signed in      → joined on arrival (`JoinGroup`), asking first only where
 *                    they are in another group at the show
 *   used, withdrawn or past the close date → said so, and nothing happens
 */
async function loadInvite(token: string): Promise<{ status: number; invite: GroupInviteSummary | null }> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_URL}/stall-group-invites/${encodeURIComponent(token)}`, {
    headers: authHeaders ?? { 'Content-Type': 'application/json', 'X-API-Key': INTERNAL_API_KEY },
    cache: 'no-store',
  });
  const json = await readJsonBody(res);
  return { status: res.status, invite: res.ok ? (json as GroupInviteSummary) : null };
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
      <div className="text-sm mt-2" style={{ color: palette.text }}>{children}</div>
    </div>
  );
}

const linkButton = {
  className: 'inline-block mt-4 text-sm font-medium px-3 py-2 rounded border',
  style: { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' },
};

export default async function JoinStallGroupPage({
  params,
}: {
  params: Promise<{ id: string; token: string }>;
}) {
  const { id, token } = await params;
  const here = `/shows/${id}/stall-group/join/${encodeURIComponent(token)}`;
  const { invite } = await loadInvite(token);

  if (invite && invite.state === 'open' && !invite.signed_in) {
    // The address the invite went to starts the form filled in.
    const query = new URLSearchParams({ next: here, email: invite.email });
    redirect(`${invite.has_account ? '/login' : '/register'}?${query}`);
  }

  return (
    <main className="max-w-xl mx-auto p-4 md:p-6">
      {!invite ? (
        <Notice tone="error" title="This invite link isn’t valid">
          <p>
            It may have been mistyped, or replaced by a newer invite — check for a later email, or
            ask the group&apos;s leader to send it again.
          </p>
        </Notice>
      ) : invite.already_member ? (
        <Notice tone="neutral" title={`You’re in ${invite.group_name}`}>
          <p>You&apos;re already in this stalling group at {invite.show_name}.</p>
          <Link href={`/shows/${invite.show_id}/signup`} {...linkButton}>
            Go to your sign-up
          </Link>
        </Notice>
      ) : invite.state === 'accepted' ? (
        <Notice tone="warn" title="This invite has already been used">
          <p>Ask {invite.leader_name ?? 'the group’s leader'} to send you an invite of your own.</p>
        </Notice>
      ) : invite.state === 'revoked' ? (
        <Notice tone="warn" title="This invite was withdrawn">
          <p>{invite.leader_name ?? 'The group’s leader'} withdrew it. Ask them if you think that was a mistake.</p>
        </Notice>
      ) : invite.state === 'closed' ? (
        <Notice tone="warn" title="Groups can no longer be joined online">
          <p>
            Stalling groups at {invite.show_name} can&apos;t be changed online any more. Ask the show
            office to put you in {invite.group_name}.
          </p>
        </Notice>
      ) : (
        <JoinGroup token={token} invite={invite} />
      )}
    </main>
  );
}

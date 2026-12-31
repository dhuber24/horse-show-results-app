'use client';

import { useId, useState, type ReactNode } from 'react';
import FoldingSection from '@/components/FoldingSection';
import { NotConfirmed } from '@/components/NewStaff';
import { errorMessage } from '@/lib/api-error';
import { listSummary } from '@/lib/fold-summary';
import { ROLE_GUIDE } from '@/lib/role-guide';
import PersonPanel from './PersonPanel';
import { ROLE_LABELS, type CompanyInvite, type MyCompany, type StaffRequest } from './types';
import { Badge, inputClass, inputStyle, panelClass, panelStyle, primaryButton } from './ui';

/** Every role a company invites, in the order the list and the menu show them. */
const ROLE_ORDER = ['SHOW_MANAGER', 'SHOW_SECRETARY', 'SCRIBE', 'GATE_STEWARD'];

/** One row of the list: somebody on the staff or on the crew. */
type Person = {
  kind: 'staff' | 'crew';
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  /** Their account is waiting for them to confirm it. */
  unconfirmed: boolean;
  is_me: boolean;
  /** Why they can't be removed, if they can't. */
  blocked: string | null;
};

function rank(role: string): number {
  const at = ROLE_ORDER.indexOf(role);
  return at === -1 ? ROLE_ORDER.length : at;
}

const secondaryButton = {
  borderColor: 'var(--border)',
  color: 'var(--text-deep)',
  backgroundColor: 'var(--surface)',
} as const;

/**
 * What each role does in GaitDesk and which shows it works (`lib/role-guide`),
 * opened from the Staff tab's *Show Role Details*.
 */
function RoleDetails({ id }: { id: string }) {
  return (
    <div
      id={id}
      className="rounded border p-3 space-y-3 text-sm"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
    >
      <dl className="space-y-3">
        {ROLE_GUIDE.map((guide) => (
          <div key={guide.role}>
            <dt className="font-semibold" style={{ color: 'var(--foreground)' }}>
              {guide.name}
            </dt>
            <dd className="mt-0.5 space-y-0.5" style={{ color: 'var(--text-deep)' }}>
              <p>{guide.does}</p>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                Works: {guide.works}
              </p>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        Everybody you invite gets their own GaitDesk sign-in, and sees only the shows their role lets them work.
      </p>
    </div>
  );
}

/**
 * Invite somebody by email (migration 218): an address and a role, nothing
 * else. GaitDesk emails them a link; whoever has an account under that address
 * signs in to accept it, and whoever has none makes one. Nobody is added until
 * they open it, and the screen never says whether the address has an account.
 * One form for every role: a manager or secretary joins the staff, a scribe or
 * gate steward the crew, and *Show Role Details* says which does what.
 */
function InviteBox({
  company,
  busy,
  onInvite,
}: {
  company: MyCompany;
  busy: boolean;
  onInvite: (form: { email: string; role: string }) => Promise<boolean>;
}) {
  const [opened, setOpened] = useState(false);
  const [showingRoles, setShowingRoles] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const idBase = `invite-${company.id}`;
  const detailsId = useId();

  const detailsToggle = (
    <button
      type="button"
      onClick={() => setShowingRoles((shown) => !shown)}
      aria-expanded={showingRoles}
      aria-controls={detailsId}
      className="px-3 py-1.5 rounded border text-sm font-medium"
      style={secondaryButton}
    >
      {showingRoles ? 'Hide Role Details' : 'Show Role Details'}
    </button>
  );

  const close = () => {
    setOpened(false);
    setEmail('');
    setRole('');
  };

  return (
    <div className="space-y-2">
      {!opened ? (
        // A button until it is wanted, so the list reads as a list.
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setOpened(true)}
            className="px-3 py-1.5 rounded text-sm font-medium"
            style={primaryButton}
          >
            Invite staff
          </button>
          {detailsToggle}
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (email.trim() && role && (await onInvite({ email: email.trim(), role }))) close();
          }}
          className="space-y-2 rounded border p-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <label htmlFor={`${idBase}-email`} className="block text-sm font-medium" style={{ color: 'var(--foreground)' }}>
            Invite somebody to {company.name}
          </label>
          <div className="flex gap-2 flex-wrap">
            <input
              id={`${idBase}-email`}
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Their email address"
              autoComplete="off"
              className={`${inputClass} flex-1`}
              style={inputStyle}
            />
            <select
              value={role}
              required
              onChange={(e) => setRole(e.target.value)}
              className={inputClass}
              style={inputStyle}
              aria-label="Their role"
            >
              <option value="" disabled>
                Choose a role…
              </option>
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy || !email.trim() || !role}
              title={
                !email.trim() ? 'Type an email address first' : !role ? 'Choose their role first' : `Emails them a link to join ${company.name}`
              }
              className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
              style={primaryButton}
            >
              {busy ? 'Sending…' : 'Send invite'}
            </button>
            <button type="button" onClick={close} className="text-sm hover:underline" style={{ color: 'var(--muted)' }}>
              Cancel
            </button>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {detailsToggle}
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              We email them a link. They sign in to accept it, or make a GaitDesk account if they don&apos;t have one.
            </p>
          </div>
        </form>
      )}
      {showingRoles && <RoleDetails id={detailsId} />}
    </div>
  );
}

/** A person's name as a button that opens their card. */
function PersonButton({ name, onOpen, children }: { name: string; onOpen: () => void; children?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`Open ${name}'s contact details and the shows they've worked`}
      className="min-w-0 text-left group"
    >
      <span className="font-medium flex items-center gap-2 flex-wrap group-hover:underline" style={{ color: 'var(--accent)' }}>
        {name}
        {children}
      </span>
    </button>
  );
}

/**
 * The company's people in one list (the user's call, 2026-12-04): its staff —
 * show managers and secretaries, who work every show it runs — and its crew —
 * scribes and gate stewards, assigned show by show — side by side, by role.
 * They are still two kinds underneath (`show_company_members`,
 * `show_company_crew`), so each row removes through its own door and says
 * what removing does. Then who is asking to join and the invites waiting.
 * Pressing a name opens that person's card (`PersonPanel`): the company's own
 * contact details for them and the shows of its they have worked (217).
 */
export default function StaffTab({
  company,
  onChange,
  onRemoved,
}: {
  company: MyCompany;
  onChange: (next: MyCompany) => void;
  /** A removal answers with every company the caller is still in. */
  onRemoved: (next: MyCompany[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  // The link, shown only when the invite email did not go out.
  const [lastInvite, setLastInvite] = useState<{ email: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const send = async (url: string, init: RequestInit, fallback: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errorMessage(body, fallback));
        return null;
      }
      return body;
    } finally {
      setBusy(false);
    }
  };

  const base = `/api/my-company/${company.id}`;

  const invite = async (form: { email: string; role: string }) => {
    const body = (await send(`${base}/invites`, { method: 'POST', body: JSON.stringify(form) }, 'The invite could not be sent.')) as CompanyInvite | null;
    if (!body) return false;
    // Sending again to an address with one waiting replaces it.
    onChange({ ...company, invites: [...(company.invites ?? []).filter((i) => i.id !== body.id), body] });
    if (body.email_sent) {
      setLastInvite(null);
      setNotice(`Invite sent to ${body.email}. The link works for 14 days.`);
    } else if (body.accept_url) {
      setLastInvite({ email: body.email, url: body.accept_url });
      setCopied(false);
    }
    return true;
  };

  const cancelInvite = async (inv: CompanyInvite) => {
    const body = await send(`${base}/invites/${inv.id}`, { method: 'DELETE' }, 'The invite could not be cancelled.');
    if (body) onChange(body as MyCompany);
  };

  // Staff leave through the company's membership, which answers with every
  // company the caller is still in; crew through the crew list.
  const remove = async (person: Person) => {
    const body =
      person.kind === 'staff'
        ? await send(
            `${base}/members/${person.user_id}`,
            { method: 'DELETE' },
            person.is_me ? 'You could not leave the organization.' : 'That account could not be removed.',
          )
        : await send(`${base}/crew/${person.user_id}`, { method: 'DELETE' }, 'They could not be taken off the crew.');
    setConfirmRemove(null);
    if (!body) return;
    if (person.kind === 'staff') onRemoved(body as MyCompany[]);
    else onChange(body as MyCompany);
  };

  const answer = async (request: StaffRequest, approve: boolean) => {
    const body = await send(
      `${base}/join-requests/${request.user_id}`,
      { method: approve ? 'POST' : 'DELETE' },
      approve ? 'The request could not be approved.' : 'The request could not be declined.',
    );
    if (body) {
      onChange(body as MyCompany);
      setNotice(approve ? `${request.full_name} is now on ${company.name}'s staff.` : `Declined ${request.full_name}.`);
    }
  };

  const invites = company.invites ?? [];
  const people: Person[] = [
    ...company.members.map((m) => ({
      kind: 'staff' as const,
      user_id: m.user_id,
      full_name: m.full_name,
      email: m.email,
      role: m.role,
      unconfirmed: m.unconfirmed ?? false,
      is_me: m.is_me,
      blocked: m.is_owner
        ? 'This is their own organization, named after them — they cannot be removed from it.'
        : m.is_me && company.members.length === 1
          ? 'You are the only person in this organization. Add a colleague before you leave.'
          : null,
    })),
    ...(company.crew ?? []).map((c) => ({
      kind: 'crew' as const,
      user_id: c.user_id,
      full_name: c.full_name,
      email: c.email,
      role: c.role,
      unconfirmed: c.unconfirmed ?? false,
      is_me: false,
      blocked: null,
    })),
  ].sort((a, b) => rank(a.role) - rank(b.role));
  const confirming = people.find((p) => `${p.kind}-${p.user_id}` === confirmRemove);

  return (
    <div className="space-y-4">
      {company.join_requests.length > 0 && (
        <section className={`${panelClass} space-y-2`} style={panelStyle}>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
            Asking to join ({company.join_requests.length})
          </h3>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            They typed this organization&apos;s name when they signed up. Approve only people who work for you — they
            join straight away and work every show the organization runs.
          </p>
          <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
            {company.join_requests.map((request) => (
              <li key={request.user_id} className="flex items-center justify-between gap-3 flex-wrap px-3 py-2">
                <div className="min-w-0">
                  <div className="font-medium" style={{ color: 'var(--foreground)' }}>{request.full_name}</div>
                  <div className="text-xs break-all" style={{ color: 'var(--muted)' }}>
                    {request.email} · {ROLE_LABELS[request.role] ?? request.role}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <button type="button" onClick={() => answer(request, true)} disabled={busy}
                    title={busy ? 'Working…' : `Adds them to ${company.name}`}
                    className="px-3 py-1.5 rounded font-medium disabled:opacity-50" style={primaryButton}>
                    Approve
                  </button>
                  <button type="button" onClick={() => answer(request, false)} disabled={busy}
                    title={busy ? 'Working…' : 'Turns the request down'}
                    className="hover:underline disabled:opacity-50" style={{ color: 'var(--error)' }}>
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* A list with no Save button of its own, so it starts folded
          (`FoldingSection`), saying who is on it. */}
      <FoldingSection
        title={`Staff (${people.length})`}
        hint="Everybody who works your shows. Press a name for their contact details and the shows they've worked."
        summary={listSummary(people.map((p) => p.full_name), 'person', 'people')}
      >
        <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
          {people.map((person) => {
            const key = `${person.kind}-${person.user_id}`;
            return (
              <li key={key} className="flex items-center justify-between gap-3 flex-wrap px-3 py-2">
                <div className="min-w-0">
                  <PersonButton name={person.full_name} onOpen={() => setOpen(person.user_id)}>
                    {person.is_me && <Badge>You</Badge>}
                  </PersonButton>
                  <div className="text-xs break-all" style={{ color: 'var(--muted)' }}>
                    {person.email} · {ROLE_LABELS[person.role] ?? person.role}
                  </div>
                  {person.unconfirmed && <NotConfirmed userId={person.user_id} />}
                </div>
                <div className="flex items-center gap-3 text-sm">
                  {confirmRemove === key ? (
                    <>
                      <button type="button" onClick={() => remove(person)} disabled={busy}
                        className="font-medium hover:underline disabled:opacity-50" style={{ color: 'var(--error)' }}>
                        {person.is_me ? 'Confirm — leave' : 'Confirm remove'}
                      </button>
                      <button type="button" onClick={() => setConfirmRemove(null)}
                        className="hover:underline" style={{ color: 'var(--muted)' }}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(key)}
                      disabled={busy || Boolean(person.blocked)}
                      title={person.blocked ?? undefined}
                      className="hover:underline disabled:opacity-40 disabled:no-underline"
                      style={{ color: 'var(--error)' }}
                    >
                      {person.is_me ? 'Leave' : 'Remove'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {confirming && (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            {confirming.unconfirmed && 'They have not confirmed their account, so it is deleted if they are on no other show. '}
            {confirming.kind === 'crew'
              ? 'They come off every show of yours that hasn’t finished. Finished shows keep the record of who worked them.'
              : confirming.is_me
                ? 'You will stop working the shows this organization runs.'
                : `They stop working the shows this organization runs.${confirming.unconfirmed ? '' : ' Their account is not affected.'}`}
          </p>
        )}
        <InviteBox company={company} busy={busy} onInvite={invite} />
      </FoldingSection>

      {(invites.length > 0 || lastInvite) && (
        <section className={`${panelClass} space-y-2`} style={panelStyle}>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
            Invites waiting ({invites.length})
          </h3>
          {lastInvite && (
            <div className="rounded border p-3 text-sm space-y-2" style={{ borderColor: 'var(--accent-border)', backgroundColor: 'var(--accent-bg)' }}>
              <p style={{ color: 'var(--text-deep)' }}>
                The email to {lastInvite.email} didn&apos;t go out. Copy this link and send it to them yourself — it
                works for 14 days, and only for an account under that address.
              </p>
              <div className="flex gap-2 flex-wrap">
                <input readOnly value={lastInvite.url} className={`${inputClass} flex-1 font-mono text-xs`} style={inputStyle} aria-label="Invite link" />
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(lastInvite.url).then(() => setCopied(true)).catch(() => undefined)}
                  className="px-3 py-1.5 rounded text-sm font-medium"
                  style={primaryButton}
                >
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            </div>
          )}
          {invites.length > 0 && (
            <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
              {invites.map((inv) => (
                <li key={inv.id} className="flex items-center justify-between gap-3 flex-wrap px-3 py-2">
                  <div className="min-w-0">
                    <div className="font-medium break-all" style={{ color: 'var(--foreground)' }}>
                      {inv.email}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--muted)' }} suppressHydrationWarning>
                      {ROLE_LABELS[inv.role] ?? inv.role} · expires {new Date(inv.expires_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <button type="button" onClick={() => invite({ email: inv.email, role: inv.role })} disabled={busy}
                      title={busy ? 'Working…' : 'Emails a new link, and the old one stops working'}
                      className="hover:underline disabled:opacity-50" style={{ color: 'var(--accent)' }}>
                      Send again
                    </button>
                    <button type="button" onClick={() => cancelInvite(inv)} disabled={busy}
                      title={busy ? 'Working…' : 'The link stops working'}
                      className="hover:underline disabled:opacity-50" style={{ color: 'var(--error)' }}>
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {error && <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>{error}</p>}
      {notice && <p className="text-sm" style={{ color: 'var(--success-strong)' }}>{notice}</p>}

      {open && <PersonPanel company={company} userId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

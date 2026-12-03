'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  groupTotalCents,
  moveMember,
  parseEmails,
  PAYS_LABEL,
  refusalText,
  stallLineText,
  stallsLocked,
  type GroupPays,
  type StallGroup,
  type StallGroupState,
} from '@/lib/stall-groups';

const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const BUTTON =
  'px-3 py-1.5 rounded border text-sm disabled:opacity-50 disabled:cursor-not-allowed';
const SMALL = 'text-xs underline disabled:opacity-50 disabled:no-underline';

/**
 * The exhibitor's stalling group, above the stall lines on the sign-up form
 * (migration 216). Only at a show that takes groups.
 *
 * Out of a group: a sentence on what one is for and *Start a group*. In one:
 * who leads it and how it pays, every member with their horses and every stall
 * each has booked and what it costs (the user's call, 2026-12-03: members see
 * everything, money included), and the group's total. The leader invites by
 * email, withdraws an invite, takes somebody out, sets the stall order, hands
 * the lead over, edits the name, notes and who pays, or breaks the group up; a
 * member leaves. Past the close date it is read-only, and says to ask the
 * office.
 *
 * `onChange` hands the group up, so the form locks the stall lines of a member
 * whose leader pays and counts the group's stalls when it caps a pass.
 * `refreshKey` changing reloads it — after the form saves, the member's own
 * stalls in the list are out of date.
 */
export default function StallGroupBox({
  showId,
  refreshKey = 0,
  onChange,
}: {
  showId: string;
  refreshKey?: number;
  onChange?: (group: StallGroup | null) => void;
}) {
  const base = `/api/shows/${showId}/register/stall-group`;
  const [state, setState] = useState<StallGroupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Held in a ref so a parent passing a fresh function each render does not
  // make the load below run again, and again.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const take = useCallback((next: StallGroupState) => {
    setState(next);
    onChangeRef.current?.(next.group);
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(base, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!live) return;
        if (res.ok && json) take(json as StallGroupState);
      } catch {
        // The box is an extra: a failure to load leaves the form as it was.
      }
    })();
    return () => {
      live = false;
    };
  }, [base, refreshKey, take]);

  /** Send one change; the answer is the whole new state. */
  async function send(
    path: string,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    body?: unknown,
    fallback = 'That didn’t save. Please try again.',
  ): Promise<(StallGroupState & { results?: InviteResult[] }) | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(refusalText(json, fallback));
        return null;
      }
      take(json as StallGroupState);
      return json;
    } catch {
      setError('Network error — please try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (!state || !state.offered) return null;
  const group = state.group;

  return (
    <div
      className="mb-4 rounded-lg border p-3 space-y-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
      aria-label="Stalling group"
    >
      <div>
        <h4 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          Stalling group{group ? `: ${group.name}` : ''}
        </h4>
        {!group && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            Stalling with friends, a barn or a saddle club? Start a group and invite them by email.
            A group&apos;s stalls count together toward its tack stalls, and its leader can book and
            pay for everyone&apos;s.
          </p>
        )}
      </div>

      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}
      {notice && (
        <p className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
          {notice}
        </p>
      )}

      {!group ? (
        state.open ? (
          <StartGroup busy={busy} onStart={(body) => send('', 'POST', body, 'Could not start the group.')} />
        ) : (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Groups can no longer be started online for this show. Ask the show office.
          </p>
        )
      ) : (
        <GroupView
          group={group}
          open={state.open}
          busy={busy}
          send={send}
          setNotice={setNotice}
        />
      )}

      {group && !state.open && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Groups can no longer be changed online. Ask the show office to change yours.
        </p>
      )}
      {group && state.open && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Groups can be changed online {state.closes}.
        </p>
      )}
    </div>
  );
}

type InviteResult = { email: string; status: 'sent' | 'resent' | 'already_member'; email_sent: boolean | null };

type Send = (
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
  fallback?: string,
) => Promise<(StallGroupState & { results?: InviteResult[] }) | null>;

function PaysChoice({ value, onChange }: { value: GroupPays; onChange: (v: GroupPays) => void }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs" style={{ color: 'var(--muted)' }}>
        Who pays for the stalls
      </legend>
      {(['each', 'leader'] as GroupPays[]).map((option) => (
        <label key={option} className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
          <input
            type="radio"
            name="stall-group-pays"
            checked={value === option}
            onChange={() => onChange(option)}
            className="mt-1"
          />
          <span>
            {PAYS_LABEL[option]}
            <span className="block text-xs" style={{ color: 'var(--muted)' }}>
              {option === 'each'
                ? 'Every member books their own stalls here, so each stall is on its own bill.'
                : 'The leader books every stall on their own bill. Members can’t book stalls of their own.'}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function StartGroup({
  busy,
  onStart,
}: {
  busy: boolean;
  onStart: (body: { name: string; notes: string | null; pays: GroupPays }) => Promise<unknown>;
}) {
  const [opened, setOpened] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [pays, setPays] = useState<GroupPays>('each');
  if (!opened) {
    return (
      <button
        type="button"
        className={BUTTON}
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' }}
        onClick={() => setOpened(true)}
      >
        Start a group
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <label className="block text-sm" style={{ color: 'var(--foreground)' }}>
        Group name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="e.g. Smith Barn"
          className="mt-1 w-full border rounded px-3 py-1.5 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <PaysChoice value={pays} onChange={setPays} />
      <label className="block text-sm" style={{ color: 'var(--foreground)' }}>
        Notes for the stalling coordinator <span style={{ color: 'var(--muted)' }}>(optional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Barn preference, who you'd like beside whom"
          className="mt-1 w-full border rounded px-3 py-1.5 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <div className="flex gap-2">
        {/* Not a submit: the box sits inside the sign-up form. */}
        <button
          type="button"
          className={BUTTON}
          disabled={busy || !name.trim()}
          style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--accent)', color: 'white' }}
          onClick={() => onStart({ name: name.trim(), notes: notes.trim() || null, pays })}
        >
          Start group
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
          onClick={() => setOpened(false)}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function GroupView({
  group,
  open,
  busy,
  send,
  setNotice,
}: {
  group: StallGroup;
  open: boolean;
  busy: boolean;
  send: Send;
  setNotice: (text: string | null) => void;
}) {
  const leads = group.you_lead && open;
  const me = group.members.find((m) => m.you);
  const ids = group.members.map((m) => m.exhibitor_id);
  const leaderName = group.leader?.name ?? 'The leader';

  return (
    <div className="space-y-3">
      <div className="text-sm" style={{ color: 'var(--foreground)' }}>
        <p>
          {group.you_lead ? 'You lead this group.' : <>Led by <strong>{leaderName}</strong>.</>}{' '}
          {group.pays === 'leader'
            ? group.you_lead
              ? 'You book and pay for everyone’s stalls — add them below.'
              : `${leaderName} books and pays for the group’s stalls.`
            : 'Each member books and pays for their own stalls.'}
        </p>
        {group.notes && (
          <p className="text-xs mt-1 whitespace-pre-wrap" style={{ color: 'var(--muted)' }}>
            Notes for the stalling coordinator: {group.notes}
          </p>
        )}
      </div>

      {stallsLocked(group) && (
        <p
          className="text-sm rounded border px-3 py-2"
          style={{ backgroundColor: 'var(--warning-bg)', borderColor: 'var(--warning-border)', color: 'var(--warning)' }}
        >
          {leaderName} is booking the stalls for {group.name}, so you don&apos;t book any here. Your
          stalls will be on {leaderName}&apos;s bill.
        </p>
      )}

      <ul className="space-y-2">
        {group.members.map((m, i) => (
          <li
            key={m.exhibitor_id}
            className="rounded border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface)' }}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span style={{ color: 'var(--foreground)' }}>
                <strong>{m.name}</strong>
                {m.you && ' (you)'}
                {m.is_leader && (
                  <span className="ml-2 text-xs rounded px-1.5 py-0.5" style={{ backgroundColor: 'var(--accent-bg, var(--background))', color: 'var(--accent)' }}>
                    Leader
                  </span>
                )}
                {!m.at_show && (
                  <span className="ml-2 text-xs" style={{ color: 'var(--warning)' }}>
                    not signed up for the show yet
                  </span>
                )}
              </span>
              <span className="font-medium" style={{ color: 'var(--foreground)' }}>
                {money(m.stalls_cents)}
              </span>
            </div>
            <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              Horses: {m.horses.length ? m.horses.join(', ') : 'none entered yet'}
            </div>
            <div className="text-xs" style={{ color: 'var(--muted)' }}>
              Stalls:{' '}
              {m.stalls.length
                ? m.stalls.map((s) => `${stallLineText(s)} (${money(s.amount_cents)})`).join('; ')
                : 'none booked'}
            </div>
            {leads && (
              <div className="flex flex-wrap gap-3 mt-1">
                <button
                  type="button"
                  className={SMALL}
                  disabled={busy || i === 0}
                  onClick={() => send('/order', 'PUT', { exhibitor_ids: moveMember(ids, m.exhibitor_id, -1) })}
                  aria-label={`Move ${m.name} up`}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className={SMALL}
                  disabled={busy || i === ids.length - 1}
                  onClick={() => send('/order', 'PUT', { exhibitor_ids: moveMember(ids, m.exhibitor_id, 1) })}
                  aria-label={`Move ${m.name} down`}
                >
                  Move down
                </button>
                {!m.you && (
                  <>
                    <button
                      type="button"
                      className={SMALL}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Make ${m.name} the leader of ${group.name}?`)) {
                          send('/leader', 'PUT', { exhibitor_id: m.exhibitor_id });
                        }
                      }}
                    >
                      Make leader
                    </button>
                    <button
                      type="button"
                      className={SMALL}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Take ${m.name} out of ${group.name}? Their stalls stay booked.`)) {
                          send(`/members/${m.exhibitor_id}`, 'DELETE');
                        }
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className="text-sm flex justify-between" style={{ color: 'var(--foreground)' }}>
        <span>The group&apos;s stalls</span>
        <strong>{money(groupTotalCents(group))}</strong>
      </p>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        Stalls are ordered top to bottom the way the group would like them assigned. The show office
        assigns stalls and does what it can.
      </p>

      {leads && <LeaderTools group={group} busy={busy} send={send} setNotice={setNotice} />}

      {open && me && !(group.you_lead && group.members.length > 1) && (
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          style={{ color: 'var(--error-strong)' }}
          onClick={() => {
            const last = group.members.length === 1;
            const question = last
              ? `You're the only one in ${group.name}. Leaving breaks the group up. Leave?`
              : `Leave ${group.name}? Your stalls stay booked, on whoever's bill they are.`;
            if (window.confirm(question)) send(`/members/${me.exhibitor_id}`, 'DELETE');
          }}
        >
          Leave the group
        </button>
      )}
    </div>
  );
}

function LeaderTools({
  group,
  busy,
  send,
  setNotice,
}: {
  group: StallGroup;
  busy: boolean;
  send: Send;
  setNotice: (text: string | null) => void;
}) {
  const [emails, setEmails] = useState('');
  const [badEmails, setBadEmails] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(group.name);
  const [notes, setNotes] = useState(group.notes ?? '');
  const [pays, setPays] = useState<GroupPays>(group.pays);

  async function invite(addresses: string[]) {
    const answer = await send('/invites', 'POST', { emails: addresses }, 'Could not send those invites.');
    if (!answer?.results) return;
    const invited = answer.results.filter((r) => r.status !== 'already_member');
    const skipped = answer.results.filter((r) => r.status === 'already_member');
    const emailed = invited.filter((r) => r.email_sent === true);
    const unsent = invited.filter((r) => r.email_sent !== true);
    const parts = [];
    if (emailed.length) parts.push(`Invite emailed to ${emailed.map((r) => r.email).join(', ')}.`);
    // The invite is made either way and listed below; only the email failed.
    if (unsent.length) parts.push(`The invite email to ${unsent.map((r) => r.email).join(', ')} didn’t go out — try Send again in a minute.`);
    if (skipped.length) parts.push(`${skipped.map((r) => r.email).join(', ')} ${skipped.length === 1 ? 'is' : 'are'} already in the group.`);
    setNotice(parts.join(' '));
    setEmails('');
  }

  return (
    <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <div>
        <label className="block text-sm" style={{ color: 'var(--foreground)' }}>
          Invite people by email
          <span className="block text-xs" style={{ color: 'var(--muted)' }}>
            One or more addresses. Each gets a link to join; someone new to GaitDesk makes an account
            first.
          </span>
          <textarea
            value={emails}
            onChange={(e) => {
              setEmails(e.target.value);
              setBadEmails([]);
            }}
            rows={2}
            placeholder="kim@example.com, lee@example.com"
            className="mt-1 w-full border rounded px-3 py-1.5 text-sm"
            style={{ borderColor: badEmails.length ? 'var(--error)' : 'var(--border)' }}
          />
        </label>
        {badEmails.length > 0 && (
          <p className="text-xs" role="alert" style={{ color: 'var(--error-strong)' }}>
            Not an email address: {badEmails.join(', ')}
          </p>
        )}
        <button
          type="button"
          className={`${BUTTON} mt-1`}
          disabled={busy || !emails.trim()}
          style={{ borderColor: 'var(--accent)', color: 'var(--accent)', backgroundColor: 'var(--surface)' }}
          onClick={() => {
            const { emails: good, bad } = parseEmails(emails);
            if (bad.length) {
              setBadEmails(bad);
              return;
            }
            if (good.length) invite(good);
          }}
        >
          Send invites
        </button>
      </div>

      {group.invites.length > 0 && (
        <div>
          <p className="text-xs font-semibold" style={{ color: 'var(--foreground)' }}>
            Invited, not joined yet
          </p>
          <ul className="text-sm space-y-1 mt-1">
            {group.invites.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-baseline gap-3">
                <span style={{ color: 'var(--foreground)' }}>{inv.email}</span>
                <button type="button" className={SMALL} disabled={busy} onClick={() => invite([inv.email])}>
                  Send again
                </button>
                <button
                  type="button"
                  className={SMALL}
                  disabled={busy}
                  onClick={() => send(`/invites/${inv.id}`, 'DELETE')}
                >
                  Withdraw
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {editing ? (
        <div className="space-y-2">
          <label className="block text-sm" style={{ color: 'var(--foreground)' }}>
            Group name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              className="mt-1 w-full border rounded px-3 py-1.5 text-sm"
              style={{ borderColor: 'var(--border)' }}
            />
          </label>
          <PaysChoice value={pays} onChange={setPays} />
          <label className="block text-sm" style={{ color: 'var(--foreground)' }}>
            Notes for the stalling coordinator
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              maxLength={2000}
              className="mt-1 w-full border rounded px-3 py-1.5 text-sm"
              style={{ borderColor: 'var(--border)' }}
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className={BUTTON}
              disabled={busy || !name.trim()}
              style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--accent)', color: 'white' }}
              onClick={async () => {
                const saved = await send('', 'PATCH', { name: name.trim(), notes: notes.trim() || null, pays });
                if (saved) setEditing(false);
              }}
            >
              Save group details
            </button>
            <button
              type="button"
              className={BUTTON}
              disabled={busy}
              style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-4">
          <button
            type="button"
            className={SMALL}
            disabled={busy}
            onClick={() => {
              setName(group.name);
              setNotes(group.notes ?? '');
              setPays(group.pays);
              setEditing(true);
            }}
          >
            Edit name, notes or who pays
          </button>
          <button
            type="button"
            className={SMALL}
            disabled={busy}
            style={{ color: 'var(--error-strong)' }}
            onClick={() => {
              if (window.confirm(`Break up ${group.name}? Everyone's stalls stay booked on their own bills.`)) {
                send('', 'DELETE');
              }
            }}
          >
            Break up the group
          </button>
        </div>
      )}
    </div>
  );
}

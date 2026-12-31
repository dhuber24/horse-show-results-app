'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SIGNUP_PAUSED } from '@/lib/registration-window';

/**
 * The exhibitor's own door into a show's futurities.
 *
 * Mirrors `AddClassEntry` on the same screen: one horse picker, one category
 * picker, one **Enter** button, committed on the press — not a batch form with
 * a Submit at the bottom. A futurity entry is priced per class at the category
 * rate, so the horse's futurity classes have to be entered separately in the
 * class list above; this records which program the horse is in and at what
 * rate, which is what the office cannot derive.
 *
 * **The programme is on the show bill; the decision is here.** This card used
 * to reprint everything the show typed into futurity setup — the awards, the
 * rules the classes run under, how the categories work, the refund policy —
 * which pushed the four things somebody actually does on this screen below
 * several screens of text they had already read. All of it is published, in
 * full and as written, in the Futurities section of the show bill, and the
 * link below goes straight to it.
 *
 * What stays is what you cannot choose without: the deadline, the categories
 * with their per-class rates, the office fee, and any late fee that now
 * applies. Those are prices attached to the buttons beside them, not
 * background reading.
 *
 * **Withdrawing scratches the horse's futurity classes too**
 * (`show_registration.withdraw_from_futurity`), so the confirmation names them.
 * And at a show whose office makes every class change (`office_only`) the card
 * is read-only: the office files futurity entries with the classes. A locked show
 * (`paused`) takes no new one and still lets one be withdrawn.
 *
 * A futurity entry is not a nomination — that is the futurity's own
 * eligibility process, outside any show, and GaitDesk never takes one.
 */

export type FuturityTier = {
  id: string;
  name: string;
  description: string | null;
  amount_cents: number;
};

export type FuturityMembership = {
  id: string;
  name: string;
  description: string | null;
  amount_cents: number;
};

export type MyFuturityEntry = {
  id: string;
  horse_id: string | null;
  horse_name: string | null;
  fee_tier_id: string | null;
  fee_tier_name: string | null;
  membership_option_id: string | null;
  membership_option_name: string | null;
  is_member: boolean;
  shown_by_name: string | null;
  entered_at: string;
  /** The futurity classes this horse is in, which withdrawing also scratches. */
  entered_classes?: { class_id: string; class_number: string | null; class_name: string | null }[];
};

export type ExhibitorFuturity = {
  id: string;
  name: string;
  description: string | null;
  entry_deadline: string | null;
  entry_deadline_time: string | null;
  entry_deadline_timezone: string | null;
  late_fee_cents: number;
  office_fee_member_cents: number;
  office_fee_nonmember_cents: number;
  entry_instructions: string | null;
  award_notice: string | null;
  rules_notice: string | null;
  refund_policy: string | null;
  requires_horse_pedigree: boolean;
  is_past_deadline: boolean;
  classes: { class_id: string; class_number: string | null; class_name: string | null }[];
  fee_tiers: FuturityTier[];
  membership_options: FuturityMembership[];
  my_entries: MyFuturityEntry[];
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** A refusal's words. The API answers some refusals with a bare string and
 *  others with `{ code, message }`; rendering the object itself crashes the
 *  card. */
function refusalText(detail: unknown, fallback: string): string {
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object' && 'message' in detail) {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return fallback;
}

function classLabel(c: { class_number: string | null; class_name: string | null }): string {
  return [c.class_number, c.class_name].filter(Boolean).join(' ') || 'a class';
}

function formatDate(value: string | null): string {
  if (!value) return '';
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return value;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "19:00:00" → "7:00 PM". A bare TIME is not something `new Date()` can read,
 *  so the parts are taken directly. */
function formatTime(value: string | null): string {
  if (!value) return '';
  const [h, m] = value.split(':').map(Number);
  if (Number.isNaN(h)) return value;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m ?? 0).padStart(2, '0')} ${suffix}`;
}

function deadlineText(futurity: ExhibitorFuturity): string {
  if (!futurity.entry_deadline) return '';
  const parts = [formatDate(futurity.entry_deadline)];
  if (futurity.entry_deadline_time) {
    parts.push(`by ${formatTime(futurity.entry_deadline_time)}`);
  }
  if (futurity.entry_deadline_timezone) parts.push(futurity.entry_deadline_timezone);
  return parts.join(' ');
}

export default function FuturityEntry({
  showId,
  futurities,
  horses,
  signedUp,
  officeOnly = false,
  paused = false,
}: {
  showId: string;
  futurities: ExhibitorFuturity[];
  horses: { id: string; name: string }[];
  signedUp: boolean;
  /** The show office makes every class change, futurity entries included
   *  (`self_entry_closes = 'office_only'`): show what is filed, change nothing. */
  officeOnly?: boolean;
  /** A locked show, taking nothing new (`signup_paused`). */
  paused?: boolean;
}) {
  if (futurities.length === 0) return null;

  // No heading of its own: this is a step of the registration wizard now, and
  // the collapsible box around it carries the title, the step number and the
  // summary line.
  return (
    <div className="space-y-3">
      {futurities.map((futurity) => (
        <FuturityCard
          key={futurity.id}
          showId={showId}
          futurity={futurity}
          horses={horses}
          signedUp={signedUp}
          officeOnly={officeOnly}
          paused={paused}
        />
      ))}
    </div>
  );
}

/**
 * What the futurity step's header says while it is shut.
 *
 * Collapsed, this line is the only thing on screen saying whether the
 * exhibitor is in a futurity — and a futurity is the one part of registration
 * that expires, so it also has to carry the deadline.
 */
export function futuritySummary(futurities: ExhibitorFuturity[]): string {
  const entered = futurities.reduce((n, f) => n + f.my_entries.length, 0);
  const parts: string[] = [
    entered === 0
      ? `${futurities.length} futurit${futurities.length === 1 ? 'y' : 'ies'} at this show — none entered`
      : `${entered} horse${entered === 1 ? '' : 's'} entered`,
  ];
  const open = futurities.filter((f) => !f.is_past_deadline && f.entry_deadline);
  if (entered === 0 && open.length === 1) {
    parts.push(`entries close ${deadlineText(open[0])}`);
  } else if (futurities.every((f) => f.is_past_deadline)) {
    parts.push('past the entry deadline');
  }
  return parts.join(' · ');
}

function FuturityCard({
  showId,
  futurity,
  horses,
  signedUp,
  officeOnly,
  paused,
}: {
  showId: string;
  futurity: ExhibitorFuturity;
  horses: { id: string; name: string }[];
  signedUp: boolean;
  officeOnly: boolean;
  paused: boolean;
}) {
  const router = useRouter();
  const [horseId, setHorseId] = useState('');
  const [tierId, setTierId] = useState(futurity.fee_tiers[0]?.id ?? '');
  const [membershipId, setMembershipId] = useState('');
  const [isMember, setIsMember] = useState(false);
  const [shownBy, setShownBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const enteredHorseIds = new Set(futurity.my_entries.map((e) => e.horse_id));
  const available = horses.filter((h) => !enteredHorseIds.has(h.id));
  const deadline = deadlineText(futurity);

  async function enter() {
    setError(null);
    if (!horseId) {
      setError('Pick a horse.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/shows/${showId}/register/futurities`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          futurity_id: futurity.id,
          horse_id: horseId,
          fee_tier_id: tierId || null,
          membership_option_id: membershipId || null,
          is_member: isMember,
          shown_by_name: shownBy.trim() || null,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(
          j?.detail === 'SHOW_SIGNUP_REQUIRED'
            ? 'Complete your show sign-up first.'
            : refusalText(j?.detail, 'Could not enter the futurity.'),
        );
        return;
      }
      setHorseId('');
      setShownBy('');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(entryId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/shows/${showId}/register/futurities/${entryId}`, {
        method: 'DELETE',
      });
      if (!res.ok && res.status !== 204) {
        const j = await res.json().catch(() => null);
        setError(refusalText(j?.detail, 'Could not withdraw.'));
        return;
      }
      setConfirming(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="rounded-lg border p-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium" style={{ color: 'var(--foreground)' }}>
          {futurity.name}
        </span>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {futurity.classes.length} classes
          {deadline && ` · entries close ${deadline}`}
        </span>
      </div>

      {futurity.description && (
        <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
          {futurity.description}
        </p>
      )}

      {futurity.is_past_deadline && futurity.late_fee_cents > 0 && (
        <p className="text-xs mt-1" style={{ color: 'var(--warning)' }}>
          Past the deadline — {money(futurity.late_fee_cents)} late fee per class.
        </p>
      )}

      {futurity.my_entries.length > 0 && (
        <ul className="mt-2 space-y-1">
          {futurity.my_entries.map((entry) => (
            <li
              key={entry.id}
              className="text-sm flex flex-wrap items-center gap-2"
              style={{ color: 'var(--foreground)' }}
            >
              <span>{entry.horse_name}</span>
              {entry.fee_tier_name && (
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  {entry.fee_tier_name}
                </span>
              )}
              {entry.shown_by_name && (
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  shown by {entry.shown_by_name}
                </span>
              )}
              {entry.membership_option_name && (
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  + {entry.membership_option_name}
                </span>
              )}
              {signedUp &&
                !officeOnly &&
                (confirming === entry.id ? (
                  <span className="flex flex-wrap items-center gap-2">
                    {entry.entered_classes && entry.entered_classes.length > 0 && (
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>
                        Also scratches {entry.horse_name ?? 'this horse'} from{' '}
                        {entry.entered_classes.map(classLabel).join(', ')}.
                      </span>
                    )}
                    <button
                      onClick={() => withdraw(entry.id)}
                      disabled={busy}
                      className="text-xs text-red-600 hover:underline disabled:opacity-50"
                    >
                      Yes, withdraw
                    </button>
                    <button
                      onClick={() => setConfirming(null)}
                      disabled={busy}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--muted)' }}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirming(entry.id)}
                    className="text-xs text-red-600 hover:underline"
                  >
                    Withdraw
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p className="text-xs mt-2" style={{ color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}

      {!signedUp ? (
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          Sign up for stalls first.
        </p>
      ) : officeOnly ? (
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          At this show the show office enters futurity classes and files the futurity entry with
          them. Send them a message with the horse and its category.
        </p>
      ) : paused ? (
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          {SIGNUP_PAUSED}
        </p>
      ) : futurity.fee_tiers.length === 0 ? (
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          Categories not published yet — check with the show office.
        </p>
      ) : available.length === 0 ? (
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          {horses.length === 0
            ? 'Add a horse to your profile to enter.'
            : 'All your horses are already entered.'}
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
                Horse
              </span>
              <select
                value={horseId}
                onChange={(e) => setHorseId(e.target.value)}
                className="border rounded px-2 py-1.5 text-sm"
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="">— pick —</option>
                {available.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
                Category
              </span>
              <select
                value={tierId}
                onChange={(e) => setTierId(e.target.value)}
                className="border rounded px-2 py-1.5 text-sm"
                style={{ borderColor: 'var(--border)' }}
              >
                {futurity.fee_tiers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {money(t.amount_cents)}/class
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
                Exhibitor, if not you
              </span>
              <input
                value={shownBy}
                onChange={(e) => setShownBy(e.target.value)}
                placeholder="optional"
                className="border rounded px-2 py-1.5 text-sm"
                style={{ borderColor: 'var(--border)' }}
              />
            </label>

            {futurity.membership_options.length > 0 && (
              <label className="block">
                <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
                  Join the club (optional)
                </span>
                {/* Shut off for somebody who has just said they already hold a
                    card — there is nothing to sell them, and a membership
                    charge appearing on the bill of a member is the kind of
                    line that gets disputed at the desk.

                    This is not the office fee. `is_member` picks between the
                    member and non-member office fees and this sells a card;
                    somebody joining on the day legitimately pays the
                    non-member office fee *and* the membership, which is what
                    the paper form charges them. Wiring the two together would
                    quietly discount every new member — see Claude.md. */}
                <select
                  value={isMember ? '' : membershipId}
                  onChange={(e) => setMembershipId(e.target.value)}
                  disabled={isMember}
                  title={
                    isMember
                      ? 'You have said you already hold a membership, so there is nothing to buy'
                      : undefined
                  }
                  className="border rounded px-2 py-1.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <option value="">— no thanks —</option>
                  {futurity.membership_options.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} — {money(m.amount_cents)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label
              className="flex items-center gap-1.5 pb-2 text-xs"
              style={{ color: 'var(--foreground)' }}
              title={`The office fee is ${money(futurity.office_fee_member_cents)} for members and ${money(futurity.office_fee_nonmember_cents)} otherwise. Buying a membership above does not make you a member for this weekend's fee.`}
            >
              <input
                type="checkbox"
                checked={isMember}
                onChange={(e) => {
                  setIsMember(e.target.checked);
                  // Ticked, the picker is shut off — so anything already
                  // chosen in it has to go, or the request would still carry a
                  // membership the screen has stopped showing.
                  if (e.target.checked) setMembershipId('');
                }}
              />
              I already hold a club membership
            </label>

            <button
              onClick={enter}
              disabled={busy}
              className="px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50"
              style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
            >
              {busy ? 'Entering…' : 'Enter futurity'}
            </button>
          </div>

          <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
            Office fee per horse: {money(futurity.office_fee_member_cents)} member /{' '}
            {money(futurity.office_fee_nonmember_cents)} non-member.
            {futurity.requires_horse_pedigree &&
              ' Date of birth, sire and dam required — add them on the horse’s profile.'}
          </p>
        </>
      )}

      {/* Where the programme lives. Kept as one line rather than reprinted,
          because the awards, the rules, the category definitions and the refund
          policy are all published in full on the show bill — and reprinting
          them here buried the four controls somebody came to this screen to
          use. */}
      <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
        <Link
          href={`/shows/${showId}/showbill#futurities`}
          className="font-medium hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          Full futurity programme — awards, rules, categories and refunds →
        </Link>
      </p>
    </div>
  );
}

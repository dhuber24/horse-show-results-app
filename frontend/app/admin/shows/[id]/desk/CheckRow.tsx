'use client';

import { deskJointText, type JointPerson } from '@/lib/horse-relationships';
import { eligibilityName } from '@/lib/membership-cards';
import { rowFrame, ToDo } from './NeedsAction';

export type VerificationKind =
  | 'horse_age'
  | 'horse_registration'
  | 'exhibitor_membership'
  | 'horse_health_document';
export type VerificationStatus = 'verified' | 'stale' | 'unverified' | 'not_on_file';

/** The rider card on a membership, as the office reads it (migration 233). */
export interface CheckCard {
  name: string;
  /** The day it runs out, null where nobody has said or it is for life. */
  ends_on: string | null;
  is_life: boolean;
  /** Whether that is before the show's last day: shown, never a flag. */
  ended: boolean | null;
}

export interface VerificationCheck {
  kind: VerificationKind;
  status: VerificationStatus;
  current_value: string | null;
  /** When the membership lapses, where one is recorded (migration 117). */
  expires_at: string | null;
  /**
   * Whether it has lapsed by the last day of the show — null when there is no
   * expiry on file, because "we don't know" and "it's current" are different
   * answers. Reported beside `status`, never folded into it: `status` is about
   * whether anybody inspected the card, this is about whether the card is good.
   */
  lapsed: boolean | null;
  association_id: string | null;
  association_code: string | null;
  association_name: string | null;
  /**
   * What type of base membership it is, and the rider card on it, which runs
   * out on a day of its own (migration 233): the office needs to know an
   * Amateur from an Amateur Walk-Trot. Not what is signed off.
   */
  membership_type?: string | null;
  rider_card?: CheckCard | null;
  /** The association's own name for that card (migration 245): Skill Level
   *  (AQHA), Rider Card (APHA). */
  eligibility_name?: string | null;
  /** A life membership (migration 232): no date, and never lapsed. */
  is_life?: boolean;
  /** On somebody else's membership (migration 246), whose number and card this
   *  is, and the people at this show on the same one. */
  is_joint?: boolean;
  joint_people?: JointPerson[];
  verification_id: string | null;
  verified_value: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  note: string | null;
}

export const STATUS_PILL: Record<VerificationStatus, { label: string; bg: string; text: string }> = {
  verified: { label: '✓ Verified', bg: 'var(--success-border)', text: 'var(--success-strong)' },
  stale: { label: '⚠ Changed since', bg: 'var(--warning-bg)', text: 'var(--warning)' },
  unverified: { label: '○ Not checked', bg: 'var(--bg-subtle)', text: 'var(--accent)' },
  not_on_file: { label: '— Nothing on file', bg: 'var(--border-subtle)', text: 'var(--text-deep)' },
};

/** What staff are told to physically pick up and read. */
const WHAT_TO_INSPECT: Record<VerificationKind, string> = {
  horse_age: 'the foaling date printed on the registration papers',
  horse_registration: 'the registration number on the papers',
  exhibitor_membership: 'the membership card',
  // Health documents have their own row; this entry keeps the record total.
  horse_health_document: 'the document',
};

/** Said in the red row when there is nothing on file to check — what has to
 *  happen before the sign-off can be given at all. */
const MISSING_HINT: Record<VerificationKind, string> = {
  horse_age: 'No foaling date on the horse record — add it from the papers before verifying.',
  horse_registration:
    'No registration number on file for this association — it has to be added to the horse before it can be checked.',
  exhibitor_membership:
    'No membership on file for this association — it has to be added to their registration before it can be checked.',
  horse_health_document: 'Nothing on file.',
};

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** A date-only value (an expiry), read as a plain day rather than an instant. */
function formatDay(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

/** A rider card's date, judged against the show's last day. */
function cardUntil(card: CheckCard): string {
  if (card.is_life) return 'for life';
  if (!card.ends_on) return 'no expiry given';
  return card.ended
    ? `ended ${formatDay(card.ends_on)}, before the show ends`
    : `through ${formatDay(card.ends_on)}`;
}

export default function CheckRow({
  label,
  check,
  busy,
  onVerify,
  onUndo,
}: {
  label: string;
  check: VerificationCheck;
  busy: boolean;
  onVerify: () => void;
  onUndo: () => void;
}) {
  const pill = STATUS_PILL[check.status];
  const card = check.rider_card;
  const joint = deskJointText(check);
  const canVerify = check.status !== 'not_on_file';
  // Everything short of verified is in the outstanding count, so everything
  // short of verified is outlined: the badge and the red boxes agree.
  const frame = rowFrame(check.status !== 'verified');

  return (
    <div className={`flex items-start justify-between gap-3 ${frame.className}`} style={frame.style}>
      <div className="min-w-0">
        <div className="text-sm" style={{ color: 'var(--foreground)' }}>
          <span className="font-medium">{label}</span>
          {check.current_value && (
            <span className="ml-2 font-mono text-xs" style={{ color: 'var(--text-deep)' }}>
              {check.current_value}
            </span>
          )}
          {check.membership_type && (
            <span className="ml-2 text-xs" style={{ color: 'var(--foreground)' }}>
              {check.membership_type}
            </span>
          )}
        </div>

        {/* A stale check is the one case where the two values differ, and seeing
            both is the whole point — staff need to know what changed under a
            sign-off they already gave. */}
        {check.status === 'stale' && (
          <>
            <p className="text-xs mt-0.5" style={{ color: 'var(--warning)' }}>
              Signed off against <span className="font-mono">{check.verified_value}</span>
              {check.verified_by_name ? ` by ${check.verified_by_name}` : ''} — the record has
              changed since.
            </p>
            <ToDo>Check {WHAT_TO_INSPECT[check.kind]} again, then press Re-verify.</ToDo>
          </>
        )}

        {check.status === 'unverified' && (
          <ToDo>Check {WHAT_TO_INSPECT[check.kind]}, then press I inspected it.</ToDo>
        )}

        {check.status === 'verified' && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }} suppressHydrationWarning>
            {check.verified_by_name ?? 'Staff'}
            {check.verified_at ? ` · ${formatWhen(check.verified_at)}` : ''}
            {check.note ? ` · ${check.note}` : ''}
          </p>
        )}

        {check.status === 'not_on_file' && <ToDo>{MISSING_HINT[check.kind]}</ToDo>}

        {/* Whether the card is still good is a separate question from whether
            anybody has looked at it, so it reads as its own line. Judged against
            the last day of the show, not today — a card that lapses on the
            Saturday is exactly what the desk is here to catch. */}
        {check.lapsed === true && (
          <p className="text-xs mt-0.5 font-medium" style={{ color: 'var(--error)' }} suppressHydrationWarning>
            Membership lapsed {formatDay(check.expires_at!)}, before the show ends.
          </p>
        )}
        {check.lapsed === false && check.expires_at && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }} suppressHydrationWarning>
            Membership current through {formatDay(check.expires_at)}.
          </p>
        )}
        {check.kind === 'exhibitor_membership' && check.is_life && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            Life membership, no expiry.
          </p>
        )}
        {check.kind === 'exhibitor_membership' && check.current_value && !check.expires_at && !check.is_life && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            No membership expiry on file — standing unknown.
          </p>
        )}

        {joint && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--foreground)' }}>{joint}</p>
        )}

        {/* The rider card, with its own date (migration 233): it can end while
            its membership runs on. One that ended reads muted. It is the
            office's to act on, not a flag. */}
        {card && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }} suppressHydrationWarning>
            <span className="font-medium" style={{ color: card.ended ? 'var(--muted)' : 'var(--foreground)' }}>
              {eligibilityName(check)}: {card.name}
            </span>
            {' — '}{cardUntil(card)}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span
          className="text-xs font-medium px-2 py-1 rounded-full whitespace-nowrap"
          style={{ backgroundColor: pill.bg, color: pill.text }}
        >
          {pill.label}
        </span>

        {check.status === 'verified' ? (
          <button
            type="button"
            onClick={onUndo}
            disabled={busy}
            title="Remove this sign-off — use when it was recorded against the wrong row"
            className="text-xs hover:underline disabled:opacity-50"
            style={{ color: 'var(--muted)' }}
          >
            Undo
          </button>
        ) : (
          <button
            type="button"
            onClick={onVerify}
            disabled={busy || !canVerify}
            title={
              canVerify
                ? `Records that you have physically inspected ${WHAT_TO_INSPECT[check.kind]}`
                : MISSING_HINT[check.kind]
            }
            className="text-xs font-medium px-2.5 py-1 rounded text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {check.status === 'stale' ? 'Re-verify' : 'I inspected it'}
          </button>
        )}
      </div>
    </div>
  );
}

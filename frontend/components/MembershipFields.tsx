'use client';

import { useRef, type ReactNode } from 'react';
import ToggleSwitch from '@/components/ToggleSwitch';
import {
  MAX_MEMBER_NUMBER_LENGTH,
  membershipHint,
  type AssociationCard,
  type MembershipTerm,
} from '@/lib/membership-cards';

/** A base membership's type, number and dates, as the boxes hold them. */
export interface MembershipDraft {
  membership_type_id: string;
  member_number: string;
  expires_at: string;
  is_life: boolean;
  /** On somebody else's membership (migration 246): the number is theirs. */
  is_joint: boolean;
  /** Their own, with others on it (migration 247). Never with `is_joint`. */
  is_joint_primary: boolean;
}

/** What is the holder's own to give, blank. */
const BLANK_OWN = { member_number: '', membership_type_id: '', expires_at: '', is_life: false };

/**
 * The base membership itself: its type, its number, and when it runs out
 * (migrations 232, 233). The rider card on it has a date of its own
 * (`RiderCardFields`).
 *
 * WSCA, MNSPHC and the saddle clubs give their members no number, so theirs may
 * be left blank (`numbered`).
 *
 * A joint membership has two sides (migrations 246, 247), told apart by the
 * Primary Member switch. The primary member's is their own, so it takes a
 * number and a date like any other, with a club too. Anybody else gives the
 * holder's number and nothing more, and the caller asks the holder instead of
 * saving (`JointRequestAction`). Offered only where the association numbers its
 * members, since the number is the tie.
 *
 * A life membership has no date, so ticking Life takes the date box's place.
 * Any type may be a life one: nothing checks a type against Life (the owner,
 * 2026-12-22).
 */
export default function MembershipFields({
  id,
  code,
  types,
  term,
  numbered,
  required,
  offerLife,
  draft,
  onChange,
  small = false,
  actions,
}: {
  id: string;
  code: string;
  /** The types of membership the association sells; empty where it has no list. */
  types: readonly AssociationCard[];
  term?: MembershipTerm | null;
  /** Whether the association gives its members a number, which it then needs. */
  numbered: boolean;
  /** Whether it needs a date or Life: a breed body's does. */
  required: boolean;
  offerLife: boolean;
  draft: MembershipDraft;
  onChange: (next: MembershipDraft) => void;
  small?: boolean;
  /** The buttons that go with the boxes, on their line rather than the hint's. */
  actions?: ReactNode;
}) {
  // About the date, so not beside a box that Life has switched off.
  const theirs = draft.is_joint;
  const joint = theirs || draft.is_joint_primary;
  const hint = draft.is_life || theirs ? null : membershipHint(code, term);
  const dated = !theirs && (required || draft.is_joint_primary);
  const missing = dated && !draft.expires_at && !draft.is_life;
  const box = small ? 'w-full border rounded px-2 py-1 text-xs' : 'w-full border rounded px-3 py-2 text-sm';

  // Whose number it is changes with the switches, so what they typed as their
  // own is put aside, never left standing as the holder's, and put back.
  const mine = useRef(BLANK_OWN);
  const somebodyElses = () => {
    const { member_number, membership_type_id, expires_at, is_life } = draft;
    mine.current = { member_number, membership_type_id, expires_at, is_life };
    onChange({ ...draft, ...BLANK_OWN, is_joint: true, is_joint_primary: false });
  };
  const own = (primary: boolean) =>
    onChange({ ...draft, ...(theirs ? mine.current : {}), is_joint: false, is_joint_primary: primary });

  return (
    <div className="flex-1 min-w-[200px] space-y-1">
      {numbered && (
        <div className="space-y-2 pb-2">
          <div>
            <ToggleSwitch on={joint} onToggle={() => (joint ? own(false) : somebodyElses())} label="Joint Membership" />
            {!joint && (
              <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
                {`Turn on if you share one ${code} membership with somebody.`}
              </p>
            )}
          </div>
          {joint && (
            <div>
              <ToggleSwitch
                on={draft.is_joint_primary}
                onToggle={() => (draft.is_joint_primary ? somebodyElses() : own(true))}
                label="Primary Member"
              />
              <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
                {draft.is_joint_primary
                  ? `The ${code} membership is yours. Enter your own number and its expiration date.`
                  : `Turn on if the ${code} membership is yours. If not, enter the primary member’s number.`}
              </p>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-end">
        {types.length > 0 && !theirs && (
          <div className="flex-1 min-w-[140px]">
            <label htmlFor={`${id}-type`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
              Membership type (optional)
            </label>
            <select
              id={`${id}-type`}
              value={draft.membership_type_id}
              onChange={(e) => onChange({ ...draft, membership_type_id: e.target.value })}
              className={box}
              style={{ borderColor: 'var(--border)' }}
            >
              <option value="">Not given</option>
              {types.map((row) => (
                <option key={row.id} value={row.id}>{row.name}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex-1 min-w-[120px]">
          <label htmlFor={`${id}-number`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
            {theirs ? 'Primary member’s membership ID' : 'Membership ID'}{numbered ? ' *' : ' (optional)'}
          </label>
          <input
            id={`${id}-number`}
            value={draft.member_number}
            maxLength={MAX_MEMBER_NUMBER_LENGTH}
            placeholder={numbered ? undefined : 'If you have one'}
            onChange={(e) => onChange({ ...draft, member_number: e.target.value })}
            className={box}
            style={{ borderColor: 'var(--border)' }}
            title={numbered ? undefined : `${code} gives its members no number, so this can stay blank`}
          />
        </div>
        {!theirs && (
          <div className="min-w-[140px]">
            <label htmlFor={`${id}-expiry`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
              Membership expires{dated ? ' *' : ' (optional)'}
            </label>
            <input
              id={`${id}-expiry`}
              type="date"
              value={draft.is_life ? '' : draft.expires_at}
              required={dated && !draft.is_life}
              disabled={draft.is_life}
              onChange={(e) => onChange({ ...draft, expires_at: e.target.value })}
              className={`${box} disabled:opacity-60`}
              style={{ borderColor: missing ? 'var(--error)' : 'var(--border)' }}
              title={draft.is_life
                ? 'A life membership has no expiry date'
                : dated
                  ? draft.is_joint_primary && !required
                    ? 'Required: the primary member’s date covers everybody on the membership'
                    : `Required: the ${code} membership has to be current on the day of the show`
                  : undefined}
            />
          </div>
        )}
        {offerLife && !theirs && (
          <label
            className={`flex items-center gap-1.5 ${small ? 'text-xs pb-1.5' : 'text-sm pb-2'}`}
            style={{ color: 'var(--foreground)' }}
          >
            <input
              type="checkbox"
              checked={draft.is_life}
              onChange={(e) => onChange({ ...draft, is_life: e.target.checked })}
            />
            Life
          </label>
        )}
        {actions && <div className="flex items-end gap-2">{actions}</div>}
      </div>
      {hint && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>{hint}</p>
      )}
    </div>
  );
}

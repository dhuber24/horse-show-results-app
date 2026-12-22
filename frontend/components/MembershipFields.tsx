'use client';

import type { ReactNode } from 'react';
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
}

/**
 * The base membership itself: its type, its number, and when it runs out
 * (migrations 232, 233). The rider card on it has a date of its own
 * (`RiderCardFields`).
 *
 * WSCA, MNSPHC and the saddle clubs give their members no number, so theirs may
 * be left blank (`numbered`).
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
  const hint = draft.is_life ? null : membershipHint(code, term);
  const missing = required && !draft.expires_at && !draft.is_life;
  const box = small ? 'w-full border rounded px-2 py-1 text-xs' : 'w-full border rounded px-3 py-2 text-sm';

  return (
    <div className="flex-1 min-w-[200px] space-y-1">
      <div className="flex flex-wrap gap-2 items-end">
        {types.length > 0 && (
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
            Membership ID{numbered ? ' *' : ' (optional)'}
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
        <div className="min-w-[140px]">
          <label htmlFor={`${id}-expiry`} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>
            Membership expires{required ? ' *' : ' (optional)'}
          </label>
          <input
            id={`${id}-expiry`}
            type="date"
            value={draft.is_life ? '' : draft.expires_at}
            required={required && !draft.is_life}
            disabled={draft.is_life}
            onChange={(e) => onChange({ ...draft, expires_at: e.target.value })}
            className={`${box} disabled:opacity-60`}
            style={{ borderColor: missing ? 'var(--error)' : 'var(--border)' }}
            title={draft.is_life
              ? 'A life membership has no expiry date'
              : required
                ? `Required: the ${code} membership has to be current on the day of the show`
                : undefined}
          />
        </div>
        {offerLife && (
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

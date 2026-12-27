'use client';

import type { ReactNode } from 'react';
import {
  cardDateAsk,
  cardHint,
  cardYearChoices,
  formatDay,
  groupCards,
  MAX_CARD_NAME_LENGTH,
  pickCard,
  withMembershipText,
  type AssociationCard,
  type CardDraft,
  type MembershipDates,
} from '@/lib/membership-cards';
import { listOf } from '@/lib/stall-periods';

/**
 * The rider card on a membership: which it is, and when it runs out (migration
 * 233), under the association's own name for it — AQHA's Skill Level, APHA's
 * Rider Card (245).
 *
 * Picked from the association's own list where it has one, so a card that is
 * given is the exact one (an Amateur Walk-Trot, not an Amateur), and typed
 * where it has none. The date is asked the way the association's rule has it
 * (`cardDateAsk`): the year of a card that ends December 31, whether a card
 * that goes with the membership has a date of its own, or a plain date.
 *
 * Shared by the add form and a membership already on file, so the card is asked
 * for one way in both.
 */
export default function RiderCardFields({
  id,
  called,
  classLevels = [],
  listed,
  membership,
  draft,
  heldUntil,
  today,
  onChange,
  small = false,
  actions,
}: {
  /** What the boxes' ids start with: several of these can be on one page. */
  id: string;
  /** The association's own name for a card (`eligibilityName`). */
  called: string;
  /** The levels its classes ask instead (AQHA's), which are not given here. */
  classLevels?: string[];
  /** The association's rider cards; empty where its members type theirs. */
  listed: readonly AssociationCard[];
  /** The membership's own dates, which a card may go with. */
  membership: MembershipDates;
  draft: CardDraft;
  /** The date a card on file already has, kept among the choices. */
  heldUntil?: string | null;
  today: Date;
  onChange: (next: CardDraft) => void;
  /** The size of the boxes on a membership already on file. */
  small?: boolean;
  /** The buttons that go with the boxes, on their line rather than the hint's. */
  actions?: ReactNode;
}) {
  const picked = listed.find((card) => card.id === draft.card_id) ?? null;
  const ask = cardDateAsk(picked, membership.is_life);
  const hint = cardHint(picked, membership.is_life);
  // A listed card's date is asked once the card is: which question it is
  // depends on the card.
  const asksDate = listed.length === 0 || !!picked;
  const box = small ? 'w-full border rounded px-2 py-1 text-xs' : 'w-full border rounded px-3 py-2 text-sm';
  const label = 'text-xs block mb-1';

  const dateBox = (
    <input
      id={`${id}-date`}
      type="date"
      aria-label={ask === 'membership' ? `The ${called}’s own date` : undefined}
      value={draft.expires_at}
      onChange={(e) => onChange({ ...draft, expires_at: e.target.value })}
      className={box}
      style={{ borderColor: 'var(--border)' }}
    />
  );

  return (
    <div className="flex-1 min-w-[200px] space-y-1">
      <div className="flex flex-wrap gap-2 items-end">
        <div className="flex-1 min-w-[160px]">
          <label htmlFor={`${id}-card`} className={label} style={{ color: 'var(--muted)' }}>
            {called} (optional)
          </label>
          {listed.length > 0 ? (
            <select
              id={`${id}-card`}
              value={draft.card_id}
              onChange={(e) =>
                onChange(pickCard(listed.find((card) => card.id === e.target.value) ?? null, today))
              }
              className={box}
              style={{ borderColor: 'var(--border)' }}
            >
              <option value="">None</option>
              {groupCards(listed).map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.cards.map((card) => (
                    <option key={card.id} value={card.id}>{card.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <input
              id={`${id}-card`}
              value={draft.card_name}
              maxLength={MAX_CARD_NAME_LENGTH}
              placeholder="e.g. Amateur"
              onChange={(e) => onChange({ ...draft, card_name: e.target.value })}
              className={box}
              style={{ borderColor: 'var(--border)' }}
            />
          )}
        </div>

        {asksDate && (
          <div className="min-w-[140px]">
            <label
              htmlFor={ask === 'date' ? `${id}-date` : `${id}-ends`}
              className={label}
              style={{ color: 'var(--muted)' }}
            >
              {called} expires
            </label>
            {ask === 'year' && (
              <select
                id={`${id}-ends`}
                value={draft.expires_at}
                onChange={(e) => onChange({ ...draft, expires_at: e.target.value })}
                className={box}
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="">Not given</option>
                {cardYearChoices(today, heldUntil).map((day) => (
                  <option key={day} value={day}>{formatDay(day)}</option>
                ))}
              </select>
            )}
            {ask === 'membership' && (
              <select
                id={`${id}-ends`}
                value={draft.own ? 'own' : 'with'}
                onChange={(e) => onChange({ ...draft, own: e.target.value === 'own', expires_at: '' })}
                className={box}
                style={{ borderColor: 'var(--border)' }}
              >
                <option value="with">{withMembershipText(membership)}</option>
                <option value="own">On its own date…</option>
              </select>
            )}
            {ask === 'date' && dateBox}
          </div>
        )}
        {ask === 'membership' && draft.own && <div className="min-w-[140px]">{dateBox}</div>}
        {actions && <div className="flex items-end gap-2">{actions}</div>}
      </div>
      {hint && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>{hint}</p>
      )}
      {classLevels.length > 0 && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          {listOf(classLevels)} are answered class by class, not here.
        </p>
      )}
    </div>
  );
}

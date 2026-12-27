'use client';

import { useState } from 'react';
import RiderCardFields from '@/components/RiderCardFields';
import {
  BLANK_CARD,
  cardBody,
  draftOf,
  heldCardText,
  isDateAlone,
  type AssociationCard,
  type CardDraft,
  type HeldCard,
  type MembershipDates,
  type RiderCardBody,
  type Standing,
} from '@/lib/membership-cards';
import { listOf } from '@/lib/stall-periods';

/**
 * The rider card on a membership already on file (migration 233), with the day
 * it runs out, which is not when the membership does. A rider holds one with an
 * association at a time, so picking another puts it in this one's place, and
 * *None* takes it off. It goes by the association's own name (245).
 *
 * None is an ordinary answer, not a gap: many shows ask for no card. One that
 * has ended reads as expired, so its rider sees it is time to renew, and stays
 * on file until they change it. Where the association's classes ask its levels
 * instead (AQHA's), the line says so, or a rider who answered class by class
 * would read that they had given nothing.
 */
export default function RiderCard({
  id,
  code,
  called,
  classLevels = [],
  held,
  listed,
  membership,
  today,
  colors,
  onSave,
}: {
  id: string;
  /** The association's code, which tells one membership's button from another's
   *  for a screen reader. */
  code: string;
  /** Its own name for a card (`eligibilityName`). */
  called: string;
  /** The levels its classes ask instead (AQHA's). */
  classLevels?: string[];
  held: HeldCard | null;
  /** The association's rider cards; empty where its members type theirs. */
  listed: readonly AssociationCard[];
  membership: MembershipDates;
  today: Date;
  /** The color each standing reads in, as the membership's own line does. */
  colors: Record<Standing, string>;
  /** Write the card, or null to take it off; answers what went wrong, or null. */
  onSave: (card: RiderCardBody | null) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CardDraft>(BLANK_CARD);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setDraft(draftOf(held, listed.length > 0));
    setEditing(true);
  };
  const close = () => {
    setEditing(false);
    setError(null);
  };

  const save = async () => {
    // With a card on file, clearing its name is taking it off, date and all.
    if (!held && isDateAlone(draft)) {
      setError(`Say which ${called} that date is for.`);
      return;
    }
    setSaving(true);
    setError(null);
    const picked = listed.find((card) => card.id === draft.card_id);
    const problem = await onSave(cardBody(draft, picked, membership.is_life));
    setSaving(false);
    if (problem) setError(problem);
    else close();
  };

  if (!editing) {
    const read = held && heldCardText(held, today);
    return (
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
        {held && read ? (
          <span>
            <span className="font-medium" style={{ color: 'var(--foreground)' }}>{called}: {held.name}</span>
            <span style={{ color: colors[read.standing] }}>{' · '}{read.text}</span>
          </span>
        ) : (
          <span style={{ color: 'var(--muted)' }}>
            {classLevels.length > 0
              ? `No ${called} picked here. ${listOf(classLevels)} are answered class by class.`
              : `No ${called} given`}
          </span>
        )}
        <button
          type="button"
          onClick={open}
          className="font-medium hover:underline"
          style={{ color: 'var(--accent)' }}
          aria-label={held ? `Change the ${code} ${called}` : `Add ${called} to the ${code} membership`}
          title={held
            ? 'Renew it, change it for another, or take it off'
            : `Say which ${code} ${called} you hold, if any, and when it expires`}
        >
          {held ? 'Change' : `+ Add ${called}`}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <RiderCardFields
        id={id}
        called={called}
        classLevels={classLevels}
        listed={listed}
        membership={membership}
        draft={draft}
        heldUntil={held?.expires_at}
        today={today}
        onChange={setDraft}
        small
        actions={
          <>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              title={saving ? `Saving the ${called}` : undefined}
              className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
              style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={close}
              className="px-3 py-1.5 rounded text-xs border"
              style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
            >
              Cancel
            </button>
          </>
        }
      />
      {error && <p className="text-xs" style={{ color: 'var(--error)' }}>{error}</p>}
    </div>
  );
}

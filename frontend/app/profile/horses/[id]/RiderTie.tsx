'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import { sharedText } from '@/lib/horse-relationships';
import { RELATIONSHIP_OPTION_GROUPS } from '@/lib/relationship-options';

export interface HorseRider {
  exhibitor_id: string;
  full_name: string;
  /** Owns the horse with its owner, and how they are related to that owner
   *  (migration 246), as the owner says. */
  is_co_owner?: boolean;
  relationship_to_owner?: string | null;
  /** The associations they share one membership with the owner in. */
  joint_codes?: string[];
}

type TieChange = Pick<HorseRider, 'is_co_owner' | 'relationship_to_owner'>;

/** Every relationship but "Self", which is the owner's own. */
const GROUPS = RELATIONSHIP_OPTION_GROUPS.map((group) => ({
  label: group.label,
  options: (group.options as readonly string[]).filter((option) => option !== 'Self'),
}));

/**
 * How a rider stands to the horse and its owner: the owner ticks that they own
 * it together and says how they are related, each saved as it is changed. It is
 * a record for the owner, the rider and a show office. It gives a co-owner no
 * access to the horse's page, and refuses nobody a class.
 */
export default function RiderTie({
  horseId,
  rider,
  editable,
  onSaved,
}: {
  horseId: string;
  rider: HorseRider;
  editable: boolean;
  onSaved: (rider: HorseRider) => void;
}) {
  // What was just picked, shown while it saves and dropped if it is refused.
  const [picked, setPicked] = useState<TieChange | null>(null);
  const saving = picked !== null;
  const [error, setError] = useState<string | null>(null);
  const shared = sharedText(rider.joint_codes);

  const shown = { ...rider, ...picked };

  const save = async (body: TieChange) => {
    setPicked(body);
    setError(null);
    try {
      const res = await fetch(`/api/horses/${horseId}/riders/${rider.exhibitor_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) onSaved(json);
      else setError(errorMessage(json, 'Could not save that. Please try again.'));
    } catch {
      setError('Could not save that. Please try again.');
    } finally {
      setPicked(null);
    }
  };

  if (!editable) {
    const said = [rider.relationship_to_owner && `Relationship to owner: ${rider.relationship_to_owner}`, shared]
      .filter(Boolean)
      .join(' · ');
    return said ? <p className="text-xs" style={{ color: 'var(--muted)' }}>{said}</p> : null;
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={!!shown.is_co_owner}
            disabled={saving}
            onChange={(e) => save({ is_co_owner: e.target.checked })}
          />
          Co-owns this horse
        </label>
        <label className="flex flex-wrap items-center gap-1.5" style={{ color: 'var(--muted)' }}>
          Relationship to owner (optional)
          <select
            value={shown.relationship_to_owner ?? ''}
            disabled={saving}
            onChange={(e) => save({ relationship_to_owner: e.target.value || null })}
            className="border rounded px-2 py-1 text-xs"
            style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
          >
            <option value="">Not stated</option>
            {GROUPS.filter((group) => group.options.length > 0).map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.options.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      {shared && <p className="text-xs" style={{ color: 'var(--muted)' }}>{shared}</p>}
      {error && <p className="text-xs" role="alert" style={{ color: 'var(--error-strong)' }}>{error}</p>}
    </div>
  );
}

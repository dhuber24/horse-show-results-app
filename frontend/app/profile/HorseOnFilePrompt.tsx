import type { ReactNode } from 'react';
import type { HorseOnFile } from '@/lib/horse-on-file';

/**
 * A registration number that is already a horse's here: add that horse, or say
 * this is a different one. Never a second record under the same number.
 */
export default function HorseOnFilePrompt({ number, horse, isTheirs, onUse, onDifferent, linking, approval, asking }: {
  /** With its association: "APHA 1234567". */
  number: string;
  horse: HorseOnFile;
  /** It is on their profile already. */
  isTheirs: boolean;
  onUse: (horseId: string) => void;
  onDifferent: () => void;
  linking: boolean;
  /** What happened when they asked for a horse somebody else owns. */
  approval: ReactNode;
  /** It is showing the button to ask that owner. */
  asking: boolean;
}) {
  return (
    <div role="alert" className="space-y-2">
      <p className="text-sm" style={{ color: 'var(--foreground)' }}>
        {number} is already in GaitDesk: <strong>{horse.horse_name}</strong>
        {horse.owner_name && `, owned by ${horse.owner_name}`}.
        {isTheirs && ' It is already one of your horses.'}
      </p>
      {approval}
      <div className="flex flex-wrap items-center gap-3">
        {!asking && !isTheirs && (
          <button
            type="button"
            onClick={() => onUse(horse.horse_id)}
            disabled={linking}
            className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
          >
            {linking ? 'Adding…' : 'Add this horse'}
          </button>
        )}
        <button
          type="button"
          onClick={onDifferent}
          className="text-xs font-medium hover:underline"
          style={{ color: 'var(--foreground)' }}
        >
          Mine is a different horse
        </button>
      </div>
    </div>
  );
}

'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { checkNumber, type NumberState } from '@/lib/joint-requests';

/** How long typing has to stop before the number is looked up. */
const PAUSE_MS = 500;

/**
 * What takes the Save button's place for a joint member (migration 247): the
 * primary member's number is looked up as it is typed, and where GaitDesk has
 * it, a button asks them. Saving is offered only once they have accepted. The
 * button is always there, switched off with the reason above it until it can be
 * pressed: a form with none reads as broken (the owner, 2026-12-27).
 */
export default function JointRequestAction({
  exhibitorId,
  associationId,
  code,
  number,
  saving,
  onRequest,
  onSave,
  small = false,
  cancel,
}: {
  exhibitorId: string;
  associationId: string;
  code: string;
  number: string;
  saving: boolean;
  onRequest: () => void;
  onSave: () => void;
  small?: boolean;
  /** The form's Cancel, kept beside the button. */
  cancel?: ReactNode;
}) {
  const typed = number.trim();
  // Kept with the number it is about, so an answer never stands beside another.
  const [answer, setAnswer] = useState<{ number: string; state: NumberState | null } | null>(null);

  useEffect(() => {
    if (!typed) return;
    let current = true;
    const timer = setTimeout(async () => {
      const state = await checkNumber(exhibitorId, associationId, typed);
      if (current) setAnswer({ number: typed, state });
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [exhibitorId, associationId, typed]);

  const known = answer?.number === typed ? answer : null;
  const state = known?.state;
  const say: Record<NumberState, string> = {
    found: `This ${code} number is on GaitDesk. Send its primary member a request, and the membership is added to your profile when they accept.`,
    missing: `Nobody on GaitDesk has this ${code} number as their own. Check it, or ask the primary member to add it to their own profile first.`,
    own: 'This is the number on your own membership. Enter the primary member’s.',
    pending: 'You’ve already asked. It’s waiting for the primary member to accept.',
    accepted: 'The primary member has accepted.',
  };
  const message = !typed
    ? 'Enter the primary member’s membership ID to send them a request. If nobody shares this membership, turn off Joint Membership to save it as your own.'
    : !known
      ? 'Looking the number up…'
      : state ? say[state] : 'Couldn’t look the number up. Change it or try again in a moment.';
  const wrong = state === 'missing' || state === 'own' || known?.state === null;
  const button = `rounded font-medium disabled:opacity-50 ${small ? 'px-3 py-1.5 text-xs' : 'px-3 py-2 text-sm'}`;
  const filled = { backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' };

  return (
    <div className="space-y-2">
      <p role="status" className="text-xs" style={{ color: wrong ? 'var(--error)' : 'var(--muted)' }}>
        {message}
      </p>
      <div className="flex flex-wrap gap-2">
        {state === 'accepted' ? (
          <button type="button" onClick={onSave} disabled={saving} className={button} style={filled}>
            {saving ? 'Saving…' : 'Save membership'}
          </button>
        ) : (
          <button type="button" onClick={onRequest} disabled={saving || state !== 'found'} className={button} style={filled}>
            {saving ? 'Sending…' : 'Send request'}
          </button>
        )}
        {cancel}
      </div>
    </div>
  );
}

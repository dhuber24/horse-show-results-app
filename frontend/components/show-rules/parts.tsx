'use client';

import type { SaveNote } from '@/lib/company-classes';

/** Whose rules a Show Rules tab edits: a show's own copy, or the organization's
 *  defaults that every new show starts from. */
export type RulesOwner = 'show' | 'organization';

/** A tab's Save button, what it last did, and why it could not. */
export function SaveRow({
  busy,
  disabled,
  saved,
  error,
  onSave,
}: {
  busy: boolean;
  /** Nothing to save. */
  disabled: boolean;
  /** Show "Saved." */
  saved: boolean;
  error: string | null;
  onSave: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={busy || disabled}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {saved && (
          <span className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
            Saved.
          </span>
        )}
      </div>
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
    </>
  );
}

/**
 * What adding to an organization's lists did, and under it what got no class and
 * why (2026-12-27). **When nothing was created, that is not said in the color of
 * something done**: the owner read the one green line as "added", and the class
 * that never came as a fault.
 */
export function SavedNote({ said, note }: { said?: string; note?: SaveNote | null }) {
  const did = [said, note?.did].filter(Boolean).join(' ');
  if (!did && !note?.none) return null;
  return (
    <div role="status" className="text-sm space-y-1">
      {did && <p style={{ color: 'var(--success-strong)' }}>{did}</p>}
      {note?.none && (
        <p
          className={note.did ? undefined : 'font-medium'}
          style={{ color: note.did ? 'var(--foreground)' : 'var(--warning-strong)' }}
        >
          {note.none}
        </p>
      )}
    </div>
  );
}

/**
 * A name to add with one press: "+ Halter". It saves on the press, so there is
 * nothing to tick or confirm, and the list it is on drops it once it is added.
 */
export function AddChip({
  name,
  label = name,
  note,
  adding,
  onAdd,
}: {
  name: string;
  /** What it adds, where the name says it only beside the row it is in. */
  label?: string;
  /** Said quietly after the name: "includes Boxing". */
  note?: string | null;
  /** Its save is under way. */
  adding: boolean;
  onAdd: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={adding}
      aria-label={note ? `Add ${label}, ${note}` : `Add ${label}`}
      className="text-xs rounded-full border px-2.5 py-1 disabled:opacity-60"
      style={{
        borderColor: 'var(--border)',
        backgroundColor: adding ? 'var(--warning-bg)' : 'var(--surface)',
        color: 'var(--foreground)',
      }}
    >
      {adding ? `Adding ${name}…` : `+ ${name}`}
      {note && !adding && <span style={{ color: 'var(--muted)' }}> ({note})</span>}
    </button>
  );
}

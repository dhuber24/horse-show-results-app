'use client';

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

/** What adding to an organization's lists did, and what came with it. */
export function SavedNote({ said, note }: { said?: string; note?: string | null }) {
  const did = [said, note].filter(Boolean).join(' ');
  if (!did) return null;
  return (
    <p role="status" className="text-sm" style={{ color: 'var(--success-strong)' }}>
      {did}
    </p>
  );
}

/**
 * A name to add with one press: "+ Halter". It saves on the press, so there is
 * nothing to tick or confirm, and the list it is on drops it once it is added.
 */
export function AddChip({
  name,
  note,
  adding,
  disabled = false,
  onAdd,
}: {
  name: string;
  /** Said quietly after the name: "includes Boxing". */
  note?: string | null;
  /** Its save is under way. */
  adding: boolean;
  /** Nothing can be added yet; the page says what comes first. */
  disabled?: boolean;
  onAdd: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={adding || disabled}
      aria-label={note ? `Add ${name}, ${note}` : `Add ${name}`}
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

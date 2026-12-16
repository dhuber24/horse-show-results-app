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

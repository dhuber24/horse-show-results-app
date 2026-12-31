/** A change asked about where its control was: the question, what yes does, and a way
 *  back. */
export default function ConfirmLine({
  label,
  question,
  yes,
  danger = false,
  busy,
  onYes,
  onCancel,
}: {
  /** For a screen reader: "Confirm removing #12 Trail Amateur". */
  label: string;
  question: string;
  yes: string;
  /** It takes something away. */
  danger?: boolean;
  busy: boolean;
  onYes: () => void;
  onCancel: () => void;
}) {
  return (
    <span role="group" aria-label={label} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      <span style={{ color: 'var(--text-deep)' }}>{question}</span>
      <button
        type="button"
        onClick={onYes}
        disabled={busy}
        className="rounded px-3 py-1.5 font-medium disabled:opacity-50"
        style={
          danger
            ? { backgroundColor: 'var(--error)', color: 'var(--surface)' }
            : { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }
        }
      >
        {yes}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="hover:underline disabled:opacity-50"
        style={{ color: 'var(--muted)' }}
      >
        Cancel
      </button>
    </span>
  );
}

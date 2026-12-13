'use client';

/**
 * An on/off switch: a button with `role="switch"`, so a screen reader announces
 * it as one and Space/Enter flip it. Saving is the caller's job -- `disabled`
 * while a save is in flight, with a `title` saying why.
 */
export default function ToggleSwitch({
  on,
  onToggle,
  label,
  ariaLabel,
  disabled = false,
  title,
}: {
  on: boolean;
  onToggle: () => void;
  /** Visible text beside the switch; omit for a bare switch. */
  label?: string;
  /** What a screen reader calls it, when the visible label is not enough. */
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      onClick={onToggle}
      disabled={disabled}
      title={title}
      className="flex items-center gap-2 text-xs disabled:opacity-60 disabled:cursor-wait"
      style={{ color: on ? 'var(--accent)' : 'var(--muted)' }}
    >
      <span
        aria-hidden="true"
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
        style={{ backgroundColor: on ? 'var(--accent)' : 'var(--border)' }}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-0.5'}`}
          style={{ backgroundColor: 'var(--surface)' }}
        />
      </span>
      {label}
    </button>
  );
}

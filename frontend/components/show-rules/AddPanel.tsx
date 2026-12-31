'use client';

import { useId, type ReactNode } from 'react';

/**
 * A way of adding to a list, folded to one line until it is opened: *Add APHA
 * divisions*, *Add your own class*. A Divisions & Events tab has one for each way, over
 * the list, on an organization's page and on a show's step.
 */
export default function AddPanel({
  title,
  aside,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** Said beside the title while it is folded. */
  aside?: string | null;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className="rounded border" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
        style={{ color: 'var(--foreground)' }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        {title}
        {!open && aside && (
          <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
            — {aside}
          </span>
        )}
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3 space-y-3">
          {children}
        </div>
      )}
    </div>
  );
}

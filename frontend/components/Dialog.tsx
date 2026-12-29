'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A pop-up over the page. Escape and a press outside it both mean `onCancel`,
 * and Tab stays inside while it is open.
 *
 * The dialog itself takes the focus, never one of its buttons: the key press
 * that opened it must not also answer it. What had the focus gets it back.
 */
export default function Dialog({
  labelledBy,
  describedBy,
  busy = false,
  onCancel,
  children,
}: {
  /** The id of the text that names it. */
  labelledBy: string;
  describedBy?: string;
  /** While its answer is being saved, it stays open. */
  busy?: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read through refs, so the listener is added once and the focus is moved once.
  const cancel = useRef(onCancel);
  cancel.current = busy ? () => undefined : onCancel;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel.current();
      }
      // Keep Tab inside the dialog while it is open.
      if (event.key === 'Tab' && dialogRef.current) {
        const stops = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'));
        const first = stops[0];
        const last = stops[stops.length - 1];
        const at = document.activeElement;
        if (event.shiftKey && (at === first || at === dialogRef.current)) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && at === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.45)' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel.current();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className="w-full max-w-md max-h-full overflow-y-auto rounded-lg border p-5 space-y-4 shadow-xl outline-none"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

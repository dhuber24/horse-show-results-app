'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { formatDay, formatRate, type PlanInfo } from '@/lib/show-companies';

/**
 * Asked once somebody has chosen GaitDesk Basic or Pro: the price, and what the
 * organization agrees to by taking it. Choosing a plan is agreeing to its price
 * (migration 169), so nothing is saved until *I accept*, and the backend refuses
 * a choice that comes without it.
 *
 * The dialog itself takes the focus, never *I accept*: the key press that chose
 * the plan must not also accept it. Cancel, Escape and a press outside all leave
 * the plan as it was.
 */
export default function PlanAgreementDialog({
  plan,
  organization,
  busy,
  error,
  onAccept,
  onCancel,
}: {
  plan: PlanInfo;
  /** Whose plan it is; null for somebody's own organization, which is named after them. */
  organization: string | null;
  busy: boolean;
  error: string | null;
  onAccept: () => void;
  onCancel: () => void;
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
        aria-labelledby="plan-agreement-title"
        aria-describedby="plan-agreement-body"
        tabIndex={-1}
        className="w-full max-w-md max-h-full overflow-y-auto rounded-lg border p-5 space-y-4 shadow-xl outline-none"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <h2 id="plan-agreement-title" className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
          Choose {plan.label}
          {organization ? ` for ${organization}` : ''}?
        </h2>
        <div id="plan-agreement-body" className="space-y-3 text-sm" style={{ color: 'var(--text-deep)' }}>
          <p>
            <span className="font-semibold">{formatRate(plan.rate_cents)} per exhibitor, per show.</span> Nothing is
            charged now.
            {plan.upcoming_cents != null &&
              ` The price is ${formatRate(plan.upcoming_cents)} for a show starting from ${formatDay(plan.upcoming_on)}.`}
          </p>
          <p>
            I agree that GaitDesk bills my organization, after each show, for every exhibitor registered to it at the
            plan&apos;s price, and that each show is paid for before my organization sets up its next one.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            title={busy ? 'Saving…' : undefined}
            className="text-sm rounded px-4 py-2 border disabled:opacity-50"
            style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={busy}
            title={busy ? 'Saving…' : undefined}
            className="text-sm font-semibold rounded px-4 py-2 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
          >
            {busy ? 'Saving…' : 'I accept'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

'use client';

import Dialog from '@/components/Dialog';
import { DeletedShows, deletesLabel } from '@/components/PlanMoveShows';
import type { PlanMove } from '@/lib/plan-move';
import { formatDay, formatRate, type PlanInfo } from '@/lib/show-companies';

/**
 * Asked once somebody has chosen GaitDesk Basic or Pro: the price, and what the
 * organization agrees to by taking it. Choosing a plan is agreeing to its price
 * (migration 169), so nothing is saved until *I accept*, and the backend refuses
 * a choice that comes without it.
 *
 * Moving down from Pro deletes the draft shows made on it (the owner, 2026-12-30), so they
 * are named here and the button says so. Choosing Pro says that beforehand.
 *
 * Cancel, Escape and a press outside all leave the plan as it was.
 */
export default function PlanAgreementDialog({
  plan,
  organization,
  move = null,
  endsFreeShows = false,
  busy,
  error,
  onAccept,
  onCancel,
}: {
  plan: PlanInfo;
  /** Whose plan it is; null for somebody's own organization, which is named after them. */
  organization: string | null;
  /** What the plan does to the shows there are, moving down. */
  move?: PlanMove | null;
  /** It is on a free Basic, whose shows cost nothing. On Pro they do. */
  endsFreeShows?: boolean;
  busy: boolean;
  error: string | null;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const deletes = move?.deletes ?? [];
  return (
    <Dialog labelledBy="plan-agreement-title" describedBy="plan-agreement-body" busy={busy} onCancel={onCancel}>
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
        {endsFreeShows && (
          <p>
            You will be on Pro right away. GaitDesk gave you Basic free, not Pro, so a show running now or still to come is
            billed at this price.
          </p>
        )}
        <p>
          I agree that GaitDesk bills my organization, after each show, for every exhibitor registered to it at the
          plan&apos;s price, and that each show is paid for before my organization sets up its next one.
        </p>
        {plan.key === 'pro' && (
          <p>
            A show set up on Pro can&apos;t be kept on Basic. Moving down later deletes the ones still in draft, and has
            to wait while a show is published or in progress.
          </p>
        )}
        {deletes.length > 0 && <DeletedShows deletes={deletes} planLabel={plan.label} />}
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
          style={
            deletes.length > 0
              ? { backgroundColor: 'var(--error)', color: 'var(--surface)' }
              : { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }
          }
        >
          {busy ? 'Saving…' : move && deletes.length > 0 ? `I accept. ${deletesLabel(move, plan.label)}` : 'I accept'}
        </button>
      </div>
    </Dialog>
  );
}

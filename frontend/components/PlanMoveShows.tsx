'use client';

import type { ReactNode } from 'react';
import Dialog from '@/components/Dialog';
import { formatDateRange } from '@/lib/my-shows';
import type { MovedShow, PlanMove } from '@/lib/plan-move';

function ShowList({ shows }: { shows: MovedShow[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {shows.map((show) => (
        <li key={show.id}>
          <span className="font-semibold">{show.name}</span>, {formatDateRange(show.start_date, show.end_date)}
          {show.exhibitors > 0 && `, ${show.exhibitors} exhibitor${show.exhibitors === 1 ? '' : 's'} signed up`}
        </li>
      ))}
    </ul>
  );
}

const shows = (n: number) => `${n} show${n === 1 ? '' : 's'}`;

/** The drafts a move to a lower plan deletes, by name. */
export function DeletedShows({ deletes, planLabel }: { deletes: MovedShow[]; planLabel: string }) {
  const one = deletes.length === 1;
  return (
    <div
      className="space-y-2 rounded border p-3"
      style={{ borderColor: 'var(--error)', color: 'var(--foreground)' }}
      role="group"
      aria-label="Shows this deletes"
    >
      <p>
        <span className="font-semibold">
          This deletes {one ? 'a draft show' : `${deletes.length} draft shows`} set up on GaitDesk Pro.
        </span>{' '}
        A show set up on Pro can&rsquo;t be kept on {planLabel}.
      </p>
      <ShowList shows={deletes} />
      <p>
        Everything on {one ? 'it' : 'them'} goes, and can&rsquo;t be brought back. Set {one ? 'it' : 'them'} up again
        once you are on {planLabel}.
      </p>
    </div>
  );
}

export const deletesLabel = (move: PlanMove, planLabel: string) =>
  `Delete ${shows(move.deletes.length)} and move to ${planLabel}`;

/** Why an organization can't move to a plan yet: the shows it has to wait for. */
export function PlanMoveHeld({
  organization,
  planLabel,
  heldBy,
  onClose,
}: {
  organization: string;
  planLabel: string;
  heldBy: MovedShow[];
  onClose: () => void;
}) {
  const one = heldBy.length === 1;
  return (
    <Dialog labelledBy="plan-held-title" describedBy="plan-held-body" onCancel={onClose}>
      <h2 id="plan-held-title" className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
        {organization} can&rsquo;t move to {planLabel} yet
      </h2>
      <div id="plan-held-body" className="space-y-3 text-sm" style={{ color: 'var(--text-deep)' }}>
        <p>
          {one ? 'A show is' : `${heldBy.length} shows are`} published or in progress on GaitDesk Pro. The plan can be
          moved down once {one ? 'it is' : 'they are'} over.
        </p>
        <ShowList shows={heldBy} />
      </div>
      <Buttons>
        <Plain onClick={onClose}>Close</Plain>
      </Buttons>
    </Dialog>
  );
}

/** Asked before a move that deletes shows, where nothing else is agreed to: GaitDesk's own
 *  screens. An organization's is in `PlanAgreementDialog`. */
export function PlanMoveConfirm({
  organization,
  planLabel,
  move,
  busy,
  onConfirm,
  onCancel,
}: {
  organization: string;
  planLabel: string;
  move: PlanMove;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog labelledBy="plan-move-title" describedBy="plan-move-body" busy={busy} onCancel={onCancel}>
      <h2 id="plan-move-title" className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
        Move {organization} to {planLabel}?
      </h2>
      <div id="plan-move-body" className="text-sm">
        <DeletedShows deletes={move.deletes} planLabel={planLabel} />
      </div>
      <Buttons>
        <Plain onClick={onCancel} disabled={busy}>
          Cancel
        </Plain>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded px-4 py-2 text-sm font-semibold disabled:opacity-50"
          style={{ backgroundColor: 'var(--error)', color: 'var(--surface)' }}
        >
          {busy ? 'Saving…' : deletesLabel(move, planLabel)}
        </button>
      </Buttons>
    </Dialog>
  );
}

const Buttons = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap justify-end gap-2">{children}</div>
);

const Plain = ({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="rounded border px-4 py-2 text-sm disabled:opacity-50"
    style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
  >
    {children}
  </button>
);

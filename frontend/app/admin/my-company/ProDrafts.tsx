'use client';

import DeleteDraftShow from '@/components/DeleteDraftShow';
import { formatDateRange } from '@/lib/my-shows';
import type { ProDrafts as Drafts } from '@/lib/plan-move';
import { formatDay } from '@/lib/show-companies';

/** The drafts set up on GaitDesk Pro that the organization can't keep once its Pro has
 *  ended on its own (the owner, 2026-12-30: "They have to either renew at Pro (or Pro+) or
 *  lose the show"): before it does, that they will be locked, and after, the two ways out.
 *  Nothing deletes one on a date. */
export default function ProDrafts({
  drafts,
  planLabel,
  onDeleted,
}: {
  drafts: Drafts;
  /** The plan that follows Pro, or that they are on now. */
  planLabel: string;
  onDeleted: (id: string) => void;
}) {
  const { shows, locked_after: ends } = drafts;
  const one = shows.length === 1;
  const it = one ? 'it' : 'them';
  return (
    <section
      aria-label="Draft shows set up on GaitDesk Pro"
      className="space-y-2 rounded border p-3 text-sm"
      style={{
        borderColor: 'var(--warning-border)',
        backgroundColor: 'var(--warning-bg)',
        color: 'var(--text-deep)',
      }}
    >
      <p>
        <span className="font-semibold">
          {ends
            ? `Your GaitDesk Pro ends ${formatDay(ends)}.`
            : `${shows.length} draft show${one ? ' is' : 's are'} locked.`}
        </span>{' '}
        {one ? 'This draft show was' : 'These draft shows were'} set up on GaitDesk Pro and can&rsquo;t be kept on{' '}
        {planLabel}.{' '}
        {ends
          ? `Choose Pro or Pro+ to keep ${it}. If ${one ? 'it is' : 'they are'} still in draft after that day, ${
              one ? 'it is' : 'they are'
            } locked until you do.`
          : `Choose Pro or Pro+ to go on with ${it}, or delete ${it}.`}
      </p>
      <ul className="divide-y divide-[var(--warning-border)]">
        {shows.map((show) => (
          <li key={show.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5">
            <span>
              <span className="font-semibold">{show.name}</span>, {formatDateRange(show.start_date, show.end_date)}
            </span>
            {!ends && <DeleteDraftShow show={show} label="Delete" onDeleted={() => onDeleted(show.id)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

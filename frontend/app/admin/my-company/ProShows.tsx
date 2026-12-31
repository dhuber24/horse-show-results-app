'use client';

import DeleteDraftShow from '@/components/DeleteDraftShow';
import { formatDateRange } from '@/lib/my-shows';
import type { MovedShow, ProShows as Waiting } from '@/lib/plan-move';
import { formatDay } from '@/lib/show-companies';

const isDraft = (show: MovedShow) => (show.status ?? 'DRAFT') === 'DRAFT';

/** "Published, 12 exhibitors": what stands to be kept waiting. Nothing on a bare draft. */
const said = (show: MovedShow) =>
  [
    !isDraft(show) && 'Published',
    show.exhibitors > 0 && `${show.exhibitors} exhibitor${show.exhibitors === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join(', ');

/** The shows set up on GaitDesk Pro that the organization can't go on with once its Pro has
 *  ended on its own (the owner, 2026-12-30: "They have to either renew at Pro (or Pro+) or
 *  lose the show", and of the published ones, "lock them"): before it does, that they will
 *  be locked, and after, the ways out. Nothing deletes one on a date, and a published show
 *  is not deleted at all, since exhibitors may be entered. */
export default function ProShows({
  waiting,
  planLabel,
  onDeleted,
}: {
  waiting: Waiting;
  /** The plan that follows Pro, or that they are on now. */
  planLabel: string;
  onDeleted: (id: string) => void;
}) {
  const { shows, locked_after: ends } = waiting;
  const one = shows.length === 1;
  const it = one ? 'it' : 'them';
  const drafts = shows.filter(isDraft).length;
  const orDelete =
    drafts === 0
      ? ''
      : drafts === shows.length
        ? `, or delete ${it}`
        : `, or delete the draft${drafts === 1 ? '' : 's'}`;
  return (
    <section
      aria-label="Shows set up on GaitDesk Pro"
      className="space-y-2 rounded border p-3 text-sm"
      style={{
        borderColor: 'var(--warning-border)',
        backgroundColor: 'var(--warning-bg)',
        color: 'var(--text-deep)',
      }}
    >
      <p>
        <span className="font-semibold">
          {ends ? `Your GaitDesk Pro ends ${formatDay(ends)}.` : `${shows.length} show${one ? ' is' : 's are'} locked.`}
        </span>{' '}
        {one ? 'This show was' : 'These shows were'} set up on GaitDesk Pro and can&rsquo;t be kept on {planLabel}.{' '}
        {ends
          ? `Choose Pro or Pro+ to keep ${it}. ${
              one ? 'If it hasn’t started by then, it is' : 'Any that haven’t started by then are'
            } locked until you do, published or not, and nobody can sign up.`
          : `Choose Pro or Pro+ to go on with ${it}${orDelete}.${
              drafts < shows.length ? ' Until you do, nobody can sign up or enter a class.' : ''
            }`}
      </p>
      <ul className="divide-y divide-[var(--warning-border)]">
        {shows.map((show) => (
          <li key={show.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5">
            <span>
              <span className="font-semibold">{show.name}</span>, {formatDateRange(show.start_date, show.end_date)}
              {said(show) && ` (${said(show)})`}
            </span>
            {!ends && isDraft(show) && (
              <DeleteDraftShow show={show} label="Delete" onDeleted={() => onDeleted(show.id)} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

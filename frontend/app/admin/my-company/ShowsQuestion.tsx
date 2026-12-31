'use client';

import Link from 'next/link';
import AssociationChecklist from '@/components/AssociationChecklist';
import type { AssociationOption } from '@/components/AssociationSelect';
import { SHOWS_QUESTION } from '@/lib/company-associations';

/**
 * *What type of Breed/Club shows does your organization put on?* (migration 251,
 * the owner's request, 2026-12-28), on the Details tab: as many breed
 * associations and clubs as apply, from the ones GaitDesk knows.
 *
 * The answers decide whose divisions, events and classes the organization's
 * Divisions & Events page offers (`lib/company-associations.ts`), and are what
 * Step 1 of each new show starts with (`ShowAssociationsQuestion`), where the
 * office changes them for that show. They add nothing to its lists, and taking
 * one back removes nothing from them, nor from its shows.
 */
export default function ShowsQuestion({
  companyId,
  options,
  picked,
  onChange,
}: {
  companyId: string;
  /** Every one it may pick, in the order to list them. */
  options: AssociationOption[];
  /** The ones picked, by id. */
  picked: string[];
  /** The new answers, in the order of `options`. */
  onChange: (picked: string[]) => void;
}) {
  return (
    <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
        {SHOWS_QUESTION}
      </legend>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        Check all that apply. Your{' '}
        <Link
          href={`/admin/divisions-events?company=${companyId}`}
          className="underline"
          style={{ color: 'var(--accent)' }}
        >
          Divisions &amp; Events
        </Link>{' '}
        page offers the divisions, events and classes GaitDesk has for the ones you check, and no others. Each new show
        starts with them checked too, for you to change on its Step 1. Unchecking one takes nothing off your lists or
        your shows.
      </p>
      <AssociationChecklist options={options} picked={picked} onChange={onChange} />
    </fieldset>
  );
}

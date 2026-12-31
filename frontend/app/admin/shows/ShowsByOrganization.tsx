'use client';

import { useSearchParams } from 'next/navigation';
import type { ShowBillImport } from '@/lib/showbill-import';
import OrganizationPicker from '../_lib/OrganizationPicker';
import ShowbillReads from './ShowbillReads';
import ShowList, { type Show } from './ShowList';

const ALL = { id: '', name: 'All organizations' };

const pick = (id: string) => window.history.replaceState(null, '', id ? `?company=${id}` : window.location.pathname);

/**
 * My Shows, with the organization buttons of Divisions & Events and Show Rules
 * for somebody in several (the owner's request, 2026-12-29). It opens on every
 * organization's shows, so none goes missing, and says whose each one is; a show
 * no organization of theirs runs is on that list alone.
 *
 * The pick is kept in the address (`?company=`) and nowhere else, so a refresh
 * or the browser's Back from a show still has it, and picking another keeps the
 * status tab and the search.
 */
export default function ShowsByOrganization({
  shows,
  reads,
  companies,
  role,
}: {
  shows: Show[];
  /** Show bills being read, each for one organization (migration 253). */
  reads: ShowBillImport[];
  /** Every organization the signed-in office works for. */
  companies: { id: string; name: string }[];
  role: string;
}) {
  const said = useSearchParams().get('company');
  const several = companies.length > 1;
  const company = (several && companies.find((c) => c.id === said)) || null;

  return (
    <>
      {several && <OrganizationPicker companies={[ALL, ...companies]} currentId={(company ?? ALL).id} onPick={pick} />}
      <ShowbillReads initial={reads} companyId={company?.id} />
      <ShowList initialShows={shows} role={role} company={company} nameOrganizations={several && !company} />
    </>
  );
}

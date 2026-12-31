import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { fetchVenues } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import type { AssociationOption } from '@/components/AssociationSelect';
import type { DirectoryJudge, DirectoryVenue } from '@/lib/showbill-import';
import Breadcrumbs from '@/components/Breadcrumbs';
import { SHOWBILL_IMPORT, fetchMyFeatures, hasFeature } from '@/lib/show-companies';
import { fetchShowOrganizations } from '@/lib/show-organizations';
import PaidFeatureNotice from '../PaidFeatureNotice';
import StartClient from './StartClient';

/**
 * A show bill's read, and the press that makes a show of it.
 *
 * The client polls the read itself, because it may still be running when
 * somebody lands here. Once it is in, the person confirms which organization
 * the show is for, its name, dates, breed associations and clubs, finds each
 * judge and the venue in the directories (or adds them), looks over the two notes
 * drafted from the bill, and Create makes the show as a DRAFT, filled in as far
 * as the bill allows.
 *
 * Gated like the upload (migration 142): a company that left the plan mid-read
 * sees why rather than a page whose every call is refused, and a show for one
 * that isn't on it is not created, whichever the bill was uploaded for.
 */
export default async function ReviewShowbillPage({
  params,
}: {
  params: Promise<{ importId: string }>;
}) {
  const { importId } = await params;
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !['ADMIN', 'SHOW_MANAGER', 'SHOW_SECRETARY'].includes(role)) {
    redirect('/admin');
  }

  const headers = await getAuthHeaders();
  const myFeatures = await fetchMyFeatures(headers);
  if (!hasFeature(myFeatures, SHOWBILL_IMPORT)) {
    return (
      <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
        <div>
          <Breadcrumbs
            crumbs={[
              { label: 'Admin', href: '/admin' },
              { label: 'Shows', href: '/admin/shows' },
              { label: 'New Show', href: '/admin/shows/new' },
              { label: 'From a show bill' },
            ]}
          />
          <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
            Create the show from its bill
          </h1>
        </div>
        <PaidFeatureNotice mine={myFeatures} />
      </main>
    );
  }

  const getJson = async <T,>(url: string, fallback: T): Promise<T> => {
    const res = await fetch(url, { headers: headers ?? {}, cache: 'no-store' }).catch(() => null);
    return res?.ok ? res.json() : fallback;
  };
  const [judges, venues, associations, choice] = await Promise.all([
    getJson<DirectoryJudge[]>(`${API_URL}/judges/`, []),
    fetchVenues().catch(() => [] as DirectoryVenue[]),
    // Breed associations, clubs and saddle clubs: what a judge may be carded with.
    getJson<AssociationOption[] | null>(`${API_URL}/associations/`, null),
    fetchShowOrganizations(headers),
  ]);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs
          crumbs={[
            { label: 'Admin', href: '/admin' },
            { label: 'Shows', href: '/admin/shows' },
            { label: 'New Show', href: '/admin/shows/new' },
            { label: 'From a show bill', href: '/admin/shows/new/from-showbill' },
            { label: 'Create' },
          ]}
        />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          Create the show from its bill
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Nothing is created until you press Create. The show starts as a draft with everything the
          bill says filled in; what to look over is in its office notes.
        </p>
      </div>

      {associations ? (
        <StartClient
          importId={importId}
          judgeDirectory={judges}
          venueDirectory={venues}
          associations={associations}
          canAddVenue={role === 'ADMIN' || role === 'SHOW_MANAGER'}
          // Unread, the backend settles it: the upload's, or their only one.
          choice={choice ?? { organizations: [], default_id: null }}
          mine={myFeatures}
        />
      ) : (
        // Not an empty list: a show made off that would be an Open one by accident.
        <p
          className="text-sm rounded border p-3"
          role="alert"
          style={{
            borderColor: 'var(--error-border)',
            backgroundColor: 'var(--error-bg)',
            color: 'var(--error-strong)',
          }}
        >
          The breed associations and clubs could not be loaded. Refresh in a moment.
        </p>
      )}
    </main>
  );
}

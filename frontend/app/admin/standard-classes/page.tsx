import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import { fetchAssociations } from '@/lib/api';
import Breadcrumbs from '@/components/Breadcrumbs';
import ClassCodeImporter, { type CatalogSummary } from './ClassCodeImporter';

/** The bodies known to publish a class list, first, in this order: AQHA,
 *  APHA and PtHA give codes; ApHC, FQHR and NRHA print a list without them
 *  (migration 239). Every other association follows, so one that starts
 *  publishing a list can be loaded without a code change. A club's list is
 *  offered on the shows it sanctions; only the breed body's codes go on a
 *  class. */
const KNOWN_LISTS = ['AQHA', 'APHA', 'PtHA', 'ApHC', 'FQHR', 'NRHA', 'NSBA'];

type AssociationRow = {
  id: string;
  code: string;
  name: string;
  association_type?: string;
  is_active?: boolean;
};

function listOrder(a: AssociationRow, b: AssociationRow): number {
  const ia = KNOWN_LISTS.indexOf(a.code);
  const ib = KNOWN_LISTS.indexOf(b.code);
  if (ia !== ib) return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
  if ((a.association_type ?? '') !== (b.association_type ?? '')) {
    return a.association_type === 'breed' ? -1 : 1;
  }
  return a.code.localeCompare(b.code);
}

async function fetchCatalog(
  associationId: string,
  headers: Record<string, string>,
): Promise<CatalogSummary | null> {
  const res = await fetch(`${API_URL}/standard-class-imports/${associationId}`, {
    headers,
    cache: 'no-store',
  });
  if (!res.ok) return null;
  return res.json();
}

/** Loading the associations' published class lists, with codes where the
 *  body gives them, and correcting what was read wrong (migration 249).
 *
 *  Admin-only: these codes go on entry forms and into association reporting, so
 *  the person changing them is the one who owns the relationship with the
 *  association — not whoever happens to be running a show that week. */
export default async function StandardClassesPage() {
  const session = await auth();
  const role = (session?.user as any)?.role;
  if (!session?.user) redirect('/login');
  if (role !== 'ADMIN') redirect('/admin');

  const headers = await getAuthHeaders();
  const associations: AssociationRow[] = headers
    ? await fetchAssociations(headers).catch(() => [])
    : [];
  const catalogAssociations = associations
    .filter((a) => a.is_active !== false)
    .sort(listOrder);

  const catalogs = headers
    ? (
        await Promise.all(
          catalogAssociations.map(async (a) => {
            const summary = await fetchCatalog(a.id, headers);
            return summary ? { ...summary, breed_association_name: a.name } : null;
          }),
        )
      ).filter((c): c is NonNullable<typeof c> => c !== null)
    : [];

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs
          crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Class Codes' }]}
        />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          Association Class Codes
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Correct a class on an association&rsquo;s approved list, or load its
          new file. A file is compared against what is already stored, and you
          approve the changes before anything is written.
        </p>
      </div>

      {catalogs.length === 0 ? (
        <p
          className="rounded border p-4 text-sm"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
        >
          No association is active, so there is no class list to load.
        </p>
      ) : (
        <ClassCodeImporter catalogs={catalogs} />
      )}
    </main>
  );
}

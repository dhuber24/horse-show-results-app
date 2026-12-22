import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import FoldingSection from '@/components/FoldingSection';
import { fetchShowTypes } from '@/lib/api';
import { getAuthHeaders } from '@/lib/backend-fetch';
import AssociationsAdmin from '../_associations/AssociationsAdmin';
import { fetchAdminAssociations } from '../_associations/fetchAdminAssociations';

/**
 * The breed registries (AQHA, APHA, ApHC, FQHR, PtHA), the memberships and
 * rider cards each sells, and the show types (2026-12-22). ADMIN only: these
 * lists are every rider's, not one show office's. Clubs are on a page of their
 * own (`/admin/clubs`), so the two kinds of membership stay apart.
 */
export default async function BreedAssociationsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if ((session.user as { role?: string }).role !== 'ADMIN') redirect('/admin');

  const headers = await getAuthHeaders();
  if (!headers) redirect('/login');
  const [associations, showTypes] = await Promise.all([
    fetchAdminAssociations('breed', headers),
    fetchShowTypes() as Promise<{ id: string; code: string; name: string }[]>,
  ]);

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Breed Associations' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          Breed Associations
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          The breed registries a rider holds a membership with, the membership types and rider cards each sells, and
          when those cards run out. Riders pick from these lists on their memberships.
        </p>
      </div>

      <AssociationsAdmin type="breed" initial={associations} />

      <FoldingSection
        title="Show types"
        hint="The kinds of show GaitDesk puts on, each with its own class codes. Not the same list as the associations above: Open is a show type, and nobody holds a membership with it."
        summary={showTypes.map((t) => t.code).join(', ') || 'None yet'}
      >
        <div className="flex justify-end">
          <Link
            href="/admin/breed-associations/show-types/new"
            className="px-3 py-1.5 rounded text-sm font-medium"
            style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
          >
            Add Show Type
          </Link>
        </div>
        {showTypes.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No show types yet.</p>
        ) : (
          <ul className="space-y-2">
            {showTypes.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/admin/breed-associations/show-types/${t.id}`}
                  className="flex items-center justify-between rounded border px-3 py-2 text-sm hover:bg-amber-50"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span style={{ color: 'var(--foreground)' }}>
                    <span className="font-mono mr-2" style={{ color: 'var(--accent)' }}>{t.code}</span>
                    {t.name}
                  </span>
                  <span className="ml-4 shrink-0" style={{ color: 'var(--accent)' }}>Edit →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </FoldingSection>
    </main>
  );
}

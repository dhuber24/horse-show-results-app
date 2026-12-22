import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { getAuthHeaders } from '@/lib/backend-fetch';
import AssociationsAdmin from '../_associations/AssociationsAdmin';
import { fetchAdminAssociations } from '../_associations/fetchAdminAssociations';

/**
 * The breed registries (AQHA, APHA, ApHC, FQHR, PtHA) and the memberships and
 * rider cards each sells (2026-12-22). They are also what a show runs under:
 * a show picks one of them or none, which is Open (migration 236, in place of
 * the show types). ADMIN only: these lists are every rider's, not one show
 * office's. Clubs are on a page of their own (`/admin/clubs`), so the two
 * kinds of membership stay apart.
 */
export default async function BreedAssociationsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if ((session.user as { role?: string }).role !== 'ADMIN') redirect('/admin');

  const headers = await getAuthHeaders();
  if (!headers) redirect('/login');
  const associations = await fetchAdminAssociations('breed', headers);

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Breed Associations' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          Breed Associations
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          The breed registries a rider holds a membership with, the membership types and rider cards each sells, and
          when those cards run out. Riders pick from these lists on their memberships, and a show runs under one of
          these associations or none (Open).
        </p>
      </div>

      <AssociationsAdmin type="breed" initial={associations} />
    </main>
  );
}

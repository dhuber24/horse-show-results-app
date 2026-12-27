import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { getAuthHeaders } from '@/lib/backend-fetch';
import AssociationsAdmin from '../_associations/AssociationsAdmin';
import { fetchAdminAssociations } from '../_associations/fetchAdminAssociations';

/**
 * The club bodies (NSBA, NRHA, WSCA, MNSPHC) and the memberships and rider
 * cards each sells (2026-12-22), apart from the breed registries. ADMIN only.
 * A show office's own saddle clubs are not here: they are the office's (193).
 * `?tab=eligibility` opens on Exhibitor Eligibility, as on Breed Associations.
 */
export default async function ClubsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if ((session.user as { role?: string }).role !== 'ADMIN') redirect('/admin');

  const headers = await getAuthHeaders();
  if (!headers) redirect('/login');
  const [associations, { tab }] = await Promise.all([fetchAdminAssociations('club', headers), searchParams]);

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Clubs' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          Clubs
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          The club bodies riders hold memberships with, what each sells, and what makes a rider eligible to show
          with it. Riders pick from these lists on their memberships.
        </p>
      </div>

      <AssociationsAdmin type="club" initial={associations} initialTab={tab} />
    </main>
  );
}

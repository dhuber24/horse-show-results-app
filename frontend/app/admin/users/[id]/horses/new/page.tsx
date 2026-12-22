import Link from 'next/link';
import { API_URL } from '@/lib/backend-fetch';
import Breadcrumbs from '@/components/Breadcrumbs';
import NewHorseWizard from '@/app/profile/horses/new/NewHorseWizard';
import { ProfileSubjectProvider } from '@/app/profile/profile-subject';
import { loadHorseSubject } from '../subject';

/** `/profile/horses/new` for this user, opened by a GaitDesk admin. Static
 *  segment, so it wins over `[horseId]`. */
export default async function AdminUserNewHorsePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ name?: string; association_id?: string; registration_number?: string }>;
}) {
  const { id } = await params;
  const { name, association_id, registration_number } = await searchParams;
  const { headers, user, exhibitor } = await loadHorseSubject(id);

  const horsesRes = await fetch(`${API_URL}/exhibitors/${exhibitor.id}/my-horses`, { headers, cache: 'no-store' });
  const horses: { id: string }[] = horsesRes.ok ? await horsesRes.json() : [];

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Users', href: '/admin/users' },
          { label: user.full_name, href: `/admin/users/${id}?tab=horses` },
          { label: 'Add a Horse' },
        ]} />
        <Link href={`/admin/users/${id}?tab=horses`} className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
          {'<- Back to My Horses'}
        </Link>
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Add a Horse</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          A horse needs a registered name and an owner. Everything else can be skipped and filled in later.
        </p>
      </div>

      <ProfileSubjectProvider value={{ kind: 'admin', userId: id, trainerId: null }}>
        <NewHorseWizard
          exhibitorId={exhibitor.id}
          profileHorseIds={horses.map((h) => h.id)}
          initialName={name}
          initialRegAssociationId={association_id}
          initialRegNumber={registration_number}
        />
      </ProfileSubjectProvider>
    </main>
  );
}

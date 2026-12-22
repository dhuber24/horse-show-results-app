import Link from 'next/link';
import { notFound } from 'next/navigation';
import { API_URL } from '@/lib/backend-fetch';
import Breadcrumbs from '@/components/Breadcrumbs';
import EditMyHorseForm, { HorseSectionKey } from '@/app/profile/horses/[id]/EditMyHorseForm';
import { ProfileSubjectProvider } from '@/app/profile/profile-subject';
import { loadHorseSubject } from '../subject';

const SECTION_ALIASES: Record<string, HorseSectionKey> = {
  details: 'details',
  people: 'people',
  health: 'health',
  documents: 'health',
  associations: 'associations',
};

/** `/profile/horses/[id]` as this user sees it, opened by a GaitDesk admin. */
export default async function AdminUserHorsePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; horseId: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { id, horseId } = await params;
  const { section } = await searchParams;
  const { headers, user, exhibitor } = await loadHorseSubject(id);

  const [horseRes, regsRes] = await Promise.all([
    fetch(`${API_URL}/horses/${horseId}`, { headers, cache: 'no-store' }),
    fetch(`${API_URL}/horses/${horseId}/registrations`, { headers, cache: 'no-store' }),
  ]);
  if (!horseRes.ok) notFound();
  const horse = await horseRes.json();
  const registrations = regsRes.ok ? await regsRes.json() : [];

  // Owner or not is theirs, not the admin's: the screen is the one they see.
  const isOwner = horse.owner_exhibitor_id === exhibitor.id;
  let docs: any[] = [];
  if (isOwner) {
    const docsRes = await fetch(`${API_URL}/horses/${horseId}/documents`, { headers, cache: 'no-store' });
    if (docsRes.ok) docs = await docsRes.json();
  }

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Users', href: '/admin/users' },
          { label: user.full_name, href: `/admin/users/${id}?tab=horses` },
          { label: horse.name },
        ]} />
        <Link href={`/admin/users/${id}?tab=horses`} className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
          {'<- Back to My Horses'}
        </Link>
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          {horse.name}
          {horse.barn_name && (
            <span className="ml-2 text-lg font-normal" style={{ color: 'var(--muted)' }}>&ldquo;{horse.barn_name}&rdquo;</span>
          )}
        </h1>
        {!isOwner && (
          <p className="text-sm mt-2 px-3 py-2 rounded" style={{ backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }}>
            View only - only the registered owner can modify this horse.{' '}
            <Link href={`/admin/horses/${horseId}`} className="underline">Admin horse record</Link>
          </p>
        )}
      </div>

      <ProfileSubjectProvider value={{ kind: 'admin', userId: id, trainerId: null }}>
        <EditMyHorseForm
          horse={horse}
          registrations={registrations}
          documents={docs}
          isOwner={isOwner}
          initialSection={section ? SECTION_ALIASES[section] : undefined}
        />
      </ProfileSubjectProvider>
    </main>
  );
}

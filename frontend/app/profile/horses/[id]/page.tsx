import Link from 'next/link';
import { auth } from '@/auth';
import { loadExhibitor } from '@/lib/exhibitor-access';
import { redirect, notFound } from 'next/navigation';
import { getAuthHeaders, API_URL } from '@/lib/backend-fetch';
import type { AssociationLevels } from '@/lib/levels';
import { eligibilityName } from '@/lib/membership-cards';
import EditMyHorseForm, { HorseSectionKey } from './EditMyHorseForm';

/** `?section=` deep-links to a collapsible section. `documents` is the older
 *  spelling still used by the Documents link on the My Horses list. */
const SECTION_ALIASES: Record<string, HorseSectionKey> = {
  details: 'details',
  people: 'people',
  health: 'health',
  documents: 'health',
  associations: 'associations',
  levels: 'levels',
};

export default async function ExhibitorHorsePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { id } = await params;
  const { section } = await searchParams;
  const session = await auth();
  if (!session?.user) redirect('/login');

  const headers = await getAuthHeaders();

  // The caller's own exhibitor record, to compare against horse.owner_exhibitor_id.
  // Its presence is also what admits them to this screen at all — a show manager
  // who competes keeps horses like anybody else.
  const exhibitor = await loadExhibitor();
  if (!exhibitor) redirect('/profile');
  const exhibitorId: string | null = exhibitor.id;

  const [horseRes, regsRes, levelsRes] = await Promise.all([
    fetch(`${API_URL}/horses/${id}`, { headers: headers!, cache: 'no-store' }),
    fetch(`${API_URL}/horses/${id}/registrations`, { headers: headers!, cache: 'no-store' }),
    fetch(`${API_URL}/horses/${id}/levels`, { headers: headers!, cache: 'no-store' }),
  ]);

  if (!horseRes.ok) notFound();
  const horse = await horseRes.json();
  const registrations = regsRes.ok ? await regsRes.json() : [];
  // The associations that level their classes (migration 240) this horse is
  // registered with, or has answers for: they get a Levels tab.
  const levels = levelsRes.ok ? await levelsRes.json().catch(() => null) : null;
  const registeredCodes = new Set<string>(registrations.map((r: { association_code: string }) => r.association_code));
  const leveled = ((levels?.associations ?? []) as AssociationLevels[]).filter(
    (a) => registeredCodes.has(a.association_code) || a.answers.length > 0,
  );

  const isOwner = !!exhibitorId && horse.owner_exhibitor_id === exhibitorId;

  // Documents are owner-only - only fetch if the caller is the owner.
  let docs: any[] = [];
  if (isOwner) {
    const docsRes = await fetch(`${API_URL}/horses/${id}/documents`, { headers: headers!, cache: 'no-store' });
    if (docsRes.ok) docs = await docsRes.json();
  }

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Link href="/profile?tab=horses" className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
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
            View only - only the registered owner can modify this horse.
          </p>
        )}
      </div>

      <EditMyHorseForm
        horse={horse}
        registrations={registrations}
        documents={docs}
        isOwner={isOwner}
        levelCodes={leveled.map((a) => a.association_code)}
        // Its own name for them (AQHA's Skill Level), where one body has any.
        levelsLabel={leveled.length === 1 ? eligibilityName(leveled[0]) : undefined}
        initialSection={section ? SECTION_ALIASES[section] : undefined}
      />
    </main>
  );
}

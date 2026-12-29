import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchAssociations, fetchPointSystemOwners, fetchPointSystems } from '@/lib/api';
import { getAuthHeaders } from '@/lib/backend-fetch';
import OrganizationPicker from '../_lib/OrganizationPicker';
import PointSystemsManager, { type AssociationOption } from './PointSystemsManager';

const PATH = '/admin/point-systems';

/**
 * Points systems (migrations 147, 148) — the charts that turn posted placings
 * into high-point points. For a show manager or secretary this is one
 * organization's own templates: empty until they make one, reusable at every
 * show they set up, and invisible to every other organization. Somebody in
 * several picks which one above them (`?company=`), as on Show Rules and
 * Divisions & Events, and what they make there is that one's. GaitDesk ships no
 * charts of its own (migration 224). A GaitDesk admin, who is in no
 * organization, sees every organization's in one list.
 */
export default async function AdminPointSystemsPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string }>;
}) {
  const { company: companyParam } = await searchParams;
  const session = await auth();
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === 'ADMIN';
  const headers = await getAuthHeaders();
  const [systems, owners, associations] = await Promise.all([
    fetchPointSystems(headers),
    fetchPointSystemOwners(headers),
    isAdmin ? fetchAssociations(headers ?? undefined).catch(() => [] as AssociationOption[]) : [],
  ]);
  const company = isAdmin ? null : (owners.find((o) => o.id === companyParam) ?? owners[0] ?? null);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Points Systems' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          {company ? `${company.name} Points Systems` : 'Points Systems'}
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          {isAdmin
            ? 'How a posted placing becomes high-point points. Each association scores its own way, so enter each chart from its rule book. A show chooses one for its leaderboard, and a season circuit chooses one for its standings. You see every show management organization’s systems. Each one belongs to an organization, and only its people can choose it.'
            : 'Your own high-point charts: how a posted placing becomes points. Make a template once and use it at any show you set up, or for a season circuit. Only people in this organization can see or use its templates.'}
        </p>
      </div>
      {company && <OrganizationPicker path={PATH} companies={owners} currentId={company.id} />}
      <PointSystemsManager
        key={company?.id ?? 'every'}
        initialSystems={company ? systems.filter((s) => s.company_id === company.id) : systems}
        owners={company ? [company] : owners}
        isAdmin={isAdmin}
        associations={(associations as AssociationOption[]).map((a) => ({ id: a.id, code: a.code, name: a.name }))}
      />
    </main>
  );
}

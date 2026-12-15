import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchAssociations, fetchPointSystemOwners, fetchPointSystems } from '@/lib/api';
import { getAuthHeaders } from '@/lib/backend-fetch';
import PointSystemsManager, { type AssociationOption } from './PointSystemsManager';

/**
 * Points systems (migrations 147, 148) — the charts that turn posted placings
 * into high-point points. For a show manager or secretary this is their
 * organization's own templates: empty until they make one, reusable at every
 * show they set up, and invisible to every other organization. GaitDesk ships
 * no charts of its own (migration 224). A GaitDesk admin sees every
 * organization's.
 */
export default async function AdminPointSystemsPage() {
  const session = await auth();
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === 'ADMIN';
  const headers = await getAuthHeaders();
  const [systems, owners, associations] = await Promise.all([
    fetchPointSystems(headers),
    fetchPointSystemOwners(headers),
    isAdmin ? fetchAssociations(headers ?? undefined).catch(() => [] as AssociationOption[]) : [],
  ]);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Points Systems' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Points Systems</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          {isAdmin
            ? 'How a posted placing becomes high-point points. Each association scores its own way, so enter each chart from its rule book. A show chooses one for its leaderboard, and a season circuit chooses one for its standings. You see every show management organization’s systems. Each one belongs to an organization, and only its people can choose it.'
            : 'Your own high-point charts: how a posted placing becomes points. Make a template once and use it at any show you set up, or for a season circuit. Only people in your show management organization can see or use your templates.'}
        </p>
      </div>
      <PointSystemsManager
        initialSystems={systems}
        owners={owners}
        isAdmin={isAdmin}
        associations={(associations as AssociationOption[]).map((a) => ({ id: a.id, code: a.code, name: a.name }))}
      />
    </main>
  );
}

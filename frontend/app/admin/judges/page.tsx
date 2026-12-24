import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchAssociations } from '@/lib/api';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import JudgesManager, { type AssociationOption, type JudgeSearchOptions } from './JudgesManager';

/**
 * The judge registry.
 *
 * A judge is a person, not a line on one show — show setup picks from here and
 * reads the details off the registry rather than restating them, so a
 * correction made here reaches every show that judge has ever worked.
 */
export default async function AdminJudgesPage() {
  const headers = await getAuthHeaders();

  // What the search can be narrowed by, never the judges: there are hundreds,
  // and the page asks for the ones it is after.
  const [options, associations] = await Promise.all([
    (async (): Promise<JudgeSearchOptions | null> => {
      if (!headers) return null;
      const res = await fetch(`${API_URL}/judges/search/options`, { headers, cache: 'no-store' });
      return res.ok ? await readJsonBody(res) : null;
    })(),
    (async (): Promise<AssociationOption[]> => {
      try {
        return await fetchAssociations(headers || undefined);
      } catch {
        return [];
      }
    })(),
  ]);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Judge Registry' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Judge Registry</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          One record per judge, shared by every show they work. Show setup picks
          from this list and displays these details read-only, so a correction
          here reaches all of them.
        </p>
      </div>
      <JudgesManager options={options} associations={associations} />
    </main>
  );
}

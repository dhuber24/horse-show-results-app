import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchAssociations } from '@/lib/api';
import { getAuthHeaders } from '@/lib/backend-fetch';
import { fetchRegistryOptions } from '@/lib/registry-options';
import JudgesManager, { type AssociationOption, type JudgeSearchOptions } from './JudgesManager';

/**
 * The judge registry.
 *
 * A judge is a person, not a line on one show — show setup picks from here and
 * reads the details off the registry rather than restating them, so a
 * correction made here reaches every show that judge has ever worked.
 */
export default async function AdminJudgesPage() {
  // What the search can be narrowed by, not the judges: there are hundreds, and
  // the page asks for the first of them, or the ones searched for, itself.
  const [options, associations] = await Promise.all([
    fetchRegistryOptions<JudgeSearchOptions>('/judges/search/options'),
    (async (): Promise<AssociationOption[]> => {
      try {
        return await fetchAssociations((await getAuthHeaders()) || undefined);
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
      </div>
      <JudgesManager options={options} associations={associations} />
    </main>
  );
}

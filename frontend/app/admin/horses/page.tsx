import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchRegistryOptions } from '@/lib/registry-options';
import HorsesManager, { type HorseRegistryOptions } from './HorsesManager';

/** The horse registry. `HorsesManager` asks for the first horses itself, and for
 *  the ones searched for, as every registry page does. */
export default async function AdminHorsesPage() {
  const options = await fetchRegistryOptions<HorseRegistryOptions>('/horses/registry/options');

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Horse Registry' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Horse Registry</h1>
      </div>
      <HorsesManager options={options} />
    </main>
  );
}

import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchRegistryOptions } from '@/lib/registry-options';
import TrainersManager, { type TrainerSearchOptions } from './TrainersManager';

/** The trainer registry, listed or not. `TrainersManager` asks for the first
 *  trainers itself, and for the ones searched for, as every registry page does. */
export default async function AdminTrainersPage() {
  const options = await fetchRegistryOptions<TrainerSearchOptions>('/trainers/search/options');

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Trainer Registry' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Trainer Registry</h1>
      </div>
      <TrainersManager options={options} />
    </main>
  );
}

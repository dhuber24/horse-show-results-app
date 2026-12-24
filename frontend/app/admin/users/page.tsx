import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchRegistryOptions } from '@/lib/registry-options';
import UsersManager, { type UserSearchOptions } from './UsersManager';

/** Login accounts and their roles. `UsersManager` asks for the first users
 *  itself, and for the ones searched for, as every registry page does. */
export default async function UsersPage() {
  const options = await fetchRegistryOptions<UserSearchOptions>('/users/search/options');

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Users' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Users</h1>
      </div>
      <UsersManager options={options} />
    </main>
  );
}

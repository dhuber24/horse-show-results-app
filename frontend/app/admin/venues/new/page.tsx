import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import CreateVenueForm from '../../CreateVenueForm';
import Breadcrumbs from '@/components/Breadcrumbs';

/** A GaitDesk admin's. A show manager creates a venue on the Venues page, where
 *  it also goes on their organization's list. */
export default async function NewVenuePage() {
  const session = await auth();
  if ((session?.user as { role?: string } | undefined)?.role !== 'ADMIN') redirect('/admin/venues');
  return (
    <main className="max-w-3xl mx-auto p-6">
      <div className="mb-6">
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Venues', href: '/admin/venues' },
          { label: 'New Venue' },
        ]} />
        <h1 className="text-3xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Add New Venue</h1>
      </div>

      <CreateVenueForm />
    </main>
  );
}

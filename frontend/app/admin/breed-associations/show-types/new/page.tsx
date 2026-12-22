import ShowTypeForm from '../ShowTypeForm';
import Breadcrumbs from '@/components/Breadcrumbs';

export default function NewShowTypePage() {
  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Breed Associations', href: '/admin/breed-associations' },
          { label: 'New Show Type' },
        ]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Add Show Type</h1>
      </div>
      <ShowTypeForm />
    </main>
  );
}

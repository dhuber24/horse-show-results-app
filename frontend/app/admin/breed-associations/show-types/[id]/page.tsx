import { fetchShowType } from '@/lib/api';
import ShowTypeForm from '../ShowTypeForm';
import Breadcrumbs from '@/components/Breadcrumbs';

export default async function EditShowTypePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const showType = await fetchShowType(id);

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Breed Associations', href: '/admin/breed-associations' },
          { label: showType?.name ?? 'Edit Show Type' },
        ]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Edit Show Type</h1>
      </div>
      <ShowTypeForm showType={showType} />
    </main>
  );
}

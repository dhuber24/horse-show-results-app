import Link from 'next/link';
import { getAuthHeaders } from '@/lib/backend-fetch';
import { fetchShows } from '@/lib/api';
import ShowList from '../../ShowList';

export default async function UpcomingShowsPage() {
  const [showsResult] = await Promise.allSettled([getAuthHeaders().catch(() => null).then(fetchShows)]);
  const shows = showsResult.status === 'fulfilled' ? showsResult.value : [];
  const loadError = showsResult.status === 'rejected';
  // Running shows are on Active Shows and finished ones on Past Shows.
  const upcoming = shows.filter((s: any) => s.status === 'PUBLISHED');

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6">
      <Link href="/" className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
        ← Back to Home
      </Link>
      <div className="mt-4 mb-6">
        <h1 className="text-2xl font-bold" style={{ color: 'var(--foreground)' }}>Upcoming Shows</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>Select a show to view classes and results</p>
      </div>
      {loadError && (
        <div className="rounded-lg border p-3 mb-4 text-sm" style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }}>
          Shows are temporarily unavailable while the server finishes starting. Refresh in a moment.
        </div>
      )}
      <ShowList shows={upcoming} />
    </main>
  );
}

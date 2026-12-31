import { redirect } from 'next/navigation';

/**
 * The Entry Fees page is gone: class prices and the show's own fees are set on the Show
 * Fees step, and nowhere else (the owner, 2026-12-30). This is kept only so that old
 * links and bookmarks still land there.
 */
export default async function EntryFeesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/admin/shows/${id}/setup/fees`);
}

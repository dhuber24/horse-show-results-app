import { redirect } from 'next/navigation';

/** The Horses & Riders step became Show Rules (migration 225): an old link
 *  lands on its tab there. */
export default async function HorsesRidersMovedPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/admin/shows/${id}/setup/show-rules?tab=horses`);
}

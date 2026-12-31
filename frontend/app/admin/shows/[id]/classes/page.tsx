import { redirect } from 'next/navigation';

/** The Class Builder was a step of its own here until 2026-12-30. It is the Classes tab of
 *  Divisions, Events & Classes now, and links kept from before still find it. */
export default async function ShowClassesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/admin/shows/${id}/setup/divisions-events?tab=classes`);
}

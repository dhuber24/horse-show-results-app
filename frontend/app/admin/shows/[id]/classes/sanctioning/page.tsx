import { redirect } from 'next/navigation';

/**
 * Sanctioned Classes moved into setup, as Club Fees & Classes.
 *
 * It was its own screen, hanging off the class list, while each club was priced
 * in a box on another. What a club charges and which classes it approves charge
 * nobody without each other, so that step asks both. The clubs themselves are
 * picked on Step 1.
 *
 * A redirect rather than a deletion, the same as `/entries` and `/back-numbers`
 * onto the desk: this path is in show managers' bookmarks and in a season of
 * links, and landing on a 404 is not how somebody learns the screen moved.
 */
export default async function ClassSanctioningPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/admin/shows/${id}/setup/sanctioning`);
}

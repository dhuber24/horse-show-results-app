import Link from 'next/link';

/**
 * Which organization a page is for, for somebody in several: one link each to
 * the same page (`?company=`). Nothing for somebody in one.
 */
export default function OrganizationPicker({
  path,
  companies,
  currentId,
}: {
  /** The page's own address, without a query. */
  path: string;
  companies: { id: string; name: string }[];
  currentId: string;
}) {
  if (companies.length < 2) return null;
  return (
    <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Which organization">
      {companies.map((c) => (
        <Link
          key={c.id}
          href={`${path}?company=${c.id}`}
          aria-current={c.id === currentId ? 'page' : undefined}
          className="text-sm px-3 py-1 rounded-full border"
          style={
            c.id === currentId
              ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)', borderColor: 'var(--accent)' }
              : { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }
          }
        >
          {c.name}
        </Link>
      ))}
    </div>
  );
}

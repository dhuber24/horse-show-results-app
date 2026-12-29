type Props = {
  companies: { id: string; name: string }[];
  /** The one picked; '' while none is. */
  currentId: string;
} & (
  | {
      /** The page's own address, without a query: each is a link to it, `?company=`. */
      path: string;
    }
  | {
      /** For a page that switches in place, keeping what is typed on it. */
      onPick: (id: string) => void;
    }
);

/**
 * Which organization a page is for, for somebody in several: one button each.
 * Nothing for somebody in one.
 *
 * As links they are plain ones, so each organization's page is loaded fresh.
 * With `<Link>`, the browser's Back showed the page as it was before the last
 * save there.
 */
export default function OrganizationPicker(props: Props) {
  const { companies, currentId } = props;
  if (companies.length < 2) return null;
  return (
    <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Which organization">
      {companies.map((c) => {
        const picked = c.id === currentId;
        const look = {
          className: 'text-sm px-3 py-1 rounded-full border',
          style: picked
            ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)', borderColor: 'var(--accent)' }
            : { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' },
        };
        return 'path' in props ? (
          <a key={c.id} href={`${props.path}?company=${c.id}`} aria-current={picked ? 'page' : undefined} {...look}>
            {c.name}
          </a>
        ) : (
          <button key={c.id} type="button" onClick={() => props.onPick(c.id)} aria-pressed={picked} {...look}>
            {c.name}
          </button>
        );
      })}
    </div>
  );
}

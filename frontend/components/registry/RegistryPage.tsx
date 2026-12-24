'use client';

import type { RegistrySearch } from './useRegistrySearch';

/** The parts every registry page is made of: judges, horses, trainers,
 *  exhibitor records, venues and users. A bordered section on top for adding or
 *  for work waiting, then `RegistryFinder`, whose cards print a name and
 *  `RegistryFacts`. */

const muted = { color: 'var(--muted)' } as const;

export function RegistrySection({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="border rounded-lg p-4 space-y-4" style={{ borderColor: 'var(--border)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export interface RegistrySelect<Filters> {
  key: keyof Filters & string;
  label: string;
  /** What the empty choice says: "Any state". */
  any: string;
  choices: [value: string, text: string][];
}

/** Written out, so Tailwind finds them. */
const COLUMNS: Record<number, string> = {
  1: 'sm:grid-cols-1',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
};

interface FinderProps<Row extends { id: string }, Filters extends { q: string }> {
  search: RegistrySearch<Row, Filters>;
  /** "a judge", "judges": the page's own words for what it keeps. */
  one: string;
  many: string;
  /** How many are on file, beside the title. */
  count?: string | null;
  placeholder: string;
  selects: RegistrySelect<Filters>[];
  /** Called when the search is changed by hand. */
  onChange?: () => void;
  isDimmed?: (row: Row) => boolean;
  children: (row: Row) => React.ReactNode;
}

export function RegistryFinder<Row extends { id: string }, Filters extends { q: string }>({
  search,
  one,
  many,
  count,
  placeholder,
  selects,
  onChange,
  isDimmed,
  children,
}: FinderProps<Row, Filters>) {
  const { filters, isFiltered, searching, failed, total, shown, rows } = search;
  const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;

  const change = (changed: Record<string, string>) => {
    onChange?.();
    search.change({ ...filters, ...changed });
  };
  const clear = () => change(Object.fromEntries(Object.keys(filters).map((key) => [key, ''])));

  return (
    <section className="space-y-2">
      <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>
        Find {one}
        {count && <span className="ml-2 text-sm font-normal" style={muted}>{count}</span>}
      </h2>
      <input
        type="search"
        value={filters.q}
        onChange={(e) => change({ q: e.target.value })}
        placeholder={placeholder}
        aria-label={`Search ${many}`}
        className="w-full border rounded px-3 py-2 text-sm"
        style={inputStyle}
      />
      <div className={`grid gap-2 ${selects.length > 1 ? 'grid-cols-2' : ''} ${COLUMNS[selects.length] ?? ''}`}>
        {selects.map((select) => (
          <select
            key={select.key}
            value={filters[select.key] as string}
            onChange={(e) => change({ [select.key]: e.target.value })}
            aria-label={select.label}
            className="w-full min-w-0 border rounded px-3 py-2 text-sm"
            style={inputStyle}
          >
            <option value="">{select.any}</option>
            {select.choices.map(([value, text]) => (
              <option key={value} value={value}>{text}</option>
            ))}
          </select>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 text-xs" style={muted}>
        <p role="status">
          {searching ? (
            isFiltered ? 'Searching…' : 'Loading…'
          ) : failed ? (
            <span style={{ color: 'var(--error-strong)' }}>
              Could not load the {many}.{' '}
              <button type="button" onClick={search.retry} className="underline">Try again</button>
            </span>
          ) : total === 0 ? (
            isFiltered ? `No ${many} match your search.` : `No ${many} on file yet.`
          ) : (
            total !== null && `Showing ${shown} of ${total}`
          )}
        </p>
        {isFiltered && (
          <button type="button" onClick={clear} className="shrink-0 hover:underline">
            Clear
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="border rounded p-4"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--surface)',
                opacity: isDimmed?.(row) ? 0.65 : 1,
              }}
            >
              {children(row)}
            </li>
          ))}
        </ul>
      )}
      {total !== null && shown < total && (
        search.atMost ? (
          <p className="text-sm" style={muted}>Search or choose a filter to see the rest.</p>
        ) : (
          <button
            type="button"
            onClick={search.more}
            disabled={searching}
            title={searching ? 'Searching…' : undefined}
            className="text-sm font-medium underline disabled:opacity-50"
            style={{ color: 'var(--accent)' }}
          >
            Show more
          </button>
        )
      )}
    </section>
  );
}

/** A record's card: its name and facts, with what can be done to it on the right. */
export function RegistryCard({
  name,
  actions,
  children,
}: {
  name: React.ReactNode;
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="space-y-1 min-w-0">
        <p className="font-medium" style={{ color: 'var(--foreground)' }}>{name}</p>
        {children}
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0">{actions}</div>
    </div>
  );
}

const TAG_LOOKS = {
  accent: { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' },
  warning: {
    backgroundColor: 'var(--warning-bg)',
    color: 'var(--warning-strong)',
    border: '1px solid var(--warning-border)',
  },
  muted: { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-deep)', border: '1px solid var(--border)' },
} as const;

/** A word beside a record's name: *Listed*, *Pending*. */
export function RegistryTag({
  tone,
  title,
  children,
}: {
  tone: keyof typeof TAG_LOOKS;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded" style={TAG_LOOKS[tone]} title={title}>
      {children}
    </span>
  );
}

export function RegistryFacts({ children }: { children: React.ReactNode }) {
  return (
    <dl className="text-sm grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1" style={{ color: 'var(--text-deep)' }}>
      {children}
    </dl>
  );
}

/** One line of a card. Nothing on file prints as a dash, or as `none`. */
export function Fact({
  name,
  none = '—',
  wide = false,
  title,
  children,
}: {
  name: string;
  none?: string;
  /** Across both columns. */
  wide?: boolean;
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined} title={title}>
      <dt className="inline text-xs uppercase tracking-wide mr-1" style={muted}>{name}:</dt>
      <dd className="inline break-words">{children || <span style={muted}>{none}</span>}</dd>
    </div>
  );
}

/** "Mar 4, 2026", or a dash. */
export function registryDate(value: string | null): string {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

'use client';

import { useState, type ReactNode } from 'react';
import { DifferentBadge } from '@/components/OrganizationSetting';
import { useStepAutosaveFlush } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';

/**
 * The tab bar of a Show Rules page — an organization's or a show's setup
 * step, three tabs each — and of an organization's Divisions & Events page and
 * a show's step of the same lists (one per tab). One tab is on screen at a time.
 *
 * **Leaving a tab saves it**, the way leaving a setup step does
 * (`StepAutosave`): a tab's form registers what it has unsaved, and a click on
 * another tab waits for that save first. A save that fails stays on the tab
 * with its reason showing, and work that cannot save itself is asked about
 * before it is dropped.
 *
 * The tab rides in the address (`?tab=`), so a refresh lands on the same one.
 *
 * **Drawn as a bar of buttons, the open one filled** (2026-12-15, the owner's
 * request: the underlined tabs read as plain text). Every tab but the open one
 * shows the pointer and lights up under it; the open one does nothing on a
 * click, so it keeps the arrow. While the open tab saves, the others show the
 * wait cursor.
 *
 * **The tabs wrap.** On a phone the counts beside the names pushed the last tab off the
 * edge of a bar that scrolled, the open one included.
 */
export default function RulesTabs<T extends string>({
  tabs,
  labels,
  different = {},
  current,
  onPick,
  idPrefix,
  label,
  children,
}: {
  tabs: readonly T[];
  labels: Record<T, string>;
  /** How many settings on each tab are not the organization's, said beside its name. */
  different?: Partial<Record<T, number>>;
  current: T;
  /** Opens the tab. A page that reads something first resolves once it has, or throws
   *  to stay on this one, having said why. */
  onPick: (tab: T) => void | Promise<void>;
  /** Unique on the page: the tabs' and panel's ids start with it. */
  idPrefix: string;
  /** What the tab bar is, for a screen reader: "Show Rules". */
  label: string;
  children: ReactNode;
}) {
  const flush = useStepAutosaveFlush();
  const [busy, setBusy] = useState(false);

  async function pick(tab: T) {
    if (tab === current || busy) return;
    setBusy(true);
    try {
      await flush();
      await onPick(tab);
    } catch {
      // The reason is on screen, or somebody chose to stay.
      return;
    } finally {
      setBusy(false);
    }
    const params = new URLSearchParams(window.location.search);
    params.set('tab', tab);
    window.history.replaceState(null, '', `?${params.toString()}`);
  }

  return (
    <div className="space-y-4">
      <div
        className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border p-1"
        role="tablist"
        aria-label={label}
        aria-busy={busy}
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}
      >
        {tabs.map((tab) => {
          const active = tab === current;
          const state = active
            ? 'cursor-default shadow-sm'
            : busy
              ? 'cursor-wait text-[color:var(--foreground)]'
              : 'cursor-pointer text-[color:var(--foreground)] hover:bg-[var(--surface)] hover:text-[color:var(--accent)]';
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${idPrefix}-tab-${tab}`}
              aria-selected={active}
              aria-controls={`${idPrefix}-panel-${tab}`}
              onClick={() => void pick(tab)}
              className={`rounded-md px-3 py-2 text-base font-semibold sm:px-5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] focus-visible:ring-offset-2 ${state}`}
              style={active ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' } : undefined}
            >
              {labels[tab]}
              {different[tab] ? (
                <>
                  {' '}
                  <DifferentBadge count={different[tab]} />
                </>
              ) : null}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${idPrefix}-panel-${current}`} aria-labelledby={`${idPrefix}-tab-${current}`}>
        {children}
      </div>
    </div>
  );
}

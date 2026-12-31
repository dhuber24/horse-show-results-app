'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { useTapOrClick } from '@/components/LayoutMode';
import { DifferenceLine, DifferentBadge, differentStyle } from '@/components/OrganizationSetting';
import type { Difference } from '@/lib/organization-settings';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  border: 'var(--border)',
  surface: 'var(--surface)',
} as const;

/** Folds the section a component sits in; nothing outside one. */
const FoldContext = createContext<() => void>(() => {});

/**
 * For a component with a Save button of its own, inside a section it does not
 * render: call what this returns once a save succeeds, and the section folds.
 * Outside a `FoldingSection` it does nothing, so the same component can sit on
 * a page that does not fold.
 */
export function useFoldSection(): () => void {
  return useContext(FoldContext);
}

/**
 * A section of a GaitDesk page that folds — the standard for every section
 * (2026-12-03), so a long page is a column of one-line answers the office opens
 * one at a time:
 *
 * - **Its title folds and unfolds it**, saying *click to hide* or *click to
 *   show* (*tap*, on the mobile layout — `useTapOrClick`). Folded, it shows one line saying where it stands (`summary`) in
 *   place of its hint and controls.
 * - **A section with its own Save button folds once that save succeeds**, and
 *   stays open when it fails, so the reason is in view. Pass `open` and
 *   `onToggle`, start it open, and set it folded in the save's success path —
 *   or, where the Save button is in a component of its own inside the section
 *   (the high point chart), leave the section to itself with `defaultOpen` and
 *   have that component call `useFoldSection()` once it saves.
 * - **A section with no Save button starts folded** — it saves as you go, or it
 *   is a list to look through. Leave `open` out and it keeps its own state,
 *   folded until its title is pressed (`defaultOpen` to start it open). A page
 *   that has to show something folded inside it (an error from leaving the
 *   step) controls it instead.
 *
 * **One with a setting that is different from the show's organization's says so open or
 * folded** (2026-12-30). A section that is one setting takes its `difference`, and is
 * highlighted whole; one with several, each highlighted inside it (`OrganizationSetting`),
 * takes how many are `different`, for beside its title.
 *
 * `framed={false}` is for a section whose contents are cards of their own:
 * open, its title row sits above them without a box around boxes. Folded it is
 * boxed like every other, so a folded page is one column of alike lines.
 */
export default function FoldingSection({
  title,
  difference,
  different = 0,
  hint,
  summary,
  open,
  onToggle,
  defaultOpen = false,
  framed = true,
  children,
}: {
  title: ReactNode;
  /** The section is one setting, and not what the organization has. */
  difference?: Difference;
  /** How many settings inside it are not. */
  different?: number;
  /** Shown under the title while open. */
  hint?: ReactNode;
  /** Where the section stands in one line, shown under the title while folded. */
  summary?: ReactNode;
  /** Controlled: whether it is open. Leave out to let the section keep its own state. */
  open?: boolean;
  /** Controlled: the title was pressed. */
  onToggle?: () => void;
  /** Uncontrolled: start open. A section with no Save button starts folded. */
  defaultOpen?: boolean;
  framed?: boolean;
  children: ReactNode;
}) {
  const tapOrClick = useTapOrClick();
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const isOpen = open ?? ownOpen;
  const toggle = onToggle ?? (() => setOwnOpen((prev) => !prev));
  const fold = () => {
    if (open === undefined) setOwnOpen(false);
    else if (open) onToggle?.();
  };
  const boxed = framed || !isOpen;

  return (
    <section
      className={`space-y-3 ${boxed ? 'rounded-lg border p-4' : ''} ${difference ? 'border-l-4' : ''}`}
      style={
        difference
          ? differentStyle
          : boxed
            ? { borderColor: COLORS.border, backgroundColor: COLORS.surface }
            : undefined
      }
    >
      <div>
        <h2 className="text-sm font-bold uppercase tracking-wide" style={{ color: COLORS.accent }}>
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={toggle}
            className="w-full flex items-center justify-between gap-3 text-left font-bold uppercase tracking-wide"
          >
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{title}</span>
              <DifferentBadge count={different} />
            </span>
            <span aria-hidden="true" className="text-xs font-normal normal-case tracking-normal shrink-0">
              {`${tapOrClick('tap')} to ${isOpen ? 'hide' : 'show'}`}
            </span>
          </button>
        </h2>
        {isOpen
          ? hint && (
              <div className="text-xs mt-1" style={{ color: COLORS.muted }}>
                {hint}
              </div>
            )
          : summary && (
              <div className="text-sm mt-1" style={{ color: COLORS.text }}>
                {summary}
              </div>
            )}
        {difference && (
          <div className="mt-1">
            <DifferenceLine difference={difference} />
          </div>
        )}
      </div>
      {isOpen && <FoldContext.Provider value={fold}>{children}</FoldContext.Provider>}
    </section>
  );
}

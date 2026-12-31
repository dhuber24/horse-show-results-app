'use client';

import type { CSSProperties, ReactNode } from 'react';
import { differenceLine, differencesLine, type Difference } from '@/lib/organization-settings';

/** The box around a setting that is not the organization's. */
export const differentStyle: CSSProperties = {
  borderColor: 'var(--warning-border)',
  borderLeftColor: 'var(--warning)',
  backgroundColor: 'var(--warning-bg)',
};

/** "From the show bill. Your organization’s default setting: not required." */
export function DifferenceLine({ difference }: { difference: Difference }) {
  return (
    <p className="text-xs" style={{ color: 'var(--warning-strong)' }}>
      {differenceLine(difference)}
    </p>
  );
}

/**
 * A setup step's field, highlighted while it is different from what the show's
 * organization has set (`lib/organization-settings.ts`), with the organization's own
 * setting under it.
 *
 * There is nothing to dismiss: put back to the organization's setting, it is
 * highlighted no longer. The field is in the same `<div>` either way, so being
 * highlighted while it is typed in does not make it a new box and lose the cursor.
 */
export default function OrganizationSetting({
  difference,
  saysSo = false,
  children,
}: {
  /** Left out for a field that is the same, and on a page that compares nothing: an
   *  organization's own, or a show of no organization's. */
  difference?: Difference;
  /** The field says itself what is different (`ShowAssociationsQuestion`). */
  saysSo?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={difference ? 'rounded border border-l-4 px-3 py-2 space-y-1.5' : undefined}
      style={difference ? differentStyle : undefined}
    >
      {children}
      {difference && !saysSo && <DifferenceLine difference={difference} />}
    </div>
  );
}

function Pill({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <span
      className="inline-block rounded-full border px-2 py-0.5 text-xs font-medium normal-case tracking-normal whitespace-nowrap"
      style={{ ...differentStyle, borderLeftColor: 'var(--warning-border)', color: 'var(--warning-strong)' }}
      title={title}
    >
      {children}
    </span>
  );
}

/** Beside the name of a section or a tab, for while its fields are out of sight:
 *  "2 different". Nothing where none is. */
export function DifferentBadge({ count }: { count: number }) {
  return count === 0 ? null : <Pill title="Different from your organization’s default settings">{count} different</Pill>;
}

/** Beside a division or an event of the show's that its organization's list has not got:
 *  one off a show bill, or typed for this show. */
export function NotOnList() {
  return (
    <span className="ml-2">
      <Pill>Not on the organization’s list</Pill>
    </span>
  );
}

/** Over a step's fields: how many are different from the organization's, or that none
 *  is. Nothing for a show of no organization's. `line` says it another way. */
export function OrganizationNote({
  organization,
  count,
  line = differencesLine(organization ?? '', count),
}: {
  organization?: string;
  count: number;
  line?: string;
}) {
  if (!organization) return null;
  if (count === 0) {
    return (
      <p role="status" className="text-xs" style={{ color: 'var(--muted)' }}>
        {line}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="rounded border border-l-4 px-3 py-2 text-sm"
      style={{ ...differentStyle, color: 'var(--warning-strong)' }}
    >
      {line}
    </p>
  );
}

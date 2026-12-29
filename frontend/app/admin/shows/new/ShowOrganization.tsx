'use client';

import { useId } from 'react';
import Link from 'next/link';
import OrganizationPicker from '@/app/admin/_lib/OrganizationPicker';
import SearchPicker from '@/app/admin/shows/[id]/desk/SearchPicker';
import ChoosePlanPanel from '@/components/ChoosePlanPanel';
import { PRO_PLUS, type MyFeatures } from '@/lib/show-companies';
import type { ShowOrganization } from '@/lib/show-organizations';

/** Past this many, a list that typing narrows. Only a GaitDesk admin, who is
 *  offered every organization, has so many. */
const MOST_BUTTONS = 12;

const nameOf = (o: ShowOrganization) => (o.personal ? `${o.name} (independent)` : o.name);

/**
 * Which organization a new show is for (the owner's request, 2026-12-28), asked
 * before anything else wherever a show is set up: New Show, and a show bill's
 * upload and confirm pages. Every organization the office works for is there,
 * one that can't set up a show yet included (`OrganizationBlocked`).
 *
 * Somebody in one organization is told which it is, and somebody whose only
 * one is their own is told nothing: it is named after them.
 */
export function OrganizationQuestion({
  organizations,
  value,
  onChange,
  hint,
}: {
  organizations: ShowOrganization[];
  /** '' while it is unanswered. */
  value: string;
  onChange: (id: string) => void;
  /** What the answer does here. */
  hint?: string;
}) {
  const headingId = useId();
  const [only] = organizations;
  if (!only) return null;
  if (organizations.length === 1) {
    return only.personal ? null : (
      <p className="text-sm" style={{ color: 'var(--text-deep)' }}>
        This show is for <span className="font-semibold">{only.name}</span>.{hint && ` ${hint}`}
      </p>
    );
  }
  return (
    <section
      className="p-4 rounded-lg border space-y-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      aria-labelledby={headingId}
    >
      <div>
        <h2 id={headingId} className="text-base font-semibold" style={{ color: 'var(--foreground)' }}>
          Which organization is this show for?
        </h2>
        {hint && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            {hint}
          </p>
        )}
      </div>
      {organizations.length > MOST_BUTTONS ? (
        <SearchPicker
          options={organizations.map((o) => ({ id: o.id, label: nameOf(o) }))}
          value={value}
          onChange={onChange}
          placeholder="Type an organization’s name…"
          ariaLabel="Which organization"
        />
      ) : (
        <OrganizationPicker
          companies={organizations.map((o) => ({ id: o.id, name: nameOf(o) }))}
          currentId={value}
          onPick={onChange}
        />
      )}
    </section>
  );
}

/**
 * In place of the setup, for an organization that can't set up a show yet: the
 * plans, for one on GaitDesk Free or whose Pro+ year ended unpaid, or the show
 * it owes for. `show_setup_company_for` refuses the show either way.
 */
export function OrganizationBlocked({ organization, mine }: { organization: ShowOrganization; mine: MyFeatures }) {
  if (organization.blocked_by === 'settle_up') {
    return (
      <div
        className="rounded-lg border p-5 space-y-3"
        style={{
          borderColor: 'var(--warning-border)',
          backgroundColor: 'var(--warning-bg)',
          color: 'var(--text-deep)',
        }}
      >
        <p className="font-semibold" style={{ color: 'var(--foreground)' }}>
          Settle up your last show first
        </p>
        <p className="text-sm">{organization.blocked_message}</p>
        <Link
          href={`/admin/my-company?tab=subscription&company=${organization.id}`}
          className="inline-block text-sm font-medium px-4 py-2 rounded"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
        >
          Settle up on My Organizations
        </Link>
      </div>
    );
  }
  return (
    <div
      className="rounded-lg border p-5 space-y-4"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
    >
      <p className="text-sm" style={{ color: 'var(--text-deep)' }}>
        {organization.blocked_message}
      </p>
      {/* The page reads the organizations again once one is chosen, and goes on. */}
      <ChoosePlanPanel
        key={organization.id}
        companies={[organization]}
        plans={mine.plans}
        proPlusRequested={mine.upgrade_requests.some((r) => r.feature === PRO_PLUS && r.company_id === organization.id)}
        canBuyOnline={mine.can_pay_online === true}
        buyProPlusLabel={organization.blocked_by === 'pro_plus_lapsed' ? 'Renew Pro+' : undefined}
      />
    </div>
  );
}

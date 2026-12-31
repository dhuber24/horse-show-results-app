'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useStepAutosaveFlush } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import type { AssociationOption } from '@/components/AssociationSelect';
import type { GaitDeskInvoice, SettleUp } from '@/lib/payments';
import type { PlanInfo } from '@/lib/show-companies';
import type { OnlinePayments } from './CompanyBilling';
import DetailsTab from './DetailsTab';
import NewOrganization from './NewOrganization';
import PaymentSettingsTab from './PaymentSettingsTab';
import ShowSettingsTab from './ShowSettingsTab';
import StaffTab from './StaffTab';
import SubscriptionTab from './SubscriptionTab';
import { hasLockedDrafts, type MyCompany, type MyCompanyTab, type ShowDefaults } from './types';

/** What the page loaded for one company besides the company itself. A
 *  failure leaves that piece out rather than taking the page down. */
export type CompanyExtras = {
  invoices: GaitDeskInvoice[];
  online: OnlinePayments | null;
  settleUp: SettleUp | null;
  defaults: ShowDefaults | null;
};

function TabButton({
  label,
  active,
  onClick,
  badge,
  alert = false,
  id,
  controls,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  /** Something waiting on this tab: join requests, invoices to pay, or "!"
   *  for a frozen or held-back company. */
  badge?: string | null;
  alert?: boolean;
  id: string;
  controls: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={active}
      aria-controls={controls}
      onClick={onClick}
      className="px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5"
      style={{
        color: active ? 'var(--foreground)' : 'var(--muted)',
        borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
      }}
    >
      {label}
      {badge && (
        <span
          className="text-xs font-semibold rounded-full px-1.5 min-w-[1.25rem] text-center"
          style={
            alert
              ? { backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }
              : { backgroundColor: 'var(--accent-bg)', color: 'var(--accent-hover)' }
          }
        >
          {badge}
        </span>
      )}
    </button>
  );
}

/**
 * My Organizations, in five tabs (migration 217): the company's **details**, its
 * **staff** and crew, its **show settings** -- what every new show starts with,
 * and how late exhibitors cancel -- its **payment settings**, the Stripe account
 * exhibitors pay online, and its **subscription** to GaitDesk, with the
 * invoices. Somebody in more than one company picks which one first, and makes
 * another there.
 *
 * The tab and company ride in the address (`?tab=&company=`), so a refresh or
 * a shared link lands on the same screen; the page picks the first tab.
 */
export default function MyCompanyTabs({
  initialCompanies,
  extras,
  associations,
  plans,
  canBuyOnline,
  initialTab,
  initialCompanyId,
  stripeReturn,
  stripeCompanyId,
  openInvoiceId,
}: {
  initialCompanies: MyCompany[];
  extras: Record<string, CompanyExtras>;
  /** The breed associations and clubs an organization may put on shows for; null
   *  where they could not be loaded. */
  associations: AssociationOption[] | null;
  plans: PlanInfo[];
  canBuyOnline: boolean;
  initialTab: MyCompanyTab;
  initialCompanyId: string | null;
  stripeReturn: string | null;
  stripeCompanyId: string | null;
  openInvoiceId: string | null;
}) {
  const router = useRouter();
  const flush = useStepAutosaveFlush();
  const [companies, setCompanies] = useState<MyCompany[]>(initialCompanies);
  const [selectedId, setSelectedId] = useState<string | null>(initialCompanyId ?? initialCompanies[0]?.id ?? null);
  const [tab, setTab] = useState<MyCompanyTab>(initialTab);

  // The page reads what each company's tabs need, so it is what loads a new one,
  // and it starts these tabs over (its `key`). One load: a new address is enough.
  const onCreated = (made: MyCompany) => router.push(`/admin/my-company?tab=details&company=${made.id}`);

  const company = companies.find((c) => c.id === selectedId) ?? companies[0];
  if (!company) {
    return (
      <div className="space-y-3">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          You are not in a show management organization yet. Create one to get started.
        </p>
        <NewOrganization onCreated={onCreated} />
      </div>
    );
  }
  const extra = extras[company.id] ?? { invoices: [], online: null, settleUp: null, defaults: null };

  const remember = (nextTab: MyCompanyTab, nextCompany: string) => {
    const params = new URLSearchParams({ tab: nextTab });
    if (companies.length > 1) params.set('company', nextCompany);
    window.history.replaceState(null, '', `?${params.toString()}`);
  };
  /** Another tab, or another organization. Unsaved details are asked about first. */
  const pick = async (nextTab: MyCompanyTab, nextCompany: string) => {
    if (nextTab === tab && nextCompany === company.id) return;
    try {
      await flush();
    } catch {
      return; // Stayed.
    }
    setTab(nextTab);
    setSelectedId(nextCompany);
    remember(nextTab, nextCompany);
  };

  const onChange = (next: MyCompany) => setCompanies((list) => list.map((c) => (c.id === next.id ? next : c)));
  // A new plan changes more than the company: whether Payment Settings may set
  // up Stripe (`plan_allows`) and the plans on offer are read by the page, so
  // read them again. Without this, moving to Pro left Payment Settings saying
  // online payments need Pro until the page was reloaded. So do its details:
  // what shows it puts on decides what its Divisions & Events page offers, and
  // the browser's Back showed that page as it was before the answer.
  const onChangeAndReread = (next: MyCompany) => {
    onChange(next);
    router.refresh();
  };
  const onRemoved = (next: MyCompany[]) => {
    setCompanies(next);
    if (!next.some((c) => c.id === selectedId)) setSelectedId(next[0]?.id ?? null);
  };
  const onDeleted = (next: MyCompany[]) => {
    onRemoved(next);
    // The address may name the one just deleted. Read again: somebody left in
    // none has been given their own back, which nothing here has loaded.
    window.history.replaceState(null, '', '?tab=details');
    router.refresh();
  };

  const owed = extra.invoices.filter((i) => i.status === 'open' || i.status === 'overdue');
  const subscriptionAlert =
    owed.some((i) => i.status === 'overdue') ||
    Boolean(extra.settleUp?.blocked) ||
    Boolean(company.plan?.pro_plus_ended_on) ||
    hasLockedDrafts(company.plan);

  const count = (n: number) => (n > 0 ? String(n) : null);
  const tabs: { key: MyCompanyTab; label: string; badge?: string | null; alert?: boolean }[] = [
    { key: 'details', label: `${company.name} Details` },
    { key: 'staff', label: `${company.name} Staff`, badge: count(company.join_requests.length) },
    { key: 'settings', label: 'Show Settings' },
    { key: 'payments', label: 'Payment Settings' },
    {
      key: 'subscription',
      label: 'Subscription',
      badge: count(owed.length) ?? (subscriptionAlert ? '!' : null),
      alert: subscriptionAlert,
    },
  ];

  let panel: ReactNode;
  if (tab === 'details') {
    panel = (
      <DetailsTab
        key={company.id}
        company={company}
        associations={associations}
        onChange={onChangeAndReread}
        onDeleted={onDeleted}
      />
    );
  } else if (tab === 'staff') {
    panel = <StaffTab key={company.id} company={company} onChange={onChange} onRemoved={onRemoved} />;
  } else if (tab === 'settings') {
    panel = <ShowSettingsTab key={company.id} company={company} defaults={extra.defaults} onChange={onChange} />;
  } else if (tab === 'payments') {
    panel = (
      <PaymentSettingsTab
        key={company.id}
        companyId={company.id}
        online={extra.online}
        stripeReturn={stripeReturn && (!stripeCompanyId || stripeCompanyId === company.id) ? stripeReturn : null}
      />
    );
  } else {
    panel = (
      <SubscriptionTab
        key={company.id}
        company={company}
        plans={plans}
        canBuyOnline={canBuyOnline}
        invoices={extra.invoices}
        online={extra.online}
        settleUp={extra.settleUp}
        openInvoiceId={openInvoiceId}
        onChange={onChangeAndReread}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Which organization">
        {companies.length > 1 && companies.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => void pick(tab, c.id)}
            aria-pressed={c.id === company.id}
            className="text-sm px-3 py-1 rounded-full border"
            style={
              c.id === company.id
                ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)', borderColor: 'var(--accent)' }
                : { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }
            }
          >
            {c.name}
          </button>
        ))}
        <NewOrganization onCreated={onCreated} />
      </div>

      <div className="flex border-b overflow-x-auto" role="tablist" aria-label={`${company.name} sections`} style={{ borderColor: 'var(--border)' }}>
        {tabs.map((t) => (
          <TabButton
            key={t.key}
            id={`my-company-tab-${t.key}`}
            controls={`my-company-panel-${t.key}`}
            label={t.label}
            active={tab === t.key}
            onClick={() => void pick(t.key, company.id)}
            badge={t.badge}
            alert={t.alert}
          />
        ))}
      </div>

      <div role="tabpanel" id={`my-company-panel-${tab}`} aria-labelledby={`my-company-tab-${tab}`}>
        {panel}
      </div>
    </div>
  );
}

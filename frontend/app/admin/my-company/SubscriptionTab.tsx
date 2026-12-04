'use client';

import type { GaitDeskInvoice, SettleUp } from '@/lib/payments';
import type { PlanInfo } from '@/lib/show-companies';
import { Invoices, SettleUpPanel, type OnlinePayments } from './CompanyBilling';
import PlanBlock from './PlanBlock';
import type { MyCompany } from './types';
import { panelClass, panelStyle } from './ui';

/**
 * Subscription: the company's GaitDesk plan -- what it is on, what it
 * includes and how to change it (migrations 169, 175) -- then any finished
 * show it must pay for before setting up the next (173), and GaitDesk's
 * invoices, outstanding and paid (172).
 */
export default function SubscriptionTab({
  company,
  plans,
  canBuyOnline,
  invoices,
  online,
  settleUp,
  openInvoiceId,
  onChange,
}: {
  company: MyCompany;
  plans: PlanInfo[];
  canBuyOnline: boolean;
  invoices: GaitDeskInvoice[];
  online: OnlinePayments | null;
  settleUp: SettleUp | null;
  openInvoiceId: string | null;
  onChange: (next: MyCompany) => void;
}) {
  const canPayOnline = !!online?.configured;
  return (
    <div className="space-y-4">
      <section className={panelClass} style={panelStyle}>
        <PlanBlock company={company} plans={plans} onChange={onChange} canBuyOnline={canBuyOnline} />
        {company.features.length > 0 && (
          <div className="pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
              Included in your plan
            </h3>
            <ul className="mt-1 grid sm:grid-cols-2 gap-x-4 gap-y-0.5 text-sm" style={{ color: 'var(--text-deep)' }}>
              {company.features.map((f) => (
                <li key={f.key}>✓ {f.label}</li>
              ))}
            </ul>
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
              Everyone on {company.name}&apos;s staff can use these.
            </p>
          </div>
        )}
      </section>
      {settleUp && <SettleUpPanel companyId={company.id} settleUp={settleUp} canPayOnline={canPayOnline} />}
      <Invoices companyId={company.id} invoices={invoices} canPayOnline={canPayOnline} openInvoiceId={openInvoiceId} />
    </div>
  );
}

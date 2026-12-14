'use client';

import { OnlinePaymentsPanel, type OnlinePayments } from './CompanyBilling';

/**
 * Payment Settings: the company's own Stripe account, which exhibitors' online
 * payments go to, and who pays the card fee (migration 172). Read live at every
 * show the company runs. What the company pays GaitDesk is Subscription.
 */
export default function PaymentSettingsTab({
  companyId,
  online,
  stripeReturn,
}: {
  companyId: string;
  online: OnlinePayments | null;
  stripeReturn: string | null;
}) {
  if (!online) {
    return (
      <p
        className="text-sm rounded border p-3"
        style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
      >
        Your payment settings could not be loaded. Refresh in a moment.
      </p>
    );
  }
  return <OnlinePaymentsPanel companyId={companyId} initial={online} stripeReturn={stripeReturn} />;
}

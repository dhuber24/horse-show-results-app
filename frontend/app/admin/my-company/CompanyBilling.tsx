'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import BankVerificationNote from '@/components/payments/BankVerificationNote';
import StripePaymentForm from '@/components/payments/StripePaymentForm';
import ToggleSwitch from '@/components/ToggleSwitch';
import { errorMessage } from '@/lib/api-error';
import {
  INVOICE_STATUS_LABEL,
  cardFeeCapLabel,
  cardRateLabel,
  exampleCardFeeCents,
  formatCents,
  type GaitDeskInvoice,
  type PaymentSetup,
  type SettleUp,
} from '@/lib/payments';

/** `OnlinePaymentsOut`: the company's own Stripe account (migration 172). */
export interface OnlinePayments {
  configured: boolean;
  plan_allows: boolean;
  connected: boolean;
  charges_enabled: boolean;
  /** Migration 222: the organization's on/off switch. Off, no show takes a
   *  payment online unless its own setup says so. */
  accepts_online_payments: boolean;
  stripe_account_id?: string | null;
  details_submitted: boolean;
  /** Stripe is waiting on the company for more details, not checking them. */
  details_due?: boolean;
  pass_card_fees: boolean;
  /** Migration 219: the fee the company set for credit card payers -- a
   *  percentage plus a dollar amount, added exactly, with no ceiling. */
  card_fee_percent_bp: number;
  card_fee_fixed_cents: number;
  /** What Stripe charges the company for a card, for comparison. */
  card_percent_bp: number;
  card_fixed_cents: number;
}

const sectionClass = 'border rounded-lg p-4 space-y-4';
const sectionStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)' } as const;
const primaryButton = 'text-sm font-medium px-4 py-2 rounded disabled:opacity-50';
const primaryStyle = { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' } as const;
const secondaryButton = 'text-sm font-medium px-3 py-2 rounded border disabled:opacity-50';
const secondaryStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--accent)' } as const;
const feeInputClass = 'border rounded px-2 py-1 text-sm w-20 text-right';
const feeInputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;

function day(value: string | null): string {
  if (!value) return '';
  return new Date(`${value}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const STATUS_STYLE: Record<GaitDeskInvoice['status'], { backgroundColor: string; color: string }> = {
  open: { backgroundColor: 'var(--accent-bg)', color: 'var(--accent-hover)' },
  overdue: { backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' },
  processing: { backgroundColor: 'var(--warning-bg)', color: 'var(--warning-strong)' },
  paid: { backgroundColor: 'var(--success-bg)', color: 'var(--success-strong)' },
  void: { backgroundColor: 'var(--bg-subtle)', color: 'var(--muted)' },
};

function Note({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return (
    <p className="text-sm" style={{ color: message.ok ? 'var(--success-strong)' : 'var(--error-strong)' }}>
      {message.text}
    </p>
  );
}

// ── Invoices from GaitDesk ───────────────────────────────────────────────────

function InvoiceRow({
  companyId,
  invoice,
  canPayOnline,
  autoOpen = false,
}: {
  companyId: string;
  invoice: GaitDeskInvoice;
  canPayOnline: boolean;
  /** Arrived from the invoice email's link: open its payment straight away. */
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const rowRef = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState(autoOpen);
  const [setup, setSetup] = useState<PaymentSetup | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [verificationUrl, setVerificationUrl] = useState<string | null>(null);
  const payable = invoice.status === 'open' || invoice.status === 'overdue';
  const base = `/api/my-company/${companyId}/invoices/${invoice.id}`;

  const startPaying = async () => {
    setLoading(true);
    setMessage(null);
    const res = await fetch(`${base}/payment`, { cache: 'no-store' }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setLoading(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(json, 'The payment form could not be loaded. Try again.') });
      return;
    }
    setSetup(json as PaymentSetup);
    setOpen(true);
  };

  // Once, on arrival from the email: scroll to the invoice and, when it can be
  // paid online, open its payment form.
  const opened = useRef(false);
  useEffect(() => {
    if (!autoOpen || opened.current) return;
    opened.current = true;
    rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (payable && canPayOnline) void startPaying();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);

  return (
    <li ref={rowRef} className="py-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="font-semibold hover:underline"
            style={{ color: 'var(--foreground)' }}
          >
            {invoice.label}
          </button>
          <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
            Issued {day(invoice.issued_on)} · due {day(invoice.due_on)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>{formatCents(invoice.amount_cents)}</span>
          <span className="text-xs font-medium rounded px-2 py-0.5" style={STATUS_STYLE[invoice.status]}>
            {INVOICE_STATUS_LABEL[invoice.status]}
          </span>
        </div>
      </div>

      {open && (
        <ul className="text-sm space-y-1 pl-3" style={{ color: 'var(--text-deep)' }}>
          {invoice.lines.map((line) => (
            <li key={line.id} className="flex justify-between gap-4">
              <span>
                {line.description}
                {line.exhibitor_count !== null && line.rate_cents !== null && (
                  <span style={{ color: 'var(--muted)' }}>
                    {' '}— {line.exhibitor_count} exhibitors at {formatCents(line.rate_cents)}
                  </span>
                )}
              </span>
              <span>{formatCents(line.amount_cents)}</span>
            </li>
          ))}
          {invoice.note && <li style={{ color: 'var(--muted)' }}>{invoice.note}</li>}
        </ul>
      )}

      {invoice.status === 'paid' && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Paid {day(invoice.paid_on)}
          {invoice.payment_reference ? ` — ${invoice.payment_reference}` : ''}
          {invoice.card_fee_cents > 0 ? `, with a ${formatCents(invoice.card_fee_cents)} card processing fee` : ''}.
        </p>
      )}
      {invoice.status === 'processing' && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Your bank payment is on its way. It takes a few business days to settle, and this invoice shows Paid once it does.
        </p>
      )}

      {payable && !setup && (
        canPayOnline ? (
          <button type="button" onClick={startPaying} disabled={loading} title={loading ? 'Loading…' : undefined} className={secondaryButton} style={secondaryStyle}>
            {loading ? 'Loading…' : 'Pay this invoice'}
          </button>
        ) : (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Pay by check or bank transfer — reply to the invoice email for GaitDesk&apos;s details.
          </p>
        )
      )}

      {payable && setup && (
        <div className="rounded border p-3 space-y-2" style={{ borderColor: 'var(--border)' }}>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Pay by bank transfer for {formatCents(invoice.amount_cents)}, or by card. A credit card adds the{' '}
            {cardRateLabel(setup.card_percent_bp, setup.card_fixed_cents)} processing fee
            {cardFeeCapLabel(setup.card_fee_cap_bp)}; a debit card adds nothing.
          </p>
          <StripePaymentForm
            setup={{ ...setup, pass_card_fees: false }}
            amountLabel={`Invoice ${invoice.label}`}
            quoteUrl={`${base}/quote`}
            payUrl={`${base}/pay`}
            statusUrl={`${base}/payment-status`}
            onDone={(status, url) => {
              setSetup(null);
              setVerificationUrl(status === 'processing' ? url ?? null : null);
              setMessage({
                ok: true,
                text:
                  status === 'processing'
                    ? 'Bank payment started. It settles in a few business days.'
                    : 'Paid — thank you. A receipt is on its way by email.',
              });
              router.refresh();
            }}
          />
        </div>
      )}
      <Note message={message} />
      <BankVerificationNote url={verificationUrl} />
    </li>
  );
}

function InvoiceList({
  companyId,
  invoices,
  canPayOnline,
  openInvoiceId,
}: {
  companyId: string;
  invoices: GaitDeskInvoice[];
  canPayOnline: boolean;
  openInvoiceId: string | null;
}) {
  return (
    <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
      {invoices.map((invoice) => (
        <InvoiceRow
          key={invoice.id}
          companyId={companyId}
          invoice={invoice}
          canPayOnline={canPayOnline}
          autoOpen={invoice.id === openInvoiceId}
        />
      ))}
    </ul>
  );
}

/**
 * GaitDesk's invoices to the company, in two lists: what is still to pay
 * (open, overdue, or a bank payment on its way) and what is paid. A cancelled
 * invoice is kept out of both, folded under the paid ones.
 */
export function Invoices({
  companyId,
  invoices,
  canPayOnline,
  openInvoiceId,
}: {
  companyId: string;
  invoices: GaitDeskInvoice[];
  canPayOnline: boolean;
  openInvoiceId: string | null;
}) {
  const outstanding = invoices.filter((i) => i.status === 'open' || i.status === 'overdue' || i.status === 'processing');
  const paid = invoices.filter((i) => i.status === 'paid');
  const voided = invoices.filter((i) => i.status === 'void');
  const owedCents = outstanding
    .filter((i) => i.status !== 'processing')
    .reduce((sum, i) => sum + i.amount_cents, 0);
  const paidCents = paid.reduce((sum, i) => sum + i.amount_cents, 0);
  const overdue = outstanding.filter((i) => i.status === 'overdue').length;
  // An emailed link to a paid or cancelled invoice still opens it.
  const [showVoided, setShowVoided] = useState(() => voided.some((i) => i.id === openInvoiceId));

  return (
    <>
      <section className={sectionClass} style={sectionStyle}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Outstanding invoices</h2>
            <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
              GaitDesk invoices each show after it runs, and any Pro+ year, net 30. Nothing is ever taken out of your
              exhibitors&apos; payments.
            </p>
          </div>
          {owedCents > 0 && (
            <div className="text-right">
              <div className="text-lg font-semibold tabular-nums" style={{ color: overdue > 0 ? 'var(--error-strong)' : 'var(--foreground)' }}>
                {formatCents(owedCents)}
              </div>
              <div className="text-xs" style={{ color: 'var(--muted)' }}>
                {overdue > 0 ? `${overdue} overdue` : 'to pay'}
              </div>
            </div>
          )}
        </div>
        {outstanding.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Nothing to pay — you&apos;re all settled up.</p>
        ) : (
          <InvoiceList companyId={companyId} invoices={outstanding} canPayOnline={canPayOnline} openInvoiceId={openInvoiceId} />
        )}
      </section>

      <section className={sectionClass} style={sectionStyle}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Paid invoices</h2>
          {paidCents > 0 && (
            <span className="text-sm" style={{ color: 'var(--muted)' }}>
              {formatCents(paidCents)} across {paid.length} {paid.length === 1 ? 'invoice' : 'invoices'}
            </span>
          )}
        </div>
        {paid.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No paid invoices yet.</p>
        ) : (
          <InvoiceList companyId={companyId} invoices={paid} canPayOnline={canPayOnline} openInvoiceId={openInvoiceId} />
        )}
        {voided.length > 0 && (
          <div className="pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <button type="button" onClick={() => setShowVoided((v) => !v)} className="text-sm hover:underline" style={{ color: 'var(--muted)' }}>
              {showVoided ? 'Hide' : 'Show'} {voided.length} cancelled {voided.length === 1 ? 'invoice' : 'invoices'}
            </button>
            {showVoided && (
              <InvoiceList companyId={companyId} invoices={voided} canPayOnline={canPayOnline} openInvoiceId={openInvoiceId} />
            )}
          </div>
        )}
      </section>
    </>
  );
}

// ── Settling up after a show (migration 173) ─────────────────────────────────

/**
 * The finished shows that stop the company setting up its next one until
 * they are paid. "Get the invoice" issues one for the shows not yet invoiced;
 * it then appears under Invoices to pay by card or bank, which lifts the hold
 * at once — or to pay by check, which GaitDesk marks paid when it arrives.
 */
export function SettleUpPanel({ companyId, settleUp, canPayOnline }: { companyId: string; settleUp: SettleUp; canPayOnline: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!settleUp.blocked) return null;

  const getInvoice = async () => {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/my-company/${companyId}/settle-up/invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(json, 'The invoice could not be issued. Try again.') });
      return;
    }
    setMessage({ ok: true, text: `Invoice ${json.label} is ready below.` });
    router.refresh();
  };

  return (
    <section
      className="border rounded-lg p-4 space-y-3"
      style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)' }}
    >
      <div>
        <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Settle up to set up your next show</h2>
        <p className="text-sm mt-1" style={{ color: 'var(--text-deep)' }}>
          These shows have finished and aren&apos;t paid for yet. You can set up another show once they are.
        </p>
      </div>
      <ul className="text-sm space-y-1" style={{ color: 'var(--text-deep)' }}>
        {settleUp.shows.map((show) => (
          <li key={show.show_id} className="flex flex-wrap justify-between gap-2">
            <span>
              <span className="font-medium" style={{ color: 'var(--foreground)' }}>{show.show_name}</span>
              <span style={{ color: 'var(--muted)' }}>
                {' '}— {show.exhibitor_count} exhibitors at {formatCents(show.rate_cents)} ({show.billing_plan_label})
                {show.invoice_label ? ` · on ${show.invoice_label}` : ''}
              </span>
            </span>
            <span className="font-medium tabular-nums">{formatCents(show.amount_cents)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {canPayOnline
          ? 'Pay by card or bank transfer under Invoices and you can carry on straight away. Paying by check? Mail it with the invoice number — GaitDesk marks it paid and unlocks your account when it arrives.'
          : 'Pay by check with the invoice number — GaitDesk marks it paid and unlocks your account when it arrives.'}
      </p>
      {settleUp.can_issue_invoice && (
        <button
          type="button"
          onClick={getInvoice}
          disabled={busy}
          title={busy ? 'Issuing…' : undefined}
          className={primaryButton}
          style={primaryStyle}
        >
          {busy ? 'Issuing…' : 'Get the invoice'}
        </button>
      )}
      <Note message={message} />
    </section>
  );
}

// ── Online payments from exhibitors ──────────────────────────────────────────

/** "2.9" for 290 basis points; "3" for 300. */
function percentText(bp: number): string {
  return String(bp / 100);
}

/** "0.30" for 30 cents. */
function dollarsText(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Hundredths of what was typed -- basis points from "2.9", cents from
 *  "$0.30" -- or null when it isn't a number with at most two decimals.
 *  Blank is zero: a fee may be a percentage alone or a dollar amount alone. */
function hundredths(text: string): number | null {
  const t = text.trim().replace(/^\$/, '').replace(/%$/, '').trim();
  if (t === '') return 0;
  if (!/^\d*(\.\d{0,2})?$/.test(t) || t === '.') return null;
  return Math.round(parseFloat(t) * 100);
}

/** The balances the settings screen works the fee out on, as examples. */
const EXAMPLE_BALANCES_CENTS = [10_000, 50_000];

/** Where an organization runs its own Stripe account. It owns the account, with
 *  the full Stripe Dashboard, so it signs in there itself: Stripe makes no
 *  sign-in link for GaitDesk to hand out, as it does for Express accounts. */
const STRIPE_DASHBOARD_URL = 'https://dashboard.stripe.com/';

function ManageStripe({ accountId }: { accountId?: string | null }) {
  return (
    <div>
      <a
        href={STRIPE_DASHBOARD_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium underline"
        style={{ color: 'var(--accent)' }}
      >
        Manage your Stripe connection ↗
      </a>
      <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
        Opens Stripe in a new tab. Sign in there to change the bank account you are paid to, your business details or
        who can use the account.{accountId && ` Your organization's account is ${accountId}.`}
      </p>
    </div>
  );
}

export function OnlinePaymentsPanel({
  companyId,
  initial,
  stripeReturn,
}: {
  companyId: string;
  initial: OnlinePayments;
  stripeReturn: string | null;
}) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [passFees, setPassFees] = useState(initial.pass_card_fees);
  const [percent, setPercent] = useState(percentText(initial.card_fee_percent_bp));
  const [dollars, setDollars] = useState(dollarsText(initial.card_fee_fixed_cents));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `/api/my-company/${companyId}/online-payments`;

  const connect = async () => {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`${base}/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (!res?.ok || !json?.url) {
      setBusy(false);
      setMessage({ ok: false, text: errorMessage(json, 'Stripe could not be reached. Try again in a moment.') });
      return;
    }
    window.location.href = json.url;
  };

  // Stripe sends the manager back to `?stripe=refresh` when its setup link had
  // expired or was already opened (a link preview can open it first). Stripe's
  // advice is to make a new link and send them straight back, so they never
  // have to find the button again.
  const resumed = useRef(false);
  const resume =
    stripeReturn === 'refresh' && state.configured && state.plan_allows && state.connected && !state.charges_enabled;
  useEffect(() => {
    if (!resume || resumed.current) return;
    resumed.current = true;
    void connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume]);

  // Stripe's charge to the company, shown beside the company's own fee for
  // comparison; the fee exhibitors pay is `feeBp` + `feeCents`.
  const rate = cardRateLabel(state.card_percent_bp, state.card_fixed_cents);
  const feeBp = hundredths(percent);
  const feeCents = hundredths(dollars);
  const feeValid = feeBp !== null && feeCents !== null;
  const rateChanged = feeValid && (feeBp !== state.card_fee_percent_bp || feeCents !== state.card_fee_fixed_cents);
  const changed = passFees !== state.pass_card_fees || (passFees && (rateChanged || !feeValid));
  const saveBlocked = passFees && !feeValid ? 'Enter the fee as numbers, such as 2.9 and 0.30' : null;

  // The switch saves on the press, and only itself: a fee being typed below it
  // is neither saved with it nor lost.
  const toggleOnline = async () => {
    const next = !state.accepts_online_payments;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepts_online_payments: next }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(json, 'Could not save. Try again.') });
      return;
    }
    setState(json as OnlinePayments);
    setMessage({ ok: true, text: next ? 'Online payments are on.' : 'Online payments are off.' });
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      // Absorbing the fee keeps the rate on file for next time.
      body: JSON.stringify(
        passFees
          ? { pass_card_fees: true, card_fee_percent_bp: feeBp, card_fee_fixed_cents: feeCents }
          : { pass_card_fees: false },
      ),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(json, 'Could not save. Try again.') });
      return;
    }
    const saved = json as OnlinePayments;
    setState(saved);
    setPercent(percentText(saved.card_fee_percent_bp));
    setDollars(dollarsText(saved.card_fee_fixed_cents));
    setMessage({ ok: true, text: 'Saved.' });
  };


  let body: ReactNode;
  if (!state.configured) {
    body = <p className="text-sm" style={{ color: 'var(--muted)' }}>Online payment isn&apos;t available on GaitDesk yet. Exhibitors pay the show office as they do today.</p>;
  } else if (!state.plan_allows) {
    body = (
      <p className="text-sm" style={{ color: 'var(--muted)' }}>
        Taking exhibitors&apos; payments online is part of GaitDesk Pro. Move to Pro on the Subscription tab to set it up.
      </p>
    );
  } else if (!state.connected || !state.charges_enabled) {
    body = (
      <div className="space-y-3 text-sm" style={{ color: 'var(--text-deep)' }}>
        <p>
          Exhibitors pay their balance from My Shows, straight into your organization&apos;s own Stripe account — Stripe pays
          it out to your bank, and GaitDesk never handles the money. Stripe charges your account its processing fee
          (usually {rate} a card); you choose below whether credit card payers cover it.
        </p>
        {!state.connected && (
          <p>
            This sets up a new Stripe account just for this organization; it doesn&apos;t connect one you already have, and
            each organization you run gets its own. Already use Stripe? Sign in with that login on Stripe&apos;s page and
            Stripe may offer to reuse your business and bank details. Your existing account carries on as it is, with its own
            payouts and reports.
          </p>
        )}
        {state.connected && (
          <p style={{ color: 'var(--warning-strong)' }}>
            {state.details_due
              ? 'Stripe needs a few more details before you can take payments. Continue setting up Stripe to finish.'
              : state.details_submitted
                ? 'Stripe is checking your details. This usually takes a few minutes — refresh to check.'
                : 'Your Stripe account is not finished yet.'}
          </p>
        )}
        <button type="button" onClick={connect} disabled={busy} title={busy ? 'Opening Stripe…' : undefined} className={primaryButton} style={primaryStyle}>
          {busy ? 'Opening Stripe…' : state.connected ? 'Continue setting up Stripe' : 'Set up Stripe payments'}
        </button>
        {state.connected && state.details_submitted && <ManageStripe accountId={state.stripe_account_id} />}
      </div>
    );
  } else {
    body = (
      <div className="space-y-3 text-sm" style={{ color: 'var(--text-deep)' }}>
        <div className="space-y-1">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-medium" style={{ color: 'var(--foreground)' }}>Accept online payments</span>
            <ToggleSwitch
              on={state.accepts_online_payments}
              onToggle={toggleOnline}
              label={state.accepts_online_payments ? 'On' : 'Off'}
              ariaLabel="Accept online payments"
              disabled={busy}
              title={busy ? 'Saving, please wait…' : undefined}
            />
          </div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Applies to all of your shows immediately, and can also be switched on/off in each show&apos;s setup.
          </p>
        </div>
        <ManageStripe accountId={state.stripe_account_id} />
        {state.accepts_online_payments ? (
          <p style={{ color: 'var(--success-strong)' }}>
            Your Stripe account is connected. Exhibitors at your shows can pay their balance online, and payments are
            recorded on each exhibitor&apos;s account automatically.
          </p>
        ) : (
          <p style={{ color: 'var(--warning-strong)' }}>
            Your Stripe account is connected, but online payments are off. Your shows take no credit card or bank
            payments through GaitDesk, and exhibitors pay the show office, except at a show whose setup turns them on.
          </p>
        )}
        <fieldset className="space-y-2">
          <legend className="font-medium" style={{ color: 'var(--foreground)' }}>Card processing fee</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name={`fees-${companyId}`} checked={!passFees} onChange={() => setPassFees(false)} className="mt-1" />
            <span>Your organization absorbs it. Exhibitors pay their balance and nothing more.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name={`fees-${companyId}`} checked={passFees} onChange={() => setPassFees(true)} className="mt-1" />
            <span>
              Credit card payers pay a fee you set, added to their total. Debit cards and bank transfers are never charged
              a fee.
            </span>
          </label>
          {passFees && (
            <div className="ml-6 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                    aria-label="Fee percentage of the balance"
                    className={feeInputClass}
                    style={feeInputStyle}
                  />
                  <span>%</span>
                </label>
                <span>+</span>
                <label className="flex items-center gap-1">
                  <span>$</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={dollars}
                    onChange={(e) => setDollars(e.target.value)}
                    aria-label="Fee dollar amount"
                    className={feeInputClass}
                    style={feeInputStyle}
                  />
                </label>
              </div>
              {feeValid ? (
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  {EXAMPLE_BALANCES_CENTS.map((balance, i) => (
                    <span key={balance}>
                      {i === 0 ? 'A ' : '; '}
                      {formatCents(balance)} balance paid by credit card comes to{' '}
                      {formatCents(balance + exampleCardFeeCents(balance, feeBp, feeCents))}
                    </span>
                  ))}
                  . For comparison, Stripe charges your organization {rate} a card.
                </p>
              ) : (
                <p className="text-xs" style={{ color: 'var(--error-strong)' }}>
                  Enter the percentage and the dollar amount as numbers, such as 2.9 and 0.30.
                </p>
              )}
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                Your organization is responsible for the fee it charges, including any limits set by your state or the card
                networks (section 8 of the{' '}
                <Link href="/terms" className="underline">
                  Terms of Service
                </Link>
                ).
              </p>
            </div>
          )}
        </fieldset>
        {changed && (
          <button
            type="button"
            onClick={save}
            disabled={busy || saveBlocked !== null}
            title={saveBlocked ?? (busy ? 'Saving…' : undefined)}
            className={primaryButton}
            style={primaryStyle}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>
    );
  }

  return (
    <section className={sectionClass} style={sectionStyle}>
      <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Online payments from exhibitors</h2>
      {body}
      <Note message={message} />
    </section>
  );
}

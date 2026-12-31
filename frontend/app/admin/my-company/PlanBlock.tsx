'use client';

import { useState } from 'react';
import ChoosePlanPanel from '@/components/ChoosePlanPanel';
import BuyProPlus from '@/components/payments/BuyProPlus';
import { errorMessage } from '@/lib/api-error';
import { PRO_PLUS, formatDay, formatRate, type PlanInfo } from '@/lib/show-companies';
import ProShows from './ProShows';
import { hasLockedShows, type MyCompany } from './types';

/**
 * Where the company stands: its plan, a Pro+ year and its end, and the way to
 * change.
 *
 * **Pro+ renews as Pro+** (migration 175): during a year the company may
 * choose Basic or Pro to follow it instead, and go back to renewing Pro+.
 * Once a renewing year has ended unpaid the company is frozen -- no show set
 * up, its unfinished shows locked -- and the chooser opens with both ways
 * out: renew (backdated to the day after the year ended), or Basic or Pro. Basic waits
 * for the shows that were published on Pro+, as any move down does (`lib/plan-move.ts`).
 */
export default function PlanBlock({
  company,
  plans,
  onChange,
  canBuyOnline,
}: {
  company: MyCompany;
  plans: PlanInfo[];
  onChange: (next: MyCompany) => void;
  canBuyOnline: boolean;
}) {
  const plan = company.plan;
  const lapsed = Boolean(plan?.pro_plus_ended_on);
  // A company on Free, frozen or with shows locked has nothing else to do here first, so
  // the chooser is open.
  const [choosing, setChoosing] = useState(
    (plan?.plan === 'free' && !plan?.pro_plus) || lapsed || hasLockedShows(plan),
  );
  const [renewing, setRenewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!plan) return null;
  const year = plan.pro_plus;
  const renews = plan.renews_pro_plus === true;
  // The Terms promise notice of a raise on My Organizations too (section 6).
  const priceNotice = plans.find((p) => p.key === (renews ? PRO_PLUS : plan.plan));
  const afterYear = plans.find((p) => p.key === plan.plan);
  const proPlus = plans.find((p) => p.key === 'pro_plus');
  const proPlusPrice = proPlus?.annual_cents ? formatRate(proPlus.annual_cents) : null;

  /** Back on renewing Pro+, after choosing Basic or Pro to follow the year. */
  async function keepProPlus() {
    setRenewing(true);
    setError(null);
    const res = await fetch(`/api/my-company/${company.id}/plan`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro_plus' }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setRenewing(false);
    if (!res?.ok) {
      setError(errorMessage(body, 'Pro+ could not be set to renew. Try again in a moment.'));
      return;
    }
    onChange(body as MyCompany);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
            Current Plan: {plan.effective_plan_label}
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
            {plan.grant_kind === 'upgrade' ? (
              <>
                GaitDesk has upgraded you to Pro&apos;s features at no extra charge. Your shows are still billed at{' '}
                {plan.plan_label}&apos;s {formatRate(plan.rate_cents)} per exhibitor, after each show.
                {plan.grant_ends_on
                  ? ` It ends ${formatDay(plan.grant_ends_on)}. After that, ${plan.plan_label} without Pro's features.`
                  : ' It has no end date.'}
              </>
            ) : plan.grant_kind ? (
              <>
                GaitDesk has given you this plan, and a show that starts while it runs costs nothing per exhibitor.
                {plan.grant_ends_on
                  ? ` It ends ${formatDay(plan.grant_ends_on)}. After that, ${
                      plan.plan === 'free'
                        ? 'GaitDesk Free — no new shows until you pick a plan.'
                        : `${plan.plan_label} at ${formatRate(plan.rate_cents)} per exhibitor, billed after each show.`
                    }`
                  : ' It has no end date.'}
              </>
            ) : lapsed ? (
              `Your Pro+ year ended ${formatDay(plan.pro_plus_ended_on)} and hasn't been renewed.`
            ) : year && renews ? (
              <>
                {/* What an unpaid renewal does is said in the renewal notice, its last 30 days. */}
                Valid through {formatDay(year.ends_on)}. You are set to auto-renew as Pro+
                {proPlusPrice ? ` for ${proPlusPrice}` : ''}.
              </>
            ) : year ? (
              <>
                Unlimited shows and exhibitors through {formatDay(year.ends_on)}. After that,{' '}
                {plan.plan === 'free'
                  ? 'GaitDesk Free — no new shows until you pick a plan.'
                  : `${plan.plan_label} at ${formatRate(plan.rate_cents)} per exhibitor, billed after each show.`}
              </>
            ) : plan.sets_up_shows ? (
              `${formatRate(plan.rate_cents)} per exhibitor registered to each show, billed after the show.`
            ) : (
              'Build your team for free. Choose Basic or Pro to set up a show — nothing is charged until after it.'
            )}
          </p>
        </div>
        {!choosing && (
          <span className="flex items-center gap-4 flex-wrap">
            {year && !renews && (
              <button
                type="button"
                onClick={keepProPlus}
                disabled={renewing}
                title={renewing ? 'Saving…' : 'Renew Pro+ when this year ends, instead of moving to another plan'}
                className="text-sm hover:underline disabled:opacity-50"
                style={{ color: 'var(--accent)' }}
              >
                {renewing ? 'Saving…' : 'Renew Pro+ instead'}
              </button>
            )}
            <button type="button" onClick={() => setChoosing(true)} className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
              {year ? 'Change your subscription' : 'Change plan'}
            </button>
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}

      {lapsed && (
        <p
          role="status"
          className="text-sm rounded border p-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
        >
          <span className="font-semibold">Your shows are frozen.</span> Until you renew Pro+ or choose another plan,{' '}
          {company.name} can&apos;t set up a show, and nobody can work, sign up for or enter a show of yours that was
          still running or still to come when the year ended. Entries and results are kept. A renewal picks up the day
          after your year ended, so those shows are covered by it.
        </p>
      )}

      {plan.pro_shows && (
        <ProShows
          waiting={plan.pro_shows}
          planLabel={plan.plan_label}
          onDeleted={(id) => {
            const shows = plan.pro_shows!.shows.filter((show) => show.id !== id);
            const pro_shows = shows.length > 0 ? { ...plan.pro_shows!, shows } : null;
            onChange({ ...company, plan: { ...plan, pro_shows } });
          }}
        />
      )}

      {priceNotice?.upcoming_cents != null && (
        <p
          role="status"
          className="text-sm rounded border p-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
        >
          <span className="font-semibold">
            {priceNotice.label} goes to {formatRate(priceNotice.upcoming_cents)}
            {priceNotice.key === PRO_PLUS ? ' a year' : ' per exhibitor'} on {formatDay(priceNotice.upcoming_on)}.
          </span>{' '}
          {priceNotice.key === PRO_PLUS
            ? 'A year already paid for keeps its price.'
            : 'A show that starts before then is billed at the old price.'}
        </p>
      )}

      {year?.renewal_due && (
        <p
          role="status"
          className="text-sm rounded border p-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
        >
          <span className="font-semibold">Your Pro+ year ends {formatDay(year.ends_on)}.</span>{' '}
          {canBuyOnline ? 'Renew now to keep unlimited shows' : 'Renew with GaitDesk to keep unlimited shows'} — the
          next year starts the day after this one ends.{' '}
          {renews ? (
            <>
              Otherwise {company.name}&apos;s shows are frozen from the day after, and nobody can sign up for them,
              until you renew or choose another plan.
            </>
          ) : (
            <>
              Otherwise {company.name} moves to {afterYear?.label ?? plan.plan_label} the day after
              {afterYear && afterYear.rate_cents > 0 ? `, at ${formatRate(afterYear.rate_cents)} per exhibitor` : ''}.
            </>
          )}
        </p>
      )}
      {year?.renewal_due && canBuyOnline && <BuyProPlus companyId={company.id} label="Renew Pro+" />}

      {choosing && (
        <div className="rounded-lg border p-4" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)' }}>
          <ChoosePlanPanel
            heading={
              lapsed
                ? 'Renew Pro+, or choose another plan'
                : plan.plan === 'free' && !year
                  ? 'Choose a plan to set up shows'
                  : year
                    ? 'Follow your Pro+ year with Basic or Pro'
                    : 'Change plan'
            }
            companies={[{ id: company.id, name: company.name, personal: company.personal }]}
            plans={year ? plans.filter((p) => p.key !== 'pro_plus') : plans}
            current={plan.plan === 'free' || renews ? undefined : plan.plan}
            proPlusRequested={Boolean(plan.pro_plus_requested_at)}
            canBuyOnline={canBuyOnline}
            buyProPlusLabel={lapsed ? 'Renew Pro+' : undefined}
            freeBasic={plan.effective_plan === 'basic' && (plan.grant_kind === 'trial' || plan.grant_kind === 'comp')}
            onChosen={(body) => {
              onChange(body as MyCompany);
              setChoosing(false);
            }}
          />
          {!lapsed && (plan.plan !== 'free' || year) && (
            <button type="button" onClick={() => setChoosing(false)} className="mt-3 text-sm hover:underline" style={{ color: 'var(--muted)' }}>
              {year && renews ? 'Keep renewing Pro+' : `Keep ${plan.plan_label}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

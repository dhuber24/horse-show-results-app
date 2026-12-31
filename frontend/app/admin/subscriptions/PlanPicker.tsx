'use client';

import { useState, type ReactNode } from 'react';
import { PlanMoveConfirm, PlanMoveHeld } from '@/components/PlanMoveShows';
import { errorMessage } from '@/lib/api-error';
import { deleting, readPlanMove, type PlanMove } from '@/lib/plan-move';
import { PRO_PLUS, type ColumnPlanKey, type PlanKey, type ShowCompany } from '@/lib/show-companies';
import { planChoiceIsNoChange, planChoiceTitle, planOnToday } from '@/lib/subscriptions';

const CHOICES: { key: PlanKey; label: string }[] = [
  { key: 'free', label: 'Free' },
  { key: 'basic', label: 'Basic' },
  { key: 'pro', label: 'Pro' },
  { key: PRO_PLUS, label: 'Pro+' },
];

/**
 * Moving a company to Free, Basic or Pro (migration 168) -- the one way an
 * admin does it, from a row's buttons and the plan cards under it alike, so
 * both behave the same.
 *
 * **Immediate, unless it is down from Pro and there are shows made on it** (the owner,
 * 2026-12-30): the move waits for one that is published or in progress, and deletes the
 * drafts, so `dialog` names them first. Moving it to Pro answers its upgrade requests,
 * server-side. `pending` is the plan just pressed, so the choice shows on the press and
 * settles on the company the endpoint returns.
 */
export function usePlanChange(
  company: ShowCompany,
  onChange: (company: ShowCompany) => void,
  onError: (message: string | null) => void,
) {
  const [pending, setPending] = useState<ColumnPlanKey | null>(null);
  const [asking, setAsking] = useState<{ plan: ColumnPlanKey; move: PlanMove } | null>(null);
  const url = `/api/show-companies/${company.id}`;
  const labelOf = (plan: ColumnPlanKey) => `GaitDesk ${CHOICES.find((c) => c.key === plan)?.label ?? plan}`;

  async function choose(plan: ColumnPlanKey) {
    // While Pro+ renews, the plan the company already holds is still a choice:
    // pressing it stops the renewal (migration 175).
    if ((plan === company.plan && !company.renews_pro_plus) || pending) return;
    setPending(plan);
    onError(null);
    if (plan !== 'pro') {
      const move = await readPlanMove(url, plan);
      if (!move || move.held_by.length > 0 || move.deletes.length > 0) {
        setPending(null);
        if (move) setAsking({ plan, move });
        else onError(`${company.name}'s shows could not be checked, so its plan was not changed. Try again in a moment.`);
        return;
      }
    }
    await save(plan, null);
  }

  async function save(plan: ColumnPlanKey, move: PlanMove | null) {
    setPending(plan);
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, ...deleting(move) }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok) onChange(body as ShowCompany);
    else onError(errorMessage(body, `${company.name} could not be moved to ${labelOf(plan)}.`));
    setPending(null);
    setAsking(null);
  }

  let dialog: ReactNode = null;
  if (asking && asking.move.held_by.length > 0)
    dialog = (
      <PlanMoveHeld
        organization={company.name}
        planLabel={labelOf(asking.plan)}
        heldBy={asking.move.held_by}
        onClose={() => setAsking(null)}
      />
    );
  else if (asking)
    dialog = (
      <PlanMoveConfirm
        organization={company.name}
        planLabel={labelOf(asking.plan)}
        move={asking.move}
        busy={pending !== null}
        onConfirm={() => void save(asking.plan, asking.move)}
        onCancel={() => setAsking(null)}
      />
    );

  return { pending, choose, dialog };
}

/**
 * Which GaitDesk plan a company is on, as a row's control on Manage
 * Subscriptions. The button lit is what it is on today (`planOnToday`), Pro+
 * included; during a Pro+ year or a comp or trial, Free, Basic and Pro say what
 * follows it, and the row's own line says which.
 *
 * **Pro+ is a button like the others, but opens the form that starts a year**
 * (`onProPlus`) rather than moving the company on the press: a year has a payment
 * to record, and started on credit it issues an invoice and emails the company's
 * managers, which is too much for one misplaced click.
 */
export default function PlanPicker({
  company,
  onChange,
  onError,
  onProPlus,
}: {
  company: ShowCompany;
  onChange: (company: ShowCompany) => void;
  onError: (message: string | null) => void;
  onProPlus: () => void;
}) {
  const { pending, choose, dialog } = usePlanChange(company, onChange, onError);
  const current = pending ?? planOnToday(company);
  const lapsed = Boolean(company.pro_plus_lapsed_since);

  return (
    <>
      {dialog}
      <div
        role="radiogroup"
        aria-label={`GaitDesk plan for ${company.name}`}
        className="inline-flex rounded-lg border p-0.5"
        style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-subtle)' }}
      >
        {CHOICES.map((choice) => {
          const on = current === choice.key;
          const isProPlus = choice.key === PRO_PLUS;
          const accented = choice.key === 'pro' || isProPlus;
          return (
            <button
              key={choice.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => (isProPlus ? onProPlus() : choose(choice.key as ColumnPlanKey))}
              disabled={pending !== null || planChoiceIsNoChange(company, choice.key)}
              title={pending !== null ? 'Saving…' : planChoiceTitle(company, choice.key, choice.label)}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                pending !== null ? 'disabled:cursor-wait' : 'disabled:cursor-default'
              }`}
              style={
                on && isProPlus && lapsed
                  ? { backgroundColor: 'var(--warning-bg)', color: 'var(--warning-strong)' }
                  : on
                    ? { backgroundColor: accented ? 'var(--accent)' : 'var(--surface)', color: accented ? 'var(--accent-foreground)' : 'var(--foreground)' }
                    : { color: 'var(--muted)' }
              }
            >
              {choice.label}
            </button>
          );
        })}
      </div>
    </>
  );
}

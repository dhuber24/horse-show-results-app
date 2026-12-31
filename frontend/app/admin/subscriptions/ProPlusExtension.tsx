'use client';

import { useState } from 'react';
import { formatDay, type ShowCompany, type Subscription } from '@/lib/show-companies';
import { canExtend, extendedThrough, MOST_DAYS_TO_ADD } from '@/lib/subscriptions';

/** What `ProPlusYears` sends a change with: true once it is saved and on the screen. */
type Send = (url: string, init: RequestInit, fallback: string) => Promise<boolean>;

/**
 * A GaitDesk admin running a Pro+ year on for a number of days (migration 264; the owner,
 * 2026-12-31). It is how an organization whose renewal is unpaid gets its shows and their
 * sign-ups back without paying it. The last year only; the day it would end is shown as the
 * number is typed, and it can be taken back.
 */
export default function ProPlusExtension({
  company,
  year,
  busy,
  send,
}: {
  company: ShowCompany;
  year: Subscription;
  busy: boolean;
  send: Send;
}) {
  const [asking, setAsking] = useState<'extend' | 'takeBack' | null>(null);
  const [days, setDays] = useState('14');
  if (!canExtend(company, year)) return null;

  const count = /^\d+$/.test(days.trim()) ? Number(days) : 0;
  const valid = count >= 1 && count <= MOST_DAYS_TO_ADD;
  const url = `/api/show-companies/${company.id}/subscriptions/${year.id}/extension`;
  const link = 'text-sm hover:underline disabled:opacity-50';

  async function extend() {
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: count }),
    };
    if (await send(url, init, 'The year could not be extended.')) setAsking(null);
  }

  async function takeBack() {
    if (await send(url, { method: 'DELETE' }, 'The extension could not be taken back.')) setAsking(null);
  }

  if (asking === 'extend') {
    return (
      <form
        className="w-full space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void extend();
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-1" style={{ color: 'var(--text-deep)' }}>
            <span className="block font-medium">Days to add</span>
            <input
              type="number"
              min={1}
              max={MOST_DAYS_TO_ADD}
              step={1}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="w-24 border rounded px-2 py-1.5 text-sm"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
            />
          </label>
          <p role="status" className="text-sm font-medium pb-1.5" style={{ color: 'var(--foreground)' }}>
            {valid
              ? `Through ${formatDay(extendedThrough(year.ends_on, count))}`
              : `Type a number of days, 1 to ${MOST_DAYS_TO_ADD}`}
          </p>
        </div>
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          {company.pro_plus_lapsed_since ? 'Its shows unfreeze and take sign-ups again until then. ' : ''}
          No charge. The next year starts the day after. Its show managers are emailed.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={busy || !valid}
            title={busy ? 'Saving…' : valid ? undefined : 'Type a number of days'}
            className="px-4 py-2 rounded text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
          >
            {busy ? 'Saving…' : 'Extend the year'}
          </button>
          <button type="button" onClick={() => setAsking(null)} className={link} style={{ color: 'var(--muted)' }}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  if (asking === 'takeBack') {
    return (
      <p className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" style={{ color: 'var(--text-deep)' }}>
        The year ends {formatDay(year.extended_from)} again. Nobody is emailed.
        <button
          type="button"
          disabled={busy}
          onClick={takeBack}
          className={`font-medium ${link}`}
          style={{ color: 'var(--error)' }}
        >
          Take it back
        </button>
        <button type="button" onClick={() => setAsking(null)} className={link} style={{ color: 'var(--muted)' }}>
          Keep
        </button>
      </p>
    );
  }

  return (
    <span className="w-full flex flex-wrap gap-x-4 gap-y-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => setAsking('extend')}
        className={`font-medium ${link}`}
        style={{ color: 'var(--accent)' }}
      >
        Extend by a number of days
      </button>
      {year.extended_from && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setAsking('takeBack')}
          className={link}
          style={{ color: 'var(--error)' }}
        >
          Take back the extension
        </button>
      )}
    </span>
  );
}

'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { divisionLabel } from '@/lib/division-label';

/**
 * The riders' ages each division is for (migration 212), set beside the Class
 * Builder because that is where divisions are made.
 *
 * A show bill names its divisions short — "PW", "Jr.", "Sr+" — and gives their
 * ages once, in a legend. Wherever the app shows a division on its own (the
 * Horses & Riders step, high point standings, the show bill's class rows) it
 * prints the ages beside the name, "Jr. (11-13)". The show bill import reads
 * them off the bill; this is where the office adds or corrects them. They are
 * words on the page, not an eligibility check.
 *
 * Folded to a line by default: a show with thirty divisions should not push
 * the class schedule off the screen.
 */

export type DivisionAgeRow = DivisionRow;

type DivisionRow = {
  id: string;
  name: string;
  class_count?: number | null;
  age_min?: number | null;
  age_max?: number | null;
};

type Ages = { min: string; max: string };

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  border: 'var(--border)',
  surface: 'var(--surface)',
} as const;

const asText = (n: number | null | undefined) => (n == null ? '' : String(n));

/** An age as typed: null for blank, NaN for something that is not 1-120. */
function age(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 120 ? n : Number.NaN;
}

function problemOf(name: string, ages: Ages): string | null {
  const min = age(ages.min);
  const max = age(ages.max);
  if (Number.isNaN(min) || Number.isNaN(max)) return `${name}: an age is a whole number from 1 to 120.`;
  if (min != null && max != null && min > max) return `${name}: the youngest age is older than the oldest.`;
  return null;
}

export default function DivisionAgesClient({ showId, divisions }: { showId: string; divisions: DivisionRow[] }) {
  const router = useRouter();
  // Divisions a class runs in; "Unassigned" is the importer's placeholder for
  // a class the bill gave no division, and has no riders' ages of its own.
  const rows = useMemo(
    () => divisions.filter((d) => (d.class_count ?? 0) > 0 && d.name !== 'Unassigned'),
    [divisions],
  );
  const initial = useMemo(
    () => Object.fromEntries(rows.map((d) => [d.id, { min: asText(d.age_min), max: asText(d.age_max) }])),
    [rows],
  ) as Record<string, Ages>;
  const [ages, setAges] = useState<Record<string, Ages>>(initial);
  const [saved, setSaved] = useState<Record<string, Ages>>(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (rows.length === 0) return null;

  const changed = rows.filter(
    (d) => ages[d.id]?.min !== saved[d.id]?.min || ages[d.id]?.max !== saved[d.id]?.max,
  );
  const withAges = rows.filter((d) => {
    const a = saved[d.id];
    return a && (a.min !== '' || a.max !== '');
  }).length;

  const set = (id: string, patch: Partial<Ages>) => {
    setAges((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    setNotice(null);
    setError(null);
  };

  const save = async () => {
    for (const d of changed) {
      const problem = problemOf(d.name, ages[d.id]);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    setError(null);
    const done: Record<string, Ages> = {};
    try {
      for (const d of changed) {
        const res = await fetch(`/api/shows/${showId}/divisions/${d.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ age_min: age(ages[d.id].min), age_max: age(ages[d.id].max) }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          const detail = body?.detail ?? body?.error;
          setError(typeof detail === 'string' ? detail : `Could not save the ages for ${d.name}.`);
          break;
        }
        done[d.id] = ages[d.id];
      }
    } catch {
      setError('Network error — please try again.');
    } finally {
      setBusy(false);
    }
    const count = Object.keys(done).length;
    if (count > 0) {
      setSaved((prev) => ({ ...prev, ...done }));
      setNotice(`Saved the ages for ${count} division${count === 1 ? '' : 's'}.`);
      router.refresh();
    }
  };

  return (
    <section className="mt-6 rounded-lg border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="division-ages"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span>
          <span className="block text-sm font-bold uppercase tracking-wide" style={{ color: COLORS.accent }}>
            Division ages
          </span>
          <span className="block text-xs mt-0.5" style={{ color: COLORS.muted }}>
            {withAges} of {rows.length} division{rows.length === 1 ? '' : 's'} have riders&rsquo; ages
          </span>
        </span>
        <span className="text-xs shrink-0" style={{ color: COLORS.accent }}>
          {open ? 'click to collapse divisions' : 'click to expand divisions'}
        </span>
      </button>

      {open && (
        <div id="division-ages" className="px-4 pb-4 space-y-3">
          <p className="text-xs" style={{ color: COLORS.muted }}>
            Printed beside the division wherever it is shown on its own — &ldquo;Jr. (11-13)&rdquo; — and on the show
            bill. Leave both blank for a division with no age limits, such as Open or a horse&rsquo;s age.
          </p>
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr className="text-xs text-left" style={{ color: COLORS.muted }}>
                  <th className="pr-4 pb-1 font-normal">Division</th>
                  <th className="pr-2 pb-1 font-normal">From age</th>
                  <th className="pr-4 pb-1 font-normal">To age</th>
                  <th className="pb-1 font-normal">Shows as</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const a = ages[d.id] ?? { min: '', max: '' };
                  const min = age(a.min);
                  const max = age(a.max);
                  const valid = !Number.isNaN(min) && !Number.isNaN(max) && !(min != null && max != null && min > max);
                  return (
                    <tr key={d.id}>
                      <td className="pr-4 py-1" style={{ color: COLORS.text }}>
                        {d.name}
                      </td>
                      <td className="pr-2 py-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={120}
                          value={a.min}
                          onChange={(e) => set(d.id, { min: e.target.value })}
                          aria-label={`Youngest rider in ${d.name}`}
                          className="w-16 border rounded px-2 py-1 text-sm"
                          style={{ borderColor: valid ? COLORS.border : 'var(--error)' }}
                        />
                      </td>
                      <td className="pr-4 py-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={120}
                          value={a.max}
                          onChange={(e) => set(d.id, { max: e.target.value })}
                          aria-label={`Oldest rider in ${d.name}`}
                          className="w-16 border rounded px-2 py-1 text-sm"
                          style={{ borderColor: valid ? COLORS.border : 'var(--error)' }}
                        />
                      </td>
                      <td className="py-1 text-xs" style={{ color: COLORS.muted }}>
                        {valid ? divisionLabel(d.name, min, max) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || changed.length === 0}
              className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
              style={{ backgroundColor: COLORS.text, color: 'var(--bg-subtle)' }}
            >
              {busy ? 'Saving…' : 'Save ages'}
            </button>
            {notice && (
              <span className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
                {notice}
              </span>
            )}
          </div>
          {error && (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

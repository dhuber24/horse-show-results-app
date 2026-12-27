'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import { eligibilityName } from '@/lib/membership-cards';
import {
  LEVEL_LABELS,
  LEVEL_ORDER,
  cellKey,
  gridRows,
  rowLabel,
  visibleRows,
  type AssociationLevels,
  type LevelName,
  type LevelSubject,
  type LevelsResponse,
} from '@/lib/levels';

/**
 * A profile's Levels (migration 240): one association's Yes/No answers, class
 * by class, for one show year — the exhibitor's own on their profile, a
 * horse's on the horse's page.
 *
 * **Only the classes reported so far are listed.** Registration asks about the
 * rest when a leveled class is entered, so nobody has to fill in a grid of a
 * hundred classes before they know which shows they are going to. "Add a
 * class" offers the rest from the association's own list.
 *
 * Self-reported: GaitDesk never checks an answer. Read-only for somebody
 * looking at a horse they do not own (`can_edit`). Headed with the
 * association's own name for its levels: AQHA Skill Level (migration 245).
 */
export default function LevelsGrid({
  url,
  subject,
  codes,
  subjectName,
  framed = true,
}: {
  /** `/api/exhibitors/{id}/levels` or `/api/horses/{id}/levels`. */
  url: string;
  subject: LevelSubject;
  /** The associations to show even before anything is answered: the
   *  exhibitor's memberships, the horse's registrations. One with answers is
   *  always shown. */
  codes: string[];
  /** The horse's name, for the words above a horse's grid. */
  subjectName?: string;
  /** False inside a panel that is already a card (the horse page's tab). */
  framed?: boolean;
}) {
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<LevelsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (wanted: number | null) => {
      setLoadError(null);
      try {
        const res = await fetch(wanted ? `${url}?year=${wanted}` : url);
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setLoadError(errorMessage(body, 'Could not load the levels.'));
          return;
        }
        setData(body as LevelsResponse);
        setYear((body as LevelsResponse).show_year);
      } catch {
        setLoadError('Network error — could not load the levels.');
      }
    },
    [url],
  );

  useEffect(() => {
    load(null);
  }, [load]);

  if (loadError) {
    return (
      <p className="text-sm" style={{ color: 'var(--error)' }}>
        {loadError}
      </p>
    );
  }
  if (!data) return null;

  const shown = data.associations.filter((a) => a.answers.length > 0 || codes.includes(a.association_code));
  if (shown.length === 0) return null;

  return (
    <div className="space-y-4">
      {shown.map((association) => (
        <AssociationGrid
          key={`${association.association_id}:${data.show_year}`}
          association={association}
          subject={subject}
          subjectName={subjectName}
          year={data.show_year}
          years={data.years}
          canEdit={data.can_edit}
          url={url}
          framed={framed}
          onYear={(y) => {
            if (y !== year) load(y);
          }}
          onSaved={(next) => setData(next)}
        />
      ))}
    </div>
  );
}

function AssociationGrid({
  association,
  subject,
  subjectName,
  year,
  years,
  canEdit,
  url,
  framed,
  onYear,
  onSaved,
}: {
  association: AssociationLevels;
  subject: LevelSubject;
  subjectName?: string;
  year: number;
  years: number[];
  canEdit: boolean;
  url: string;
  framed: boolean;
  onYear: (year: number) => void;
  onSaved: (next: LevelsResponse) => void;
}) {
  const code = association.association_code;
  const called = `${code} ${eligibilityName(association)}`;
  const rows = useMemo(() => gridRows(association.questions), [association.questions]);
  const saved = useMemo(
    () => new Map(association.answers.map((a) => [cellKey(a), a.eligible] as const)),
    [association.answers],
  );
  // Cells changed here and not saved yet: true, false, or null for "take it away".
  const [draft, setDraft] = useState<Map<string, boolean | null>>(new Map());
  const [added, setAdded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const valueOf = (key: string): boolean | null => (draft.has(key) ? draft.get(key)! : saved.get(key) ?? null);
  const { visible, addable } = useMemo(
    () => visibleRows(rows, (q) => saved.has(cellKey(q)), added),
    [rows, saved, added],
  );

  const setCell = (key: string, value: boolean | null) => {
    setNotice(null);
    setError(null);
    setDraft((prev) => {
      const next = new Map(prev);
      if ((saved.get(key) ?? null) === value) next.delete(key);
      else next.set(key, value);
      return next;
    });
  };

  const save = async () => {
    const questions = new Map(association.questions.map((q) => [cellKey(q), q] as const));
    const answers = Array.from(draft.entries()).flatMap(([key, eligible]) => {
      const q = questions.get(key);
      return q ? [{ division: q.division, class_key: q.class_key, level: q.level, eligible }] : [];
    });
    if (answers.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ association_id: association.association_id, show_year: year, answers }),
      });
      const body = await res.json().catch(() => null);
      setSaving(false);
      if (!res.ok) {
        setError(errorMessage(body, 'Could not save the levels.'));
        return;
      }
      setDraft(new Map());
      setAdded([]);
      setNotice('Saved.');
      onSaved(body as LevelsResponse);
    } catch {
      setSaving(false);
      setError('Network error — please try again.');
    }
  };

  const whose = subject === 'horse' ? `${subjectName ?? 'This horse'}'s` : 'Your';

  return (
    <div
      className={framed ? 'rounded-lg border p-5 space-y-3' : 'space-y-3'}
      style={framed ? { backgroundColor: 'var(--surface)', borderColor: 'var(--border)' } : undefined}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
          {called}
        </h2>
        {years.length > 1 && (
          <div className="flex gap-1" role="group" aria-label="Show year">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => onYear(y)}
                aria-pressed={y === year}
                disabled={draft.size > 0 && y !== year}
                title={draft.size > 0 && y !== year ? 'Save or undo your changes first' : undefined}
                className="px-2 py-0.5 rounded text-sm border disabled:opacity-50"
                style={
                  y === year
                    ? { backgroundColor: 'var(--accent)', borderColor: 'var(--accent)', color: 'var(--bg-subtle)' }
                    : { borderColor: 'var(--border)', color: 'var(--foreground)' }
                }
              >
                {y}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="text-sm" style={{ color: 'var(--muted)' }}>
        {whose} {called} for {year}, class by class, as {code}&rsquo;s Find Your Level shows it. Say Yes where {code}{' '}
        says {subject === 'horse' ? 'the horse is' : 'you are'} eligible. GaitDesk does not check the answers; a show
        office may ask. List only the classes {subject === 'horse' ? 'it shows' : 'you show'} in — registration asks
        about the rest when a class needs it. Level 3 is never asked: anybody may enter it.
        {subject === 'horse' && ' Only the registered owner reports a horse’s levels.'}
      </p>

      {visible.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Nothing reported for {year} yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: 'var(--text-dimmed)' }}>
                <th className="text-left font-medium py-1 pr-2">Class</th>
                {LEVEL_ORDER.map((level) => (
                  <th key={level} className="text-left font-medium py-1 px-2 whitespace-nowrap">
                    {LEVEL_LABELS[level]}
                    {level === 'rookie' && subject === 'exhibitor' && (
                      <span className="block text-xs font-normal">any division</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.key} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <td className="py-1.5 pr-2" style={{ color: 'var(--foreground)' }}>
                    {rowLabel(row)}
                  </td>
                  {LEVEL_ORDER.map((level) => (
                    <td key={level} className="py-1.5 px-2">
                      <Cell
                        question={row.cells[level]}
                        label={`${rowLabel(row)} ${LEVEL_LABELS[level]}`}
                        value={row.cells[level] ? valueOf(cellKey(row.cells[level]!)) : null}
                        canEdit={canEdit}
                        onChange={(value) => setCell(cellKey(row.cells[level]!), value)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          {addable.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) setAdded((prev) => [...prev, e.target.value]);
              }}
              aria-label="Add a class"
              className="max-w-full border rounded px-3 py-1.5 text-sm"
              style={{ borderColor: 'var(--border)' }}
            >
              <option value="">Add a class…</option>
              {addable.map((row) => (
                <option key={row.key} value={row.key}>
                  {rowLabel(row)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={save}
            disabled={draft.size === 0 || saving}
            title={saving ? 'Saving, please wait…' : draft.size === 0 ? 'Nothing changed yet' : undefined}
            className="px-4 py-1.5 rounded text-sm font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {saving ? 'Saving…' : 'Save levels'}
          </button>
          {draft.size > 0 && !saving && (
            <button
              type="button"
              onClick={() => {
                setDraft(new Map());
                setAdded([]);
              }}
              className="text-sm underline"
              style={{ color: 'var(--muted)' }}
            >
              Undo
            </button>
          )}
          {notice && (
            <span className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
              {notice}
            </span>
          )}
        </div>
      )}
      {error && (
        <p className="text-sm" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
    </div>
  );
}

function Cell({
  question,
  label,
  value,
  canEdit,
  onChange,
}: {
  question: { level: LevelName } | undefined;
  label: string;
  value: boolean | null;
  canEdit: boolean;
  onChange: (value: boolean | null) => void;
}) {
  // A level the association does not offer in this class.
  if (!question) return <span style={{ color: 'var(--text-dimmed)' }}>·</span>;
  if (!canEdit) {
    return <span style={{ color: 'var(--foreground)' }}>{value === null ? '—' : value ? 'Yes' : 'No'}</span>;
  }
  return (
    <select
      value={value === null ? '' : value ? 'yes' : 'no'}
      onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'yes')}
      aria-label={label}
      className="border rounded px-2 py-1 text-sm"
      style={{ borderColor: 'var(--border)' }}
    >
      <option value="">—</option>
      <option value="yes">Yes</option>
      <option value="no">No</option>
    </select>
  );
}

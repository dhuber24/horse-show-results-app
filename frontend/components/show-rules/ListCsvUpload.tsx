'use client';

import { useRef, useState } from 'react';
import { withWhose, type ListRow } from '@/lib/company-lists';
import { divisionLabel } from '@/lib/division-label';
import {
  MAX_CSV_BYTES,
  parseListCsv,
  readFileText,
  templateFileName,
  templateHref,
  type ListAxis,
  type ListCsvResult,
  type ListCsvRow,
} from '@/lib/list-csv';

const WORDS: Record<ListAxis, { singular: string; plural: string }> = {
  division: { singular: 'division', plural: 'divisions' },
  event: { singular: 'event', plural: 'events' },
};

/** The most names the preview spells out before "and N more". */
const SHOWN = 40;

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
} as const;

function namesLine(names: string[]): string {
  if (names.length <= SHOWN) return names.join(', ');
  return `${names.slice(0, SHOWN).join(', ')} and ${names.length - SHOWN} more`;
}

/**
 * One list from a CSV file, and the template to fill in (`lib/list-csv.ts`).
 *
 * **Choosing a file changes nothing.** It shows what the file holds — the new
 * names, the ones already on the list, and any line it cannot use with the
 * reason — and *Add* adds the new names in one save. The wrong list's file is
 * refused whole, by its heading.
 */
export default function ListCsvUpload({
  axis,
  held,
  associations,
  onAdd,
}: {
  axis: ListAxis;
  /** The list as it stands. */
  held: ListRow[];
  /** The associations whose names an exported list may put back, by code. */
  associations: string[];
  /** Adds the rows; throws an Error saying why not. */
  onAdd: (rows: ListCsvRow[]) => Promise<void>;
}) {
  const { singular, plural } = WORDS[axis];
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; result: ListCsvResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const count = (n: number) => `${n} ${n === 1 ? singular : plural}`;

  async function choose(chosen: File | undefined) {
    setError(null);
    setNotice(null);
    setFile(null);
    // Cleared at once, so choosing the same file again (fixed) reads it again.
    if (input.current) input.current.value = '';
    if (!chosen) return;
    if (chosen.size > MAX_CSV_BYTES) {
      setError(`${chosen.name} is too large to be a list of ${plural}. Save the list from your spreadsheet as CSV.`);
      return;
    }
    let text: string;
    try {
      text = await readFileText(chosen);
    } catch {
      setError(`${chosen.name} could not be read.`);
      return;
    }
    setFile({ name: chosen.name, result: parseListCsv(axis, text, held, associations) });
  }

  async function add() {
    if (!file) return;
    setAdding(true);
    setError(null);
    try {
      await onAdd(file.result.rows);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : `Could not add the ${plural} from ${file.name}.`);
      return;
    } finally {
      setAdding(false);
    }
    setNotice(`Added ${count(file.result.rows.length)} from ${file.name}.`);
    setFile(null);
  }

  const result = file?.result;
  const shown = (row: ListCsvRow) => {
    const whose = row.association ?? null;
    return axis === 'division' ? divisionLabel(row.name, row.age_min, row.age_max, whose) : withWhose(row.name, whose);
  };

  return (
    <div className="space-y-2 border-t pt-3" style={{ borderColor: COLORS.border }}>
      <p className="text-xs font-medium" style={{ color: COLORS.text }}>
        Or bulk upload a CSV file of {plural}
      </p>
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        {/* The browser's own file box reads as plain text, and its "No file
            chosen" would be wrong here: the box is emptied once a file is
            read. So the input hides inside a button-like label — a click, the
            keyboard and a screen reader all still reach it. */}
        <label
          className={`inline-flex items-center gap-2 rounded bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[color:var(--accent-foreground)] shadow-sm transition-colors ${
            adding ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:bg-[var(--accent-hover)]'
          } has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[color:var(--accent)] has-[:focus-visible]:ring-offset-2`}
        >
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void choose(e.target.files?.[0])}
            disabled={adding}
            className="sr-only"
          />
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
            <path d="M10 3a1 1 0 0 1 .7.3l3.5 3.5a1 1 0 0 1-1.4 1.4L11 6.4V13a1 1 0 1 1-2 0V6.4L7.2 8.2a1 1 0 0 1-1.4-1.4l3.5-3.5A1 1 0 0 1 10 3ZM4 14a1 1 0 0 1 1 1v1h10v-1a1 1 0 1 1 2 0v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z" />
          </svg>
          Choose a CSV file<span className="sr-only"> of {plural}</span>
        </label>
        <a
          href={templateHref(axis)}
          download={templateFileName(axis)}
          className="text-xs underline"
          style={{ color: 'var(--accent)' }}
        >
          Download the {plural} template
        </a>
      </div>
      <p className="text-xs" style={{ color: COLORS.muted }}>
        One {singular} per row
        {axis === 'division' ? ', with the riders’ ages beside it where the division has an age limit' : ''}. Save it
        from your spreadsheet as CSV.
      </p>

      {file && result && (
        <div
          className="rounded border p-3 space-y-2 text-sm"
          style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg }}
          aria-label={`What ${file.name} holds`}
          role="group"
        >
          {result.refused ? (
            <p role="alert" style={{ color: 'var(--error)' }}>
              {file.name}: {result.refused}
            </p>
          ) : (
            <>
              <p style={{ color: COLORS.text }}>
                {result.rows.length === 0 ? (
                  <>
                    {file.name}: no new {plural}.
                  </>
                ) : (
                  <>
                    <span className="font-medium">
                      {file.name}: {count(result.rows.length)} to add
                    </span>{' '}
                    — {namesLine(result.rows.map(shown))}
                  </>
                )}
              </p>
              {result.existing.length > 0 && (
                <p className="text-xs" style={{ color: COLORS.muted }}>
                  Already on your list, left as {result.existing.length === 1 ? 'it is' : 'they are'}:{' '}
                  {namesLine(result.existing)}
                </p>
              )}
              {result.problems.length > 0 && (
                <div className="text-xs space-y-1" style={{ color: 'var(--error)' }}>
                  <p className="font-medium">
                    {result.problems.length === 1 ? 'One line is' : `${result.problems.length} lines are`} not used:
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {result.problems.slice(0, SHOWN).map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                    {result.problems.length > SHOWN && <li>and {result.problems.length - SHOWN} more</li>}
                  </ul>
                </div>
              )}
            </>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            {!result.refused && result.rows.length > 0 && (
              <button
                type="button"
                onClick={() => void add()}
                disabled={adding}
                className="text-sm rounded px-3 py-1.5 font-medium disabled:opacity-50"
                style={{ backgroundColor: COLORS.text, color: COLORS.soft }}
              >
                {adding ? 'Adding…' : `Add ${count(result.rows.length)}`}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFile(null);
                setError(null);
              }}
              disabled={adding}
              className="text-sm rounded px-3 py-1.5 border disabled:opacity-50"
              style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
            >
              {!result.refused && result.rows.length > 0 ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {notice && (
        <p className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
          {notice}
        </p>
      )}
    </div>
  );
}

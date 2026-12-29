'use client';

import { downloadSheet, type SheetValue } from '@/lib/xlsx';

/**
 * Saves the ticked rows of one of an organization's lists as an Excel file (the
 * owner's request, 2026-12-28). Like the Classes tab's *Remove*, it is there only
 * while a row is ticked, and says how many are.
 *
 * The file is made from the rows on the page, so it always matches them.
 */
export default function ExportButton<T>({
  organization,
  list,
  count,
  columns,
  rows,
}: {
  /** Whose list it is, to name the file for. */
  organization: string;
  /** "Divisions": what the sheet is called, and the rest of the file's name. */
  list: string;
  /** A number of rows in words: "3 divisions". */
  count: (n: number) => string;
  /** Each column's heading, and what a row has under it. */
  columns: [heading: string, value: (row: T) => SheetValue][];
  /** The ticked ones. */
  rows: T[];
}) {
  if (rows.length === 0) return null;

  function save() {
    const name = `${organization} ${list}`.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    downloadSheet(`${name.toLowerCase()}.xlsx`, {
      name: list,
      headings: columns.map(([heading]) => heading),
      rows: rows.map((row) => columns.map(([, value]) => value(row))),
    });
  }

  return (
    <button
      type="button"
      onClick={save}
      className="text-sm rounded border px-3 py-1.5"
      style={{ borderColor: 'var(--border)', color: 'var(--foreground)', backgroundColor: 'var(--surface)' }}
    >
      Export {count(rows.length)} to Excel
    </button>
  );
}

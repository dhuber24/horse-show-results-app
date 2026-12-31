/**
 * An organization's divisions or events from a CSV file, and the templates to
 * fill in (the Divisions & Events page, `/admin/divisions-events`).
 *
 * **One file per list.** A division's row is its name and, if wanted, the
 * riders' ages; an event's row is its name. The names are the organization's
 * own: an association's are picked instead (`lib/association-names.ts`), except
 * in an exported list, whose *Association* column says whose each one is.
 *
 * Read forgivingly, since the file is usually a spreadsheet saved as CSV:
 *
 * - The template's heading row is recognised and skipped, and its columns
 *   found by their headings, so an exported list is read too. A file with no
 *   heading, or with a heading over the names alone, is read as names in the
 *   first column and ages in the next two.
 * - Excel's byte-order mark and Windows line endings are allowed for, and a
 *   quoted cell may hold commas, line breaks and doubled quotes.
 * - Blank rows are skipped, and so is a row whose first cell starts with `#`:
 *   the templates explain themselves on such a line.
 *
 * Nothing is added on reading: the page shows what the file holds and adds it
 * on a press. A name the list already has is left alone, and a line that cannot
 * be used is named with the reason, so the office can fix the file and upload it
 * again.
 */
import { UNASSIGNED_LABEL } from '@/lib/class-order';
import { withWhose, type ListRow } from '@/lib/company-lists';
import { divisionKey } from '@/lib/division-label';
import type { AgeBasis } from '@/lib/show-rules';

export type ListAxis = 'division' | 'event';

/** A row to add. An event's ages are always null; its score type is left out
 *  of a file's, and the save works one out from the name. */
export type ListCsvRow = {
  name: string;
  age_min: number | null;
  age_max: number | null;
  default_score_type?: string;
  /** Whose list it is from, by code: left out for one of the organization's own. */
  association?: string;
  /** How that association counts these ages, where not on January 1. */
  age_as_of?: AgeBasis | null;
};

export type ListCsvResult = {
  /** The names to add, in file order, each once. */
  rows: ListCsvRow[];
  /** Names the list already has, as the file spells them, an association's with
   *  whose it is: left alone. */
  existing: string[];
  /** Each line not taken, with why: "Line 4: …". */
  problems: string[];
  /** Set when the whole file is refused — the wrong list's file, or not a
   *  list at all. `rows` is empty then. */
  refused: string | null;
};

/** The most rows a list holds (`MAX_LIST` in `routers/company_show_rules.py`). */
export const MAX_LIST_ROWS = 500;

/** The longest name the page's own boxes take. */
export const MAX_LIST_NAME_LENGTH = 100;

/** A file larger than this is not a list of names. */
export const MAX_CSV_BYTES = 1_000_000;

const WORDS: Record<ListAxis, { singular: string; plural: string; title: string; other: string }> = {
  division: { singular: 'division', plural: 'divisions', title: 'Divisions', other: 'Events' },
  event: { singular: 'event', plural: 'events', title: 'Events', other: 'Divisions' },
};

/** How a name is matched: periods, case and runs of spaces folded away, as the
 *  organization's list save dedupes both lists (`division_key`). */
export const listNameKey = (name: string) => divisionKey(name);

/** A name as typed, tidied: trimmed, inner runs of space made one. */
const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/** A heading cell as matching compares it: lower case, letters and digits. */
const headingKey = (cell: string) => cell.toLowerCase().replace(/[^a-z0-9]/g, '');

const NAME_HEADINGS: Record<ListAxis, string[]> = {
  division: ['Division', 'Divisions', 'Division Name'],
  event: ['Event', 'Events', 'Event Name', 'Discipline', 'Disciplines', 'Event Type'],
};
const ANY_NAME_HEADINGS = ['Name', 'Names'];
const ASSOCIATION_HEADINGS = ['Association'];
const AGE_FROM_HEADINGS = ['Rider Age From', 'Age From', 'From', 'Min Age', 'Minimum Age', 'Youngest'];
const AGE_TO_HEADINGS = ['Rider Age To', 'Age To', 'To', 'Max Age', 'Maximum Age', 'Oldest'];

const keys = (headings: string[]) => new Set(headings.map(headingKey));
const NAME_KEYS: Record<ListAxis, Set<string>> = {
  division: keys([...NAME_HEADINGS.division, ...ANY_NAME_HEADINGS]),
  event: keys([...NAME_HEADINGS.event, ...ANY_NAME_HEADINGS]),
};
const OTHER_LIST_KEYS: Record<ListAxis, Set<string>> = {
  division: keys(NAME_HEADINGS.event),
  event: keys(NAME_HEADINGS.division),
};
const ASSOCIATION_KEYS = keys(ASSOCIATION_HEADINGS);
const AGE_FROM_KEYS = keys(AGE_FROM_HEADINGS);
const AGE_TO_KEYS = keys(AGE_TO_HEADINGS);

/** The cells of each line. RFC 4180 quoting; a line break inside quotes stays
 *  in its cell. Each record carries the line it starts on. */
export function csvRecords(text: string): { line: number; cells: string[] }[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        if (ch === '\n') line += 1;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i += 1;
      cells.push(cell);
      records.push({ line: start, cells });
      cells = [];
      cell = '';
      line += 1;
      start = line;
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    records.push({ line: start, cells });
  }
  return records;
}

/** An age cell: null for blank, NaN for anything but a whole number 1-120. */
function ageCell(value: string | undefined): number | null {
  const text = (value ?? '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= 120 ? n : Number.NaN;
}

/**
 * Reads one list's file. `existing` is the list as it stands, so a name it
 * already has is left alone rather than offered again; `associations` are the
 * codes of those whose names the organization may add. A row marked with anybody
 * else's is the organization's own.
 */
export function parseListCsv(
  axis: ListAxis,
  text: string,
  existing: Pick<ListRow, 'name' | 'association_code'>[],
  associations: string[] = [],
): ListCsvResult {
  const words = WORDS[axis];
  const result: ListCsvResult = { rows: [], existing: [], problems: [], refused: null };
  const records = csvRecords(text).filter(({ cells }) => {
    const first = (cells[0] ?? '').trim();
    return cells.some((c) => c.trim() !== '') && !first.startsWith('#');
  });

  // The heading row, if the file has one, says which column is which.
  let columns = { name: 0, from: 1, to: 2, association: -1 };
  if (records.length > 0) {
    const heading = records[0].cells.map((c) => headingKey(c));
    const nameAt = heading.findIndex((h) => NAME_KEYS[axis].has(h));
    const otherAt = heading.findIndex((h) => OTHER_LIST_KEYS[axis].has(h));
    if (otherAt === 0 || (otherAt > 0 && nameAt < 0)) {
      result.refused = `This file is headed “${records[0].cells[otherAt].trim()}” — upload it under ${words.other}.`;
      return result;
    }
    if (nameAt >= 0) {
      const at = (wanted: Set<string>) => heading.findIndex((h) => wanted.has(h));
      // Headed over the names alone ("Division", the age columns left
      // unlabelled): the ages are where the template has them, not dropped.
      const nameOnly = nameAt === 0 && heading.every((h, i) => i === 0 || h === '');
      if (!nameOnly) {
        columns = { name: nameAt, from: at(AGE_FROM_KEYS), to: at(AGE_TO_KEYS), association: at(ASSOCIATION_KEYS) };
      }
      records.shift();
    }
  }

  // A name is on the list once for each association, and once as its own.
  const keyOf = (name: string, association?: string | null) => `${association ?? ''}|${listNameKey(name)}`;
  const held = new Set(existing.map((row) => keyOf(row.name, row.association_code)));
  const codes = [...associations, ...existing.flatMap((row) => row.association_code ?? [])];
  const taken = new Set<string>();
  for (const { line, cells } of records) {
    const name = tidy(cells[columns.name] ?? '');
    if (!name) {
      result.problems.push(`Line ${line}: no ${words.singular} name.`);
      continue;
    }
    if (name.length > MAX_LIST_NAME_LENGTH) {
      result.problems.push(`Line ${line}: “${name.slice(0, 40)}…” is longer than ${MAX_LIST_NAME_LENGTH} characters.`);
      continue;
    }
    if (listNameKey(name) === listNameKey(UNASSIGNED_LABEL)) {
      result.problems.push(
        `Line ${line}: “${UNASSIGNED_LABEL}” is kept for classes a show bill gave no ${words.singular} — pick another name.`,
      );
      continue;
    }
    const said = (cells[columns.association] ?? '').trim().toLowerCase();
    const listed = codes.find((code) => code.toLowerCase() === said);
    // One of an association's that is not on offer any more can only be there already.
    const association = listed && (associations.includes(listed) || held.has(keyOf(name, listed))) ? listed : undefined;
    const key = keyOf(name, association);
    if (held.has(key)) {
      result.existing.push(withWhose(name, association ?? null));
      continue;
    }
    if (taken.has(key)) {
      result.problems.push(`Line ${line}: “${name}” is in the file twice — the first is used.`);
      continue;
    }
    let ageMin: number | null = null;
    let ageMax: number | null = null;
    if (axis === 'division') {
      ageMin = columns.from >= 0 ? ageCell(cells[columns.from]) : null;
      ageMax = columns.to >= 0 ? ageCell(cells[columns.to]) : null;
      if (Number.isNaN(ageMin) || Number.isNaN(ageMax)) {
        result.problems.push(`Line ${line}: ${name} — a rider age is a whole number from 1 to 120, or blank.`);
        continue;
      }
      if (ageMin != null && ageMax != null && ageMin > ageMax) {
        result.problems.push(`Line ${line}: ${name} — the youngest age is older than the oldest.`);
        continue;
      }
    }
    taken.add(key);
    result.rows.push({ name, age_min: ageMin, age_max: ageMax, ...(association && { association }) });
  }

  if (records.length === 0) {
    result.refused = `This file has no ${words.plural} in it.`;
  } else if (existing.length + result.rows.length > MAX_LIST_ROWS) {
    result.refused = `A list holds at most ${MAX_LIST_ROWS} ${words.plural}; this file would make yours ${
      existing.length + result.rows.length
    }.`;
    result.rows = [];
  }
  return result;
}

/** The template for one list: its heading row, a line saying how to fill it
 *  in, and a few rows to replace. The instruction line asks to be deleted
 *  (the owner's wording, 2026-12-15), and is skipped if it is not: it starts
 *  with `#`. It stays one row — a second, unmarked line would be read as a
 *  name. */
export function csvTemplate(axis: ListAxis): string {
  const lines =
    axis === 'division'
      ? [
          'Division,Rider Age From,Rider Age To',
          '# One division per row. Replace these examples with your own; rider ages may be left blank. Delete this row as well before uploading.',
          'Open,,',
          'Amateur,19,',
          'Jr.,11,13',
        ]
      : [
          'Event',
          '# One event per row. Replace these examples with your own. Delete this row as well before uploading.',
          'Halter',
          'Showmanship',
          'Western Pleasure',
        ];
  return `${lines.join('\r\n')}\r\n`;
}

/** What the downloaded template is called. */
export const templateFileName = (axis: ListAxis) =>
  axis === 'division' ? 'divisions-template.csv' : 'events-template.csv';

/** A link to the template, as a download that needs no request. The byte-order
 *  mark has Excel read it as UTF-8. */
export const templateHref = (axis: ListAxis) =>
  `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csvTemplate(axis)}`)}`;

/** A chosen file's text. */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsText(file);
  });
}

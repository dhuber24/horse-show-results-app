'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessage } from '@/lib/api-error';
import ClassListEditor from './ClassListEditor';
import ReadingPanel, { type Answers, type Reading } from './ReadingPanel';

export type CatalogSummary = {
  breed_association_id: string;
  breed_association_code: string;
  breed_association_name?: string;
  /** breed or club: a club's list (NRHA's) is offered where it sanctions a show. */
  association_type?: string;
  active_count: number;
  /** Of `active_count`, the classes the list gives no code (migration 239). */
  uncoded_count?: number;
  divisions: string[];
  /** Its PDF has a reader of its own. */
  pdf_supported: boolean;
  /** An admin has answered how its PDF is laid out (migration 266). */
  pdf_learned?: boolean;
  last_import: ImportRecord | null;
};

type ImportRecord = {
  id: string;
  filename: string;
  source_year: number | null;
  uploaded_at: string;
  uploaded_by_name: string | null;
  added_count: number;
  changed_count: number;
  retired_count: number;
  unchanged_count: number;
};

type Row = {
  /** Its code, or on a list without codes its division and name: what the
   *  apply step is told to retire. */
  key: string;
  /** Null where the list gives its classes no code (ApHC, FQHR, NRHA, NSBA). */
  code: string | null;
  name: string;
  division: string;
  sort_order: number;
  notes: string | null;
};

type Change = { key: string; code: string | null; before: Row; after: Row; fields: string[] };

/** A class the file states as it was before a correction by hand, and what the
 *  list keeps: null where the class was taken off (migration 249). */
type Kept = { file: Row; kept: Row | null };

type Preview = {
  breed_association_id: string;
  breed_association_code: string;
  filename: string;
  parsed_count: number;
  unchanged_count: number;
  added: Row[];
  changed: Change[];
  retired: Row[];
  kept?: Kept[];
  warnings: string[];
  skipped: string[];
  /** How a PDF with no reader of its own was read. While it needs an answer,
   *  nothing has been compared. */
  reading?: Reading | null;
};

type Result = {
  added_count: number;
  changed_count: number;
  retired_count: number;
  unchanged_count: number;
  active_count: number;
  /** How its PDF is laid out was saved with it. */
  learned: boolean;
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  borderSoft: 'var(--bg-subtle)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
  link: 'var(--accent)',
  added: 'var(--success)',
  retired: 'var(--error-strong)',
} as const;

/** What a changed row's fields are called on screen. */
const FIELDS: Record<string, string> = { code: 'code added', sort_order: 'order' };

function describe(row: Row): string {
  return `${[row.code, row.name].filter(Boolean).join(' ')} (${row.division})`;
}

/** What a file can be, for the association picked. */
function fileHint(catalog: CatalogSummary): string {
  const code = catalog.breed_association_code;
  if (catalog.pdf_supported) {
    return `The ${code} PDF can be read directly. A CSV with code, name, and division columns also works.`;
  }
  const either = `Upload ${code}’s PDF, or a CSV with name and division columns, and a code column if the classes have codes.`;
  return catalog.pdf_learned
    ? `${either} The PDF is read the way you answered last time, and GaitDesk asks only about what is new.`
    : `${either} GaitDesk asks which division each heading in the PDF is, and remembers for the next one. For a scan, or a list without codes, use a CSV.`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function ClassCodeImporter({ catalogs }: { catalogs: CatalogSummary[] }) {
  const router = useRouter();
  const [associationId, setAssociationId] = useState(catalogs[0]?.breed_association_id ?? '');
  const [file, setFile] = useState<File | null>(null);
  // The native file input is driven by a real button rather than shown raw:
  // its own "Choose File" control is a small grey chip that reads as page
  // furniture, and this is the one thing somebody comes to this screen to do.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceYear, setSourceYear] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  /** What was last said about how the PDF was read, sent again to apply it. */
  const [answers, setAnswers] = useState<Answers | null>(null);
  /** The questions are open, though the last reading left none to answer. */
  const [asking, setAsking] = useState(false);
  const [retire, setRetire] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Result | null>(null);
  /** Counts the files applied, so the list below is read again after each. */
  const [applied, setApplied] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const catalog = catalogs.find((c) => c.breed_association_id === associationId) ?? catalogs[0];

  function reset() {
    setPreview(null);
    setAnswers(null);
    setAsking(false);
    setRetire(new Set());
    setResult(null);
    setError(null);
  }

  /** Reads the file, with what the admin has said about it so far. `stillAsking`
   *  keeps the questions open whatever is left of them. */
  async function runPreview(said: Answers | null = null, stillAsking = false) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const body = new FormData();
      body.append('file', file);
      if (said) body.append('answers', JSON.stringify(said));
      const res = await fetch(`/api/admin/standard-classes/${associationId}/preview`, {
        method: 'POST',
        body,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        // The questions stay, with what has been typed, to answer another way.
        if (!said) setPreview(null);
        setError(errorMessage(json, 'Could not read that file.'));
        return;
      }
      setPreview(json);
      setAnswers(said);
      setAsking(stillAsking);
      setRetire(new Set());
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('retire_keys', JSON.stringify(Array.from(retire)));
      if (sourceYear.trim()) body.append('source_year', sourceYear.trim());
      if (answers) body.append('answers', JSON.stringify(answers));
      const res = await fetch(`/api/admin/standard-classes/${associationId}/apply`, {
        method: 'POST',
        body,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(errorMessage(json, 'The import could not be applied.'));
        return;
      }
      reset();
      setResult({ ...json, learned: !!preview.reading });
      setApplied((n) => n + 1);
      router.refresh();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  // Answers are worth keeping for the next PDF even when nothing else changes.
  const nothingToDo =
    preview !== null &&
    preview.added.length === 0 &&
    preview.changed.length === 0 &&
    retire.size === 0 &&
    !answers;

  return (
    <div className="space-y-6">
      {/* ── Pick the association ─────────────────────────────────────────── */}
      <section
        className="rounded border p-4 space-y-4"
        style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
      >
        <div>
          <label
            htmlFor="association"
            className="block text-sm font-medium mb-1"
            style={{ color: COLORS.text }}
          >
            Association
          </label>
          <select
            id="association"
            value={associationId}
            onChange={(e) => {
              setAssociationId(e.target.value);
              setFile(null);
              // Clear the input itself as well: leaving its value behind means
              // re-picking the same file fires no change event, and the button
              // would sit there saying no file is chosen.
              if (fileInputRef.current) fileInputRef.current.value = '';
              reset();
            }}
            className="rounded border px-3 py-2 text-sm"
            style={{ borderColor: COLORS.border, color: COLORS.text }}
          >
            {catalogs.map((c) => (
              <option key={c.breed_association_id} value={c.breed_association_id}>
                {c.breed_association_code}
                {c.breed_association_name && c.breed_association_name !== c.breed_association_code
                  ? ` — ${c.breed_association_name}`
                  : ''}
              </option>
            ))}
          </select>
        </div>

        {catalog && (
          <div className="text-sm" style={{ color: COLORS.muted }}>
            <p>
              <strong style={{ color: COLORS.text }}>
                {catalog.active_count.toLocaleString()}
              </strong>{' '}
              {catalog.uncoded_count && catalog.uncoded_count === catalog.active_count
                ? `approved ${catalog.active_count === 1 ? 'class' : 'classes'}, without codes,`
                : `approved ${catalog.active_count === 1 ? 'code' : 'codes'}`}{' '}
              on file
              {catalog.divisions.length > 0 &&
                ` across ${catalog.divisions.length} ${
                  catalog.divisions.length === 1 ? 'division' : 'divisions'
                }`}
              .
            </p>
            {catalog.last_import ? (
              <p className="mt-1">
                Last loaded {formatDate(catalog.last_import.uploaded_at)} from{' '}
                {catalog.last_import.filename}
                {catalog.last_import.uploaded_by_name
                  ? ` by ${catalog.last_import.uploaded_by_name}`
                  : ''}
                .
              </p>
            ) : (
              <p className="mt-1">No upload recorded yet.</p>
            )}
          </div>
        )}
      </section>

      {catalog && (
        <ClassListEditor
          key={`${catalog.breed_association_id}-${applied}`}
          associationId={catalog.breed_association_id}
          association={catalog.breed_association_code}
          onChanged={() => {
            // A comparison on screen was made against the list as it was.
            reset();
            router.refresh();
          }}
        />
      )}

      {/* ── Upload ───────────────────────────────────────────────────────── */}
      <section
        className="rounded border p-4 space-y-4"
        style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
      >
        <div>
          <input
            id="classfile"
            ref={fileInputRef}
            type="file"
            accept=".pdf,.csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              reset();
            }}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded px-4 py-3 text-sm font-semibold text-left"
            style={{ backgroundColor: COLORS.link, color: 'var(--surface)' }}
          >
            Select a file to compare and update current codes against existing
            codes in GaitDesk
          </button>
          <p className="text-sm mt-2" style={{ color: COLORS.text }}>
            {file ? (
              <>
                <span style={{ color: COLORS.muted }}>Selected: </span>
                <span className="font-medium">{file.name}</span>
              </>
            ) : (
              <span style={{ color: COLORS.muted }}>No file chosen yet.</span>
            )}
          </p>
          <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
            {catalog && fileHint(catalog)}
          </p>
        </div>

        <div>
          <label
            htmlFor="sourceyear"
            className="block text-sm font-medium mb-1"
            style={{ color: COLORS.text }}
          >
            Source year <span style={{ color: COLORS.muted }}>(optional)</span>
          </label>
          <input
            id="sourceyear"
            type="text"
            inputMode="numeric"
            value={sourceYear}
            onChange={(e) => setSourceYear(e.target.value)}
            placeholder="2026"
            className="rounded border px-3 py-2 text-sm w-32"
            style={{ borderColor: COLORS.border, color: COLORS.text }}
          />
          <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
            Recorded against the rows this file adds or changes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runPreview()}
          disabled={!file || busy}
          title={!file ? 'Choose a file first' : undefined}
          className="rounded px-4 py-2 text-sm font-medium border disabled:opacity-50"
          style={{
            borderColor: COLORS.link,
            backgroundColor: file && !busy ? COLORS.link : 'var(--surface)',
            color: file && !busy ? 'var(--surface)' : COLORS.muted,
          }}
        >
          {busy ? 'Reading…' : 'Compare with catalog'}
        </button>
      </section>

      {error && (
        <div
          className="rounded border p-3 text-sm"
          style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
        >
          {error}
        </div>
      )}

      {result && (
        <div
          className="rounded border p-4 text-sm space-y-1"
          style={{ borderColor: COLORS.border, backgroundColor: 'var(--success-bg)', color: COLORS.warn }}
        >
          <p className="font-medium" style={{ color: COLORS.added }}>
            Catalog updated.
          </p>
          <p>
            {result.added_count} added, {result.changed_count} changed,{' '}
            {result.retired_count} retired, {result.unchanged_count} unchanged.{' '}
            {result.active_count.toLocaleString()} codes are now approved.
          </p>
          {result.learned && (
            <p>
              GaitDesk will read {catalog?.breed_association_code}&rsquo;s next PDF the same way, and ask only about what
              is new.
            </p>
          )}
        </div>
      )}

      {preview?.reading && (preview.reading.needs_answer || asking) && (
        <ReadingPanel
          filename={preview.filename}
          association={preview.breed_association_code}
          reading={preview.reading}
          answers={answers}
          agreed={answers !== null && !asking}
          classCount={preview.parsed_count}
          skipped={preview.skipped}
          divisions={catalog?.divisions ?? []}
          busy={busy}
          onReadAgain={(said) => void runPreview(said, true)}
          onAgree={(said) => void runPreview(said)}
        />
      )}

      {preview && !preview.reading?.needs_answer && !asking && <PreviewPanel
        preview={preview}
        onChangeReading={preview.reading ? () => setAsking(true) : undefined}
        retire={retire}
        setRetire={setRetire}
        onApply={apply}
        busy={busy}
        nothingToDo={nothingToDo}
      />}
    </div>
  );
}

function PreviewPanel({
  preview,
  onChangeReading,
  retire,
  setRetire,
  onApply,
  busy,
  nothingToDo,
}: {
  preview: Preview;
  /** Goes back to how the PDF was read; none for a file with nothing to say. */
  onChangeReading?: () => void;
  retire: Set<string>;
  setRetire: (next: Set<string>) => void;
  onApply: () => void;
  busy: boolean;
  nothingToDo: boolean;
}) {
  function toggle(key: string) {
    const next = new Set(retire);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setRetire(next);
  }

  // A list that starts giving codes: what is left without one is gone, or is
  // among the new classes under another name.
  const codeless = preview.retired.filter((row) => !row.code).length;
  const givesCodes = [...preview.added, ...preview.changed.map((c) => c.after)].some((row) => row.code);

  return (
    <section
      className="rounded border p-4 space-y-5"
      style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
    >
      <div>
        <h2 className="text-lg font-semibold" style={{ color: COLORS.text }}>
          {preview.filename}
        </h2>
        <p className="text-sm mt-1" style={{ color: COLORS.muted }}>
          {preview.parsed_count.toLocaleString()} classes read —{' '}
          <strong style={{ color: COLORS.added }}>{preview.added.length} new</strong>,{' '}
          <strong style={{ color: COLORS.warn }}>{preview.changed.length} changed</strong>,{' '}
          <strong style={{ color: COLORS.retired }}>
            {preview.retired.length} missing from this file
          </strong>
          , {preview.unchanged_count.toLocaleString()} unchanged.
        </p>
        {onChangeReading && (
          <button
            type="button"
            onClick={onChangeReading}
            disabled={busy}
            className="text-sm mt-1 underline disabled:opacity-50"
            style={{ color: COLORS.link }}
          >
            Change how this file was read
          </button>
        )}
      </div>

      {preview.warnings.length > 0 && (
        <Notice title="Rows skipped while reading the file" items={preview.warnings} />
      )}
      {preview.skipped.length > 0 && (
        <Notice
          title="Lines the reader could not place"
          hint="Usually page furniture. A long list here means the association changed its layout."
          items={preview.skipped}
        />
      )}

      {(preview.kept ?? []).length > 0 && (
        <Group
          title={`Your corrections, kept (${preview.kept?.length})`}
          hint="This file still says what you corrected, so your version stays."
        >
          <table className="w-full text-sm">
            <tbody>
              {(preview.kept ?? []).map(({ file, kept }) => (
                <tr key={file.key} style={{ borderTop: `1px solid ${COLORS.borderSoft}` }}>
                  <td className="py-2">
                    <div style={{ color: COLORS.muted }}>
                      File: {describe(file)}
                    </div>
                    <div style={{ color: COLORS.text }}>
                      Kept: {kept ? describe(kept) : 'off the list'}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Group>
      )}

      {preview.added.length > 0 && (
        <Group title={`New classes (${preview.added.length})`}>
          <table className="w-full text-sm">
            <tbody>
              {preview.added.map((row) => (
                <tr key={row.key} style={{ borderTop: `1px solid ${COLORS.borderSoft}` }}>
                  <td className="py-1 pr-3 font-mono align-top" style={{ color: COLORS.added }}>
                    {row.code ?? '—'}
                  </td>
                  <td className="py-1 pr-3" style={{ color: COLORS.text }}>
                    {row.name}
                  </td>
                  <td className="py-1 text-right whitespace-nowrap" style={{ color: COLORS.muted }}>
                    {row.division}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Group>
      )}

      {preview.changed.length > 0 && (
        <Group
          title={`Changed (${preview.changed.length})`}
          hint="The stored row is replaced with a new version. The old one stays readable in history."
        >
          <table className="w-full text-sm">
            <tbody>
              {preview.changed.map((change) => (
                <tr
                  key={change.key}
                  style={{ borderTop: `1px solid ${COLORS.borderSoft}` }}
                >
                  <td className="py-2 pr-3 font-mono align-top" style={{ color: COLORS.warn }}>
                    {change.after.code ?? '—'}
                  </td>
                  <td className="py-2">
                    {(change.before.name !== change.after.name ||
                      change.before.division !== change.after.division) && (
                      <div style={{ color: COLORS.muted }}>
                        <span className="line-through">{change.before.name}</span>
                        {change.before.division !== change.after.division && (
                          <span className="ml-2 text-xs">({change.before.division})</span>
                        )}
                      </div>
                    )}
                    <div style={{ color: COLORS.text }}>
                      {change.after.name}
                      {change.before.division !== change.after.division && (
                        <span className="ml-2 text-xs" style={{ color: COLORS.muted }}>
                          ({change.after.division})
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    className="py-2 text-right align-top text-xs whitespace-nowrap"
                    style={{ color: COLORS.muted }}
                  >
                    {change.fields.map((field) => FIELDS[field] ?? field).join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Group>
      )}

      {preview.retired.length > 0 && (
        <Group
          title={`In the catalog, not in this file (${preview.retired.length})`}
          hint={`Nothing here is retired unless you tick it. A class an earlier show ran under still has to resolve on that show's program.${
            givesCodes && codeless > 0
              ? ` ${codeless === 1 ? 'One of these has' : `${codeless} of these have`} no code, and this file gives every class one: look for each under New classes, where it may be worded another way.`
              : ''
          }`}
        >
          <div className="flex items-center gap-3 mb-2">
            <button
              type="button"
              onClick={() => setRetire(new Set(preview.retired.map((r) => r.key)))}
              className="text-xs underline"
              style={{ color: COLORS.link }}
            >
              Tick all
            </button>
            <button
              type="button"
              onClick={() => setRetire(new Set())}
              className="text-xs underline"
              style={{ color: COLORS.link }}
            >
              Clear
            </button>
          </div>
          <table className="w-full text-sm">
            <tbody>
              {preview.retired.map((row) => (
                <tr key={row.key} style={{ borderTop: `1px solid ${COLORS.borderSoft}` }}>
                  <td className="py-1 pr-2 w-6 align-top">
                    <input
                      type="checkbox"
                      checked={retire.has(row.key)}
                      onChange={() => toggle(row.key)}
                      aria-label={`Retire ${row.code ?? row.division} ${row.name}`}
                    />
                  </td>
                  <td className="py-1 pr-3 font-mono align-top" style={{ color: COLORS.retired }}>
                    {row.code ?? '—'}
                  </td>
                  <td className="py-1 pr-3" style={{ color: COLORS.text }}>
                    {row.name}
                  </td>
                  <td className="py-1 text-right whitespace-nowrap" style={{ color: COLORS.muted }}>
                    {row.division}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Group>
      )}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={onApply}
          disabled={busy || nothingToDo}
          title={nothingToDo ? 'This file matches the catalog — nothing to apply' : undefined}
          className="rounded px-4 py-2 text-sm font-medium border disabled:opacity-50"
          style={{
            borderColor: COLORS.link,
            backgroundColor: busy || nothingToDo ? 'var(--surface)' : COLORS.link,
            color: busy || nothingToDo ? COLORS.muted : 'var(--surface)',
          }}
        >
          {busy ? 'Applying…' : 'Apply to catalog'}
        </button>
        <span className="text-xs" style={{ color: COLORS.muted }}>
          {preview.added.length} added, {preview.changed.length} changed,{' '}
          {retire.size} retired.
        </span>
      </div>
    </section>
  );
}

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold" style={{ color: COLORS.text }}>
        {title}
      </h3>
      {hint && (
        <p className="text-xs mt-0.5 mb-1" style={{ color: COLORS.muted }}>
          {hint}
        </p>
      )}
      <div className="overflow-x-auto max-h-80 overflow-y-auto">{children}</div>
    </div>
  );
}

function Notice({
  title,
  hint,
  items,
}: {
  title: string;
  hint?: string;
  items: string[];
}) {
  return (
    <div
      className="rounded border p-3 text-xs"
      style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft, color: COLORS.warn }}
    >
      <p className="font-medium">{title}</p>
      {hint && <p className="mt-0.5">{hint}</p>}
      <ul className="mt-1 space-y-0.5 max-h-32 overflow-y-auto">
        {items.map((item, i) => (
          <li key={i} className="font-mono">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

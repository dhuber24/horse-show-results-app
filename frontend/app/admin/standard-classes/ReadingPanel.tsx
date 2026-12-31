'use client';

import { useState, type ReactNode } from 'react';

export type ReadHeading = {
  /** Empty for classes with no heading over them. */
  text: string;
  /** The division its classes go under, as answered or guessed; null leaves them out. */
  division: string | null;
  answered: boolean;
  class_count: number;
  first: string;
  last: string;
  /** The heading as printed; none where a column gives each class its division. */
  lines: string[];
};

export type CodeQuestion = {
  /** As the file prints it. */
  code: string;
  name: string;
  heading: string;
  why: 'twice' | 'misprint' | 'odd';
  /** What it is filed under so far; null leaves the class out. */
  use: string | null;
  answered: boolean;
};

/** How a PDF with no reader of its own was read (`backend/imports/pdf_layout.py`). */
export type Reading = {
  headings: ReadHeading[];
  codes: CodeQuestion[];
  code_look: string;
  /** The first class, and as it would be with the dash in its code read the other way. */
  example: string;
  other_example: string | null;
  dash_in_code: boolean | null;
  lines: string[];
  not_headings: string[];
  needs_answer: boolean;
};

export type Answers = {
  code_look: string;
  dash_in_code: boolean | null;
  headings: { heading: string; division: string | null }[];
  lines: string[];
  not_headings: string[];
  codes: { code: string; name: string; heading: string; use: string | null }[];
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  link: 'var(--accent)',
} as const;

const FIELD = 'block w-full rounded border px-2 py-1.5 text-sm';

const WHY: Record<CodeQuestion['why'], string> = {
  twice: 'The file gives this code to another class too.',
  misprint: 'The file prints it unlike its other codes.',
  odd: 'It is unlike the file’s other codes.',
};

const classes = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'class' : 'classes'}`;
const keyOf = (q: CodeQuestion) => [q.code, q.name, q.heading].join('\u241f');
const plain = (code: string) => code.replace(/\s+/g, '').toUpperCase();

/** What has been typed over what was read, by heading or class; null leaves it out. */
type Typed = ReadonlyMap<string, string | null>;

/**
 * What GaitDesk needs to know about an association's PDF before comparing it
 * (migration 266): which division each heading is, and what to do with a code
 * that is printed twice or looks misprinted. The answers are saved when the file
 * is applied, and its next PDF asks only about what is new.
 *
 * Saying a line is or is not a heading, or which part of a class is its code,
 * changes how the rest reads, so the file is read again at once
 * (`onReadAgain`). What has been typed stays.
 */
export default function ReadingPanel({
  filename,
  association,
  reading,
  answers,
  agreed,
  classCount,
  skipped,
  divisions,
  busy,
  onReadAgain,
  onAgree,
}: {
  filename: string;
  /** Its code, "FQHR". */
  association: string;
  reading: Reading;
  /** What was last sent, null before anything was. */
  answers: Answers | null;
  /** All of it was agreed to, and this is what that left to settle. */
  agreed: boolean;
  classCount: number;
  /** Lines that are neither a class nor a heading. */
  skipped: string[];
  /** The ones the association's list has now. */
  divisions: string[];
  busy: boolean;
  onReadAgain: (answers: Answers) => void;
  onAgree: (answers: Answers) => void;
}) {
  const [typedDivisions, setTypedDivisions] = useState<Typed>(new Map());
  const [typedCodes, setTypedCodes] = useState<Typed>(new Map());

  const divisionOf = (h: ReadHeading) => {
    const typed = typedDivisions.get(h.text);
    return typed === undefined ? h.division : typed;
  };
  const codeOf = (q: CodeQuestion) => {
    const typed = typedCodes.get(keyOf(q));
    return typed === undefined ? q.use : typed;
  };
  const setDivision = (h: ReadHeading, value: string | null) =>
    setTypedDivisions(new Map(typedDivisions).set(h.text, value));
  const setCode = (q: CodeQuestion, value: string | null) =>
    setTypedCodes(new Map(typedCodes).set(keyOf(q), value));

  // A class under a heading that is left out needs no code.
  const out = new Set(reading.headings.filter((h) => divisionOf(h) === null).map((h) => h.text));
  const codes = reading.codes.filter((q) => !out.has(q.heading));

  const unnamed = reading.headings.filter((h) => divisionOf(h)?.trim() === '').length;
  const used = codes.flatMap((q) => codeOf(q) ?? []).map(plain);
  const shared = used.find((code, i) => code && used.indexOf(code) !== i);
  const missing =
    unnamed > 0
      ? `Name the division for ${unnamed === 1 ? 'one more heading' : `${unnamed} more headings`}, or leave ${unnamed === 1 ? 'its' : 'their'} classes out.`
      : used.includes('')
        ? 'Give every class under Codes to check a code, or leave it out.'
        : shared
          ? `${shared} is on more than one class. Change one of them, or leave a class out.`
          : null;
  // Codes the file has on a class that is not in question.
  const taken = codes.flatMap((q) =>
    agreed && !q.answered && q.use && plain(codeOf(q) ?? '') === plain(q.use) ? q.use : [],
  );

  function readAgain(changes: Partial<Pick<Answers, 'dash_in_code' | 'lines' | 'not_headings'>>) {
    onReadAgain({
      code_look: reading.code_look,
      dash_in_code: reading.dash_in_code,
      headings: answers?.headings ?? [],
      lines: reading.lines,
      not_headings: reading.not_headings,
      codes: answers?.codes ?? [],
      ...changes,
    });
  }

  function agree() {
    onAgree({
      code_look: reading.code_look,
      dash_in_code: reading.dash_in_code,
      headings: reading.headings.map((h) => ({ heading: h.text, division: divisionOf(h)?.trim() ?? null })),
      lines: reading.lines,
      not_headings: reading.not_headings,
      codes: codes.map((q) => ({ code: q.code, name: q.name, heading: q.heading, use: codeOf(q)?.trim() ?? null })),
    });
  }

  const notAHeading = (h: ReadHeading) =>
    readAgain({
      lines: reading.lines.filter((line) => !h.lines.includes(line)),
      not_headings: [...reading.not_headings, ...h.lines.filter((line) => !reading.lines.includes(line))],
    });

  const asHeading = (line: string) =>
    readAgain({
      lines: reading.not_headings.includes(line) ? reading.lines : [...reading.lines, line],
      not_headings: reading.not_headings.filter((other) => other !== line),
    });

  return (
    <section
      className="rounded border p-4 space-y-5"
      style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
      aria-labelledby="reading-heading"
    >
      <div>
        <h2 id="reading-heading" className="text-lg font-semibold" style={{ color: COLORS.text }}>
          Check how {filename} was read
        </h2>
        <p className="text-sm mt-1" style={{ color: COLORS.muted }}>
          {classes(classCount)} read. Check what is below, then compare. GaitDesk keeps your answers for {association}
          &rsquo;s next PDF.
        </p>
      </div>

      {reading.dash_in_code !== null && reading.other_example && (
        <fieldset disabled={busy} className="text-sm space-y-1" style={{ color: COLORS.text }}>
          <legend className="font-semibold">Which part is the code?</legend>
          {/* The dash in the code first, whichever is picked, so neither moves. */}
          {(reading.dash_in_code
            ? [reading.example, reading.other_example]
            : [reading.other_example, reading.example]
          ).map((example) => (
            <label key={example} className="flex items-baseline gap-2">
              <input
                type="radio"
                name="dash-in-code"
                checked={example === reading.example}
                onChange={() => readAgain({ dash_in_code: !reading.dash_in_code })}
              />
              <span>
                <strong className="font-mono">{example.split(' ')[0]}</strong> {example.split(' ').slice(1).join(' ')}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <Asked
        title="Headings"
        hint="Each heading’s classes are filed under the division you give. If a line was taken for a heading by mistake, press Not a heading."
        items={reading.headings}
      >
        {(h) => {
          const label = h.text || 'Classes with no heading';
          const division = divisionOf(h);
          return (
            <Row
              key={h.text}
              title={label}
              about={`${classes(h.class_count)}: ${h.first}${h.class_count > 1 ? ` to ${h.last}` : ''}`}
              field={`Division for ${label}`}
              value={division}
              suggestions="reading-divisions"
              maxLength={100}
              busy={busy}
              onChange={(value) => setDivision(h, value)}
              onLeaveOut={(leave) => setDivision(h, leave ? null : (h.division ?? ''))}
              leaveOut={`Leave out ${label}`}
            >
              {h.lines.length > 0 && (
                <TextButton label={`${label} is not a heading`} disabled={busy} onClick={() => notAHeading(h)}>
                  Not a heading
                </TextButton>
              )}
            </Row>
          );
        }}
      </Asked>
      <datalist id="reading-divisions">
        {divisions.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>

      {codes.length > 0 && (
        <Asked title="Codes to check" hint="Each class needs a code of its own." items={codes}>
          {(q) => (
            <Row
              key={keyOf(q)}
              title={`${q.code} ${q.name}`}
              about={`${q.heading ? `${q.heading}. ` : ''}${WHY[q.why]}`}
              field={`Code for ${q.name}`}
              value={codeOf(q)}
              maxLength={20}
              mono
              busy={busy}
              onChange={(value) => setCode(q, value)}
              onLeaveOut={(leave) => setCode(q, leave ? null : (q.use ?? q.code))}
              leaveOut={`Leave out ${q.code} ${q.name}`}
            />
          )}
        </Asked>
      )}

      {skipped.length > 0 && (
        <Lines
          title={`Lines left out (${skipped.length})`}
          hint="Neither a class nor a heading. If one is a heading, say so and the file is read again."
          lines={skipped}
          action="Use as a heading"
          busy={busy}
          onAct={asHeading}
        />
      )}
      {reading.not_headings.length > 0 && (
        <Lines
          title={`Not headings, as you said (${reading.not_headings.length})`}
          lines={reading.not_headings}
          action="Undo"
          busy={busy}
          onAct={asHeading}
        />
      )}

      {!busy && !missing && taken.length > 0 && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          Another class in the file already has {taken.join(', ')}. Change the code, or leave the class out.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={agree}
          disabled={busy || missing !== null}
          title={missing ?? undefined}
          className="rounded px-4 py-2 text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: COLORS.link, color: 'var(--surface)' }}
        >
          {busy ? 'Reading…' : 'Use this and compare'}
        </button>
        {missing && (
          <span className="text-sm" style={{ color: COLORS.muted }}>
            {missing}
          </span>
        )}
      </div>
    </section>
  );
}

/** What is new first, and what was answered before folded under it. */
function Asked<T extends { answered: boolean }>({
  title,
  hint,
  items,
  children,
}: {
  title: string;
  hint: string;
  items: T[];
  children: (item: T) => ReactNode;
}) {
  const asking = items.filter((item) => !item.answered);
  const before = items.filter((item) => item.answered);
  const all = asking.length === 0 || before.length === 0;
  return (
    <div>
      <h3 className="text-sm font-semibold" style={{ color: COLORS.text }}>
        {title} ({all ? items.length : `${asking.length} new`})
      </h3>
      <p className="text-xs mt-0.5 mb-1" style={{ color: COLORS.muted }}>
        {hint}
      </p>
      <ul>{(all ? items : asking).map(children)}</ul>
      {!all && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm" style={{ color: COLORS.link }}>
            {before.length} answered before
          </summary>
          <ul>{before.map(children)}</ul>
        </details>
      )}
    </div>
  );
}

/** A heading or a class, and the one thing to say about it. */
function Row({
  title,
  about,
  field,
  value,
  suggestions,
  maxLength,
  mono = false,
  busy,
  onChange,
  onLeaveOut,
  leaveOut,
  children,
}: {
  title: string;
  about: string;
  field: string;
  /** Null where it is left out. */
  value: string | null;
  /** The id of a datalist. */
  suggestions?: string;
  maxLength: number;
  mono?: boolean;
  busy: boolean;
  onChange: (value: string) => void;
  onLeaveOut: (leave: boolean) => void;
  leaveOut: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t py-2" style={{ borderColor: COLORS.border }}>
      <div className="grow basis-64 min-w-0 text-sm" style={{ color: COLORS.text }}>
        <span className="font-medium">{title}</span>
        <span className="block text-xs" style={{ color: COLORS.muted }}>
          {about}
        </span>
      </div>
      <div className="grow basis-52 sm:grow-0">
        <input
          aria-label={field}
          value={value ?? ''}
          placeholder={value === null ? 'Left out' : undefined}
          onChange={(e) => onChange(e.target.value)}
          disabled={busy || value === null}
          title={value === null ? 'Untick Leave out to type here' : undefined}
          maxLength={maxLength}
          list={suggestions}
          className={`${FIELD}${mono ? ' font-mono' : ''} disabled:opacity-60`}
          style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)', color: COLORS.text }}
        />
        <div className="mt-1 flex items-center gap-4 text-xs" style={{ color: COLORS.text }}>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              aria-label={leaveOut}
              checked={value === null}
              onChange={(e) => onLeaveOut(e.target.checked)}
              disabled={busy}
            />
            Leave out
          </label>
          {children}
        </div>
      </div>
    </li>
  );
}

function Lines({
  title,
  hint,
  lines,
  action,
  busy,
  onAct,
}: {
  title: string;
  hint?: string;
  lines: string[];
  action: string;
  busy: boolean;
  onAct: (line: string) => void;
}) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold" style={{ color: COLORS.text }}>
        {title}
      </summary>
      {hint && (
        <p className="text-xs mt-0.5" style={{ color: COLORS.muted }}>
          {hint}
        </p>
      )}
      <ul className="mt-1 max-h-64 overflow-y-auto">
        {lines.map((line) => (
          <li key={line} className="flex items-baseline justify-between gap-3 border-t py-1" style={{ borderColor: COLORS.border }}>
            <span className="min-w-0 break-words" style={{ color: COLORS.text }}>
              {line}
            </span>
            <TextButton label={`${action}: ${line}`} disabled={busy} onClick={() => onAct(line)}>
              {action}
            </TextButton>
          </li>
        ))}
      </ul>
    </details>
  );
}

function TextButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="shrink-0 text-xs underline disabled:opacity-50"
      style={{ color: COLORS.link }}
    >
      {children}
    </button>
  );
}

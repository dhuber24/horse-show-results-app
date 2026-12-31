'use client';

import { useId, useState } from 'react';

/** A class on an association's list. */
export type ListedClass = { code: string | null; name: string; division: string };

/** "Trail (Amateur)": a class as its association's list has it. */
export const listedAs = ({ name, division }: Pick<ListedClass, 'name' | 'division'>) => `${name} (${division})`;

const COLORS = { muted: 'var(--muted)', error: 'var(--error-strong)' } as const;

/** Whose a class is, on its row, as the button that changes it: "AQHA 437000", or both
 *  where a show bill's line makes a class for each of two (`lib/class-whose.ts`). */
export function WhoseButton({
  texts,
  short,
  open,
  of,
  onClick,
}: {
  texts: string[];
  /** Something is left to settle: a class with no code whose association gives them. */
  short: boolean;
  open: boolean;
  /** The class, in words. */
  of: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={`${texts.join(' and ')}. Change whose class ${of} is`}
      title="Whose class this is, with its code. Press to change it."
      className="text-xs text-left shrink-0 rounded border px-1 hover:underline"
      style={
        short
          ? { color: 'var(--text-deep)', borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)' }
          : { color: COLORS.muted, borderColor: 'var(--border)' }
      }
    >
      {texts.map((text) => (
        <span key={text} className="block whitespace-nowrap">
          {text}
        </span>
      ))}
    </button>
  );
}

/**
 * A class's code, typed or picked off its association's list by the class's name. Saved on
 * the way out of the box or on Enter; one that is not on the list is not saved. Give it a
 * `key` of the saved code, so that a new one is shown in it.
 */
export function ClassCodeBox({
  association,
  saved,
  list,
  saving = false,
  onSave,
}: {
  /** By code: "AQHA". */
  association: string;
  saved: string | null;
  /** Left out where it could not be read, or has not been yet: any code is taken then,
   *  and the save checks it. */
  list?: ListedClass[];
  saving?: boolean;
  onSave: (code: string | null) => void;
}) {
  const optionsId = useId();
  const [typed, setTyped] = useState(saved ?? '');
  const wanted = typed.trim().toUpperCase();
  const listed = wanted ? list?.find((row) => row.code?.toUpperCase() === wanted) : undefined;
  const unknown = list !== undefined && wanted !== '' && !listed && wanted !== saved?.toUpperCase();

  function save() {
    const code = listed?.code ?? typed.trim();
    if (!unknown && code !== (saved ?? '')) onSave(code || null);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      {list && (
        <datalist id={optionsId}>
          {list.map(
            (row) =>
              row.code && (
                <option key={row.code} value={row.code}>
                  {listedAs(row)}
                </option>
              ),
          )}
        </datalist>
      )}
      <label className="flex items-center gap-1.5">
        {association} code
        <input
          type="text"
          list={optionsId}
          value={typed}
          maxLength={40}
          disabled={saving}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === 'Escape') setTyped(saved ?? '');
          }}
          aria-invalid={unknown || undefined}
          className="w-24 rounded border px-1 py-0.5 font-mono disabled:opacity-50"
          style={{
            borderColor: unknown ? COLORS.error : 'var(--border)',
            backgroundColor: 'var(--surface)',
            color: 'var(--foreground)',
          }}
        />
      </label>
      <span style={{ color: unknown ? COLORS.error : COLORS.muted }}>
        {unknown
          ? `Not a code on ${association}’s list, so it is not saved`
          : listed
            ? listedAs(listed)
            : !wanted && 'None. Type one, or search by the class’s name.'}
      </span>
    </span>
  );
}

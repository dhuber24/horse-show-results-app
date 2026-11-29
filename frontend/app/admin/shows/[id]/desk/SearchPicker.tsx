'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { COLORS } from './types';

/** One thing to pick: shown as `label`, found by its label, `numbers` and `text`. */
export type PickerOption = {
  id: string;
  label: string;
  /** Back numbers, found by "42" or "#42" and shown in front of the label. */
  numbers?: number[];
  /** A muted second line that tells two alike apart (their horses, a barn name). */
  hint?: string;
  /** Anything else it should be found by that is not shown. */
  text?: string;
};

/** "#12, #14 " in front of a label, or nothing. */
export function numbersPrefix(numbers: number[] | undefined): string {
  return numbers && numbers.length > 0 ? `#${numbers.join(', #')} ` : '';
}

/**
 * Whether one option matches the typed query, and how well: 2 for a back
 * number typed exactly, 1 for a name that starts with what was typed, 0 for
 * any other match, -1 for none.
 *
 * Every word typed has to match something — "42 dan" finds Dan's #42 — and a
 * word of digits (with or without its "#") matches a number that starts with
 * it, so typing "4" on the way to "42" does not empty the list.
 */
export function matchRank(option: PickerOption, query: string): number {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const haystack = `${option.label} ${option.hint ?? ''} ${option.text ?? ''}`.toLowerCase();
  const numbers = (option.numbers ?? []).map(String);
  let exactNumber = false;
  for (const word of words) {
    const digits = /^#?(\d+)$/.exec(word)?.[1];
    if (digits && numbers.some((n) => n.startsWith(digits))) {
      if (numbers.includes(digits)) exactNumber = true;
      continue;
    }
    if (!haystack.includes(word.replace(/^#/, ''))) return -1;
  }
  if (exactNumber) return 2;
  return option.label.toLowerCase().startsWith(words[0]) ? 1 : 0;
}

/**
 * A dropdown you can type into: the desk's pickers for an exhibitor and a
 * horse, which on a show of two hundred people was a plain `<select>` scrolled
 * by hand. Type part of a name, a back number, or both; arrow keys and Enter
 * pick, Escape backs out without changing anything, and emptying the box clears
 * the choice.
 */
export default function SearchPicker({
  options,
  value,
  onChange,
  placeholder,
  disabled,
  ariaLabel,
  title,
  className,
}: {
  options: PickerOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  ariaLabel: string;
  title?: string;
  className?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // Typed into since it opened — so a box emptied by hand clears the choice,
  // while one only clicked into and out of keeps it.
  // A ref, not state: Escape and a pick reset it in the same breath as the
  // blur that reads it.
  const typed = useRef(false);

  const selected = options.find((o) => o.id === value);
  const selectedText = selected ? `${numbersPrefix(selected.numbers)}${selected.label}` : '';

  const matches = useMemo(() => {
    if (!query.trim()) return options;
    return options
      .map((option, index) => ({ option, index, rank: matchRank(option, query) }))
      .filter((m) => m.rank >= 0)
      .sort((a, b) => b.rank - a.rank || a.index - b.index)
      .map((m) => m.option);
  }, [options, query]);

  function close() {
    setOpen(false);
    setQuery('');
    setActive(0);
    typed.current = false;
  }

  function pick(id: string) {
    onChange(id);
    // Stays focused, closed: typing again reopens it.
    close();
  }

  return (
    <div className={`relative ${className ?? ''}`}>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
        autoComplete="off"
        disabled={disabled}
        title={title}
        // Closed, the box shows what is picked; open, what is being typed,
        // with the pick as the placeholder so it is still in view.
        value={open ? query : selectedText}
        placeholder={open && selectedText ? selectedText : placeholder}
        onFocus={() => {
          setOpen(true);
          setQuery('');
          setActive(0);
          typed.current = false;
        }}
        // Still focused after a pick, so a click reopens it rather than focus.
        onClick={() => !open && setOpen(true)}
        onBlur={() => {
          // Typed into and then emptied: that is clearing the choice.
          if (typed.current && query.trim() === '' && value) onChange('');
          close();
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          typed.current = true;
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            if (open && matches[active]) {
              e.preventDefault();
              pick(matches[active].id);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
            inputRef.current?.blur();
          }
        }}
        className="w-full border rounded px-3 py-2 text-sm disabled:opacity-50"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface, color: COLORS.text }}
      />
      {open && !disabled && (
        <ul
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-y-auto rounded border shadow-lg text-sm"
          style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
        >
          {matches.length === 0 ? (
            <li className="px-3 py-2" style={{ color: COLORS.muted }}>
              {options.length === 0 ? placeholder : 'Nothing matches that.'}
            </li>
          ) : (
            matches.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${option.id}`}
                role="option"
                aria-selected={option.id === value}
                // mousedown, not click: a click lands after the input's blur
                // has already closed the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(option.id);
                }}
                onMouseEnter={() => setActive(index)}
                className="px-3 py-1.5 cursor-pointer"
                style={{
                  backgroundColor: index === active ? 'var(--bg-subtle)' : undefined,
                  color: COLORS.text,
                  fontWeight: option.id === value ? 600 : undefined,
                }}
              >
                {option.numbers && option.numbers.length > 0 && (
                  <span className="font-mono mr-1.5" style={{ color: COLORS.accent }}>
                    {numbersPrefix(option.numbers).trim()}
                  </span>
                )}
                {option.label}
                {option.hint && (
                  <span className="block text-xs truncate" style={{ color: COLORS.muted }}>
                    {option.hint}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

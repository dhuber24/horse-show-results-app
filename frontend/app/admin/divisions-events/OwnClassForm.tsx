'use client';

import { useState } from 'react';
import { listsOf } from '@/lib/company-associations';
import { MAX_CLASS_NAME, builtName, type OwnClass } from '@/lib/company-classes';
import { MAX_LIST_NAME_LENGTH } from '@/lib/list-csv';
import type { CompanyShowRules } from '@/lib/show-rules';

type Named = { id: string; name: string };

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
} as const;

/** The last choice of a box: a name that is not on the list yet. */
const NEW = ':new';

const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/** The class's event, or its division: one on the list, or a new one typed. */
function NamePick({
  noun,
  rows,
  value,
  onValue,
  draft,
  onDraft,
}: {
  noun: 'event' | 'division';
  rows: Named[];
  value: string;
  onValue: (value: string) => void;
  draft: string;
  onDraft: (value: string) => void;
}) {
  const title = noun === 'event' ? 'Event' : 'Division';
  return (
    <>
      {rows.length > 0 && (
        <label>
          <span className="font-medium">{title}</span>
          <select
            value={value}
            onChange={(e) => onValue(e.target.value)}
            className="mt-1 block rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: COLORS.border }}
          >
            {rows.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
            <option value={NEW}>{noun === 'event' ? 'A new event…' : 'A new division…'}</option>
          </select>
        </label>
      )}
      {value === NEW && (
        <label>
          <span className="font-medium">{rows.length > 0 ? `New ${noun}` : title}</span>
          <input
            type="text"
            value={draft}
            maxLength={MAX_LIST_NAME_LENGTH}
            onChange={(e) => onDraft(e.target.value)}
            placeholder={noun === 'event' ? 'e.g. Keyhole Race' : 'e.g. Small Fry'}
            className="mt-1 block w-48 max-w-full rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
          />
        </label>
      )}
    </>
  );
}

/**
 * A class of the organization's own (migration 248): an event, a division and a
 * name, which reads "Trail Open" until it is typed over. Either of the two may
 * be new: it goes on the organization's lists with the class (the owner,
 * 2026-12-27).
 */
export default function OwnClassForm({
  coded,
  divisions,
  events,
  busy,
  onAdd,
}: {
  /** The associations whose classes have codes, which one of your own does not. */
  coded: string[];
  divisions: Named[];
  events: Named[];
  busy: boolean;
  /** Adds the class. Resolves to the page as saved, or null when it was
   *  refused, with the reason on screen. */
  onAdd: (own: OwnClass) => Promise<CompanyShowRules | null>;
}) {
  const [open, setOpen] = useState(false);
  const [eventId, setEventId] = useState(events[0]?.id ?? NEW);
  const [divisionId, setDivisionId] = useState(divisions[0]?.id ?? NEW);
  const [newEvent, setNewEvent] = useState('');
  const [newDivision, setNewDivision] = useState('');
  // Untouched, the name follows the event and the division.
  const [typed, setTyped] = useState<string | null>(null);

  const chosen = (rows: Named[], id: string, draft: string) =>
    id === NEW ? tidy(draft) : (rows.find((r) => r.id === id)?.name ?? '');
  const event = chosen(events, eventId, newEvent);
  const division = chosen(divisions, divisionId, newDivision);
  const name = typed ?? builtName(event, division).trim();

  async function add() {
    const page = await onAdd({
      name: tidy(name),
      ...(eventId === NEW ? { discipline_name: event } : { discipline_id: eventId }),
      ...(divisionId === NEW ? { division_name: division } : { division_id: divisionId }),
    });
    if (!page) return;
    setTyped(null);
    // One just added is on the list now, so the next class may be in it too.
    const idOf = (rows: Named[], wanted: string) =>
      rows.find((r) => r.name.toLowerCase() === wanted.toLowerCase())?.id ?? NEW;
    if (eventId === NEW) {
      setEventId(idOf(page.disciplines, event));
      setNewEvent('');
    }
    if (divisionId === NEW) {
      setDivisionId(idOf(page.divisions, division));
      setNewDivision('');
    }
  }

  return (
    <div className="rounded border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.soft }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="class-add-panel"
        className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
        style={{ color: COLORS.text }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        Add your own class
      </button>
      {open && (
        <form
          id="class-add-panel"
          className="px-3 pb-3 flex flex-wrap items-end gap-3 text-xs"
          style={{ color: COLORS.text }}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <NamePick
            noun="event"
            rows={events}
            value={eventId}
            onValue={setEventId}
            draft={newEvent}
            onDraft={setNewEvent}
          />
          <NamePick
            noun="division"
            rows={divisions}
            value={divisionId}
            onValue={setDivisionId}
            draft={newDivision}
            onDraft={setNewDivision}
          />
          <label className="grow min-w-[12rem]">
            <span className="font-medium">Class name</span>
            <input
              type="text"
              value={name}
              maxLength={MAX_CLASS_NAME}
              onChange={(e) => setTyped(e.target.value)}
              className="mt-1 block w-full rounded border px-2 py-1.5 text-sm"
              style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
            />
          </label>
          <button
            type="submit"
            disabled={busy || !event || !division || !tidy(name)}
            className="text-sm rounded px-3 py-1.5 border disabled:opacity-50"
            style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
          >
            Add
          </button>
          <p className="basis-full" style={{ color: COLORS.muted }}>
            A new event or division is added to your lists with the class.
            {coded.length > 0 &&
              ` A class of your own has no association code: for one with a code, add it from ${listsOf(coded)} above; you can rename it after.`}
          </p>
        </form>
      )}
    </div>
  );
}

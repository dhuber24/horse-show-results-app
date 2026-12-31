'use client';

import { useState } from 'react';
import { listsOf } from '@/lib/company-associations';
import { MAX_CLASS_NAME, builtName, type NamePicked, type TypedClass } from '@/lib/company-classes';
import { sameOwner, type ListRow } from '@/lib/company-lists';
import { MAX_LIST_NAME_LENGTH } from '@/lib/list-csv';
import { whoseOption } from '@/lib/whose';
import AddPanel from './AddPanel';
import type { RulesOwner } from './parts';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  bg: 'var(--surface)',
} as const;

/** The last choice of a box: a name that is not on the list yet. */
const NEW = ':new';

const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/**
 * How a class exhibitors are called back into is named on a real schedule. It mirrors
 * `class_names.disciplines.entered_by_qualification` on the backend. Only a starting
 * guess for *Must qualify*: once somebody ticks or unticks it, their answer stands.
 */
const QUALIFYING_NAME =
  /\bgrand\s*(?:&|and|\/)\s*reserve\b|\breserve\s*(?:&|and|\/)\s*grand\b|\bgrand\s+champion(?:ship)?\b|\breserve\s+champion(?:ship)?\b/i;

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
  rows: ListRow[];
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
 * A class typed rather than picked (migration 248): an event, a division and a
 * name, which reads "Trail Open" until it is typed over. Either of the two may
 * be new: it goes on the lists with the class (the owner, 2026-12-27). An
 * organization's Classes tab has it and, since 2026-12-30, a show's.
 *
 * **It is one association's, or nobody's** (the owner, 2026-12-30: "all classes either
 * have the association code or none (for open classes)"), and that is said first, since
 * its event and its division are always of the same one. Only APHA's shows have APHA's.
 *
 * On a show it can be one exhibitors must qualify for, which is guessed from its name.
 */
export default function OwnClassForm({
  owner,
  whoseCanBe,
  coded,
  divisions,
  events,
  suggest = (event, division) => builtName(event.name, division.name),
  busy,
  waitingFor = null,
  onAdd,
}: {
  /** Whose list the class is added to. */
  owner: RulesOwner;
  /** The associations a class can be for, by code: with none, there is nothing to ask. */
  whoseCanBe: string[];
  /** The associations whose classes have codes, which one of your own does not. */
  coded: string[];
  divisions: ListRow[];
  events: ListRow[];
  /** What a class in these is called until somebody types a name. */
  suggest?: (event: NamePicked, division: NamePicked) => string;
  busy: boolean;
  /** What has to be done before a class can be added; null when nothing is. */
  waitingFor?: string | null;
  /** Adds the class. Resolves to the two lists as they are after, or null when it was
   *  refused, with the reason on screen. */
  onAdd: (typed: TypedClass) => Promise<{ divisions: ListRow[]; disciplines: ListRow[] } | null>;
}) {
  const [open, setOpen] = useState(false);
  const of = (rows: ListRow[], code: string | null) => rows.filter((r) => sameOwner(r.association_code, code));
  // Your own, or the first with an event and a division to put it in.
  const [whose, setWhose] = useState(
    () => [null, ...whoseCanBe].find((code) => of(events, code).length > 0 && of(divisions, code).length > 0) ?? null,
  );
  const [itsEvents, itsDivisions] = [of(events, whose), of(divisions, whose)];
  const [eventId, setEventId] = useState(itsEvents[0]?.id ?? NEW);
  const [divisionId, setDivisionId] = useState(itsDivisions[0]?.id ?? NEW);
  const [newEvent, setNewEvent] = useState('');
  const [newDivision, setNewDivision] = useState('');
  // Untouched, the name follows the event and the division.
  const [typed, setTyped] = useState<string | null>(null);

  // Untouched, whether exhibitors must qualify for it follows the name.
  const [ticked, setTicked] = useState<boolean | null>(null);

  const chosen = (rows: ListRow[], id: string, draft: string): NamePicked => {
    const row = id === NEW ? undefined : rows.find((r) => r.id === id);
    return row ? { id, name: row.name } : { id: null, name: tidy(draft) };
  };
  const event = chosen(itsEvents, eventId, newEvent);
  const division = chosen(itsDivisions, divisionId, newDivision);
  const name = typed ?? suggest(event, division).trim();
  const mustQualify = owner === 'show' && (ticked ?? QUALIFYING_NAME.test(name));

  function pickWhose(code: string | null) {
    setWhose(code);
    setEventId(of(events, code)[0]?.id ?? NEW);
    setDivisionId(of(divisions, code)[0]?.id ?? NEW);
  }

  async function add() {
    const lists = await onAdd({ name: tidy(name), association: whose, event, division, mustQualify });
    if (!lists) return;
    setTyped(null);
    setTicked(null);
    // One just added is on the list now, so the next class may be in it too.
    const idOf = (rows: ListRow[], wanted: string) =>
      of(rows, whose).find((r) => r.name.toLowerCase() === wanted.toLowerCase())?.id ?? NEW;
    if (!event.id) {
      setEventId(idOf(lists.disciplines, event.name));
      setNewEvent('');
    }
    if (!division.id) {
      setDivisionId(idOf(lists.divisions, division.name));
      setNewDivision('');
    }
  }

  const itsLists = owner === 'show' ? 'this show’s lists' : 'your lists';
  const whoHasIt =
    owner === 'show'
      ? whose
        ? `It is one of ${whose}’s classes, and goes in its results file.`
        : 'It is an open class, with no association.'
      : whose
        ? `Only ${whose} shows will have this class.`
        : 'Every show you put on will have this class, as an open class.';

  return (
    <AddPanel title="Add your own class" open={open} onToggle={() => setOpen(!open)}>
      <form
        className="flex flex-wrap items-end gap-3 text-xs"
        style={{ color: COLORS.text }}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        {whoseCanBe.length > 0 && (
          <label>
            <span className="font-medium">Association</span>
            <select
              value={whose ?? ''}
              onChange={(e) => pickWhose(e.target.value || null)}
              className="mt-1 block rounded border px-2 py-1.5 text-sm"
              style={{ borderColor: COLORS.border }}
            >
              {whoseCanBe.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
              <option value="">{owner === 'show' ? whoseOption() : 'None, your own'}</option>
            </select>
          </label>
        )}
        <NamePick
          noun="event"
          rows={itsEvents}
          value={eventId}
          onValue={setEventId}
          draft={newEvent}
          onDraft={setNewEvent}
        />
        <NamePick
          noun="division"
          rows={itsDivisions}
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
        {owner === 'show' && (
          <label
            className="flex items-center gap-1.5 py-2 text-sm"
            title="For a class exhibitors must qualify for, like a Grand & Reserve class. They can’t enter it themselves; the desk enters the horses called back."
          >
            <input type="checkbox" checked={mustQualify} onChange={(e) => setTicked(e.target.checked)} />
            Must qualify
          </label>
        )}
        <button
          type="submit"
          disabled={busy || waitingFor !== null || !event.name || !division.name || !tidy(name)}
          className="text-sm rounded px-3 py-1.5 border disabled:opacity-50"
          style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
        >
          Add
        </button>
        {waitingFor && (
          <p className="basis-full text-sm" style={{ color: 'var(--warning)' }}>
            {waitingFor}
          </p>
        )}
        {whoseCanBe.length > 0 && (
          <p className="basis-full" style={{ color: COLORS.text }}>
            {whoHasIt}
          </p>
        )}
        <p className="basis-full" style={{ color: COLORS.muted }}>
          A new event or division is added to {itsLists} with the class.
          {whose
            ? coded.includes(whose) && ` The class gets its ${whose} code if ${listsOf([whose])} has it by this name.`
            : coded.length > 0 &&
              ` An open class has no association code: for one with a code, add it from ${listsOf(coded)} above; you can rename it after.`}
        </p>
      </form>
    </AddPanel>
  );
}

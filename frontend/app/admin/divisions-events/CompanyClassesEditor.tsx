'use client';

import { useRef, useState } from 'react';
import { useRegisterStepAutosave } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import FoldingSection from '@/components/FoldingSection';
import ExportButton from '@/components/show-rules/ExportButton';
import OwnClassForm from '@/components/show-rules/OwnClassForm';
import { SavedNote } from '@/components/show-rules/parts';
import { useRowTicks } from '@/components/show-rules/useRowTicks';
import { nameKey } from '@/lib/class-catalogs';
import { offeredAssociations } from '@/lib/company-associations';
import {
  ALL,
  MAX_CLASS_NAME,
  classCount,
  filterClasses,
  type ClassItem,
  type CompanyClass,
  type OfferedClass,
  type OwnClass,
  type TypedClass,
} from '@/lib/company-classes';
import { byName, sameOwner, toldApartBy, withWhose, type ListRow } from '@/lib/company-lists';
import type { CompanyShowRules } from '@/lib/show-rules';
import AssociationClasses from './AssociationClasses';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
} as const;

const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** More classes than this, and the table gets boxes to narrow it with. */
const NARROW_FROM = 10;

/** Saves the class list as `change` makes it, from the list as last saved, and
 *  resolves to the page as it stands after. Throws an Error saying why not. */
export type SaveClasses = (change: (held: CompanyClass[]) => ClassItem[]) => Promise<CompanyShowRules>;

/** The list as it is, for a save that adds to it or takes from it. */
const keep = (held: CompanyClass[]): ClassItem[] => held.map((c) => ({ id: c.id }));

/** The names of the divisions, or of the events, by id. */
const namesById = (rows: ListRow[]) => new Map(rows.map((row) => [row.id, row.name]));

/**
 * An organization's standard classes (migration 248, the owner's request,
 * 2026-12-27): the *Classes* tab of its Divisions & Events page. A new show starts
 * from the ones that are for it: its association's and the organization's own
 * (`lib/company-lists.ts`). They have no day: a show's own Classes tab is where
 * each is given one.
 *
 * **A class added here, off an association's list or made up, adds its division
 * and event to their tabs**, and `note` says so. A division or an event added
 * there creates nothing here (for a day it did), and nothing here creates or
 * lists the classes the organizer has not picked (the owner, 2026-12-28).
 *
 * Every change saves as it is made. A rename left open is saved on leaving the
 * tab, as on the other two. With many classes the table can be narrowed, and
 * ticking, removing and exporting then reach only the rows on screen.
 */
export default function CompanyClassesEditor({
  companyId,
  companyName,
  initial,
  save,
  note,
}: {
  companyId: string;
  /** For the file its classes are exported to. */
  companyName: string;
  initial: CompanyShowRules;
  save: SaveClasses;
  /** What the last class added brought with it, said beside the panel it was
   *  added in. */
  note: string | null;
}) {
  const [page, setPage] = useState(initial);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An association's list is long, so what adding from it did is said in it.
  const [noteIn, setNoteIn] = useState<string | null>(null);
  const [division, setDivision] = useState(ALL);
  const [event, setEvent] = useState(ALL);
  const [query, setQuery] = useState('');

  const { classes } = page;
  const associations = offeredAssociations(page);
  const coded = associations.filter((a) => a.gives_codes).map((a) => a.code);
  const divisions = [...page.divisions].sort(byName);
  const events = [...page.disciplines].sort(byName);
  const [divisionName, eventName] = [namesById(divisions), namesById(events)];
  const whose = toldApartBy(classes);
  const rows = classes.map((c) => ({
    ...c,
    code: c.class_code,
    division: divisionName.get(c.division_id) ?? '',
    event: eventName.get(c.discipline_id) ?? '',
  }));
  /** A class in words: "Broodmares (APHA)" where the list has AQHA's too. */
  const nameOf = (c: CompanyClass) => withWhose(c.name, whose(c));
  const shown = filterClasses(rows, { division, event, query });
  const ticks = useRowTicks(shown);
  // Kept while one is in use, however short the list gets.
  const filters = classes.length > NARROW_FROM || division !== ALL || event !== ALL || query !== '';

  /** Why a name cannot be a class's, or null. `renamed` is the one it is for, left out
   *  for a new one. Another association's class of the name is not in the way. */
  function nameProblem(value: string, association?: string | null, renamed?: CompanyClass): string | null {
    if (!value) return 'A class needs a name.';
    const twin = classes.find(
      (c) => c.id !== renamed?.id && nameKey(c.name) === nameKey(value) && sameOwner(c.association_code, association),
    );
    return twin ? `“${twin.name}” is already on your list.` : null;
  }

  const inFlight = useRef<Promise<unknown> | null>(null);

  /** Runs one save with the buttons held, and resolves to the page after it;
   *  null when it was refused, with the reason on screen. */
  async function run(saving: Promise<CompanyShowRules>, fallback: string): Promise<CompanyShowRules | null> {
    setBusy(true);
    setError(null);
    setNoteIn(null);
    inFlight.current = saving.catch(() => undefined);
    try {
      const after = await saving;
      setPage(after);
      return after;
    } catch (e) {
      setError(messageOf(e, fallback));
      return null;
    } finally {
      inFlight.current = null;
      setBusy(false);
    }
  }

  async function addOffered(association: string, offered: OfferedClass[]) {
    setNoteIn(association);
    setPage(await save((held) => [...keep(held), ...offered.map((r) => ({ catalog_id: r.id }))]));
  }

  async function addOwn({ name, association, event: itsEvent, division: its }: TypedClass) {
    const own: OwnClass = {
      name,
      ...(association && { association }),
      ...(itsEvent.id ? { discipline_id: itsEvent.id } : { discipline_name: itsEvent.name }),
      ...(its.id ? { division_id: its.id } : { division_name: its.name }),
    };
    const problem = nameProblem(name, association);
    if (problem) {
      setError(problem);
      return null;
    }
    return run(
      save((held) => [...keep(held), own]),
      `Could not add ${name}.`,
    );
  }

  async function remove(ids: Set<string>) {
    const done = await run(
      save((held) => keep(held.filter((c) => !ids.has(c.id)))),
      `Could not remove ${ids.size === 1 ? 'the class' : 'the classes'}.`,
    );
    if (done && renaming && ids.has(renaming.id)) setRenaming(null);
  }

  const renameDirty = () => {
    const row = renaming && classes.find((c) => c.id === renaming.id);
    return Boolean(row && tidy(renaming!.draft) !== row.name);
  };

  /** Saves the open rename. False when something stopped it. */
  async function saveRename(): Promise<boolean> {
    if (!renaming || !renameDirty()) {
      setRenaming(null);
      return true;
    }
    const { id } = renaming;
    const value = tidy(renaming.draft);
    const row = classes.find((c) => c.id === id);
    const problem = nameProblem(value, row?.association_code, row);
    if (problem) {
      setError(problem);
      return false;
    }
    const done = await run(
      save((held) => held.map((c) => (c.id === id ? { id: c.id, name: value } : { id: c.id }))),
      'Could not rename the class.',
    );
    if (done) setRenaming(null);
    return done !== null;
  }

  async function startRename(row: CompanyClass) {
    if (!(await saveRename())) return;
    setError(null);
    setRenaming({ id: row.id, draft: row.name });
  }

  useRegisterStepAutosave(
    async () => {
      await inFlight.current;
      if (!(await saveRename())) throw new Error('The new name was not saved.');
    },
    () => inFlight.current !== null || renameDirty(),
  );

  const codeHint =
    coded.length === 1
      ? ` A show under ${coded[0]} gets each class’s ${coded[0]} code.`
      : coded.length > 1
        ? ' A show gets the codes of the association it runs under.'
        : '';
  const small = 'text-xs rounded border px-2 py-0.5 disabled:opacity-50';
  const button = 'text-sm rounded border px-3 py-1.5 disabled:opacity-50';

  return (
    <FoldingSection
      title="Classes"
      hint={`The classes that are standard at your shows. Adding one also adds its division and event to their tabs. You choose each class’s day in the show’s setup.${codeHint}`}
      summary={classes.length === 0 ? 'No classes yet' : classCount(classes.length)}
      defaultOpen
    >
      <div className="space-y-3">
        {associations.map((a, i) => (
          <AssociationClasses
            key={a.code}
            companyId={companyId}
            association={a.code}
            givesCodes={a.gives_codes}
            // On an empty list the first is open: adding is the only thing to do.
            startOpen={i === 0 && classes.length === 0}
            divisions={divisions}
            events={events}
            classes={classes}
            note={noteIn === a.code ? note : null}
            onAdd={(rows) => addOffered(a.code, rows)}
          />
        ))}
        <OwnClassForm
          owner="organization"
          whoseCanBe={(page.associations ?? []).map((a) => a.code)}
          coded={coded}
          divisions={divisions}
          events={events}
          busy={busy}
          onAdd={addOwn}
        />

        {error && (
          <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
            {error}
          </p>
        )}
        {!noteIn && !error && <SavedNote note={note} />}

        {classes.length === 0 ? (
          <p className="text-sm" style={{ color: COLORS.muted }}>
            No classes yet. Until you add some, each new show&rsquo;s classes are added in its setup.
          </p>
        ) : (
          <>
            {filters && (
              <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
                {(
                  [
                    ['Filter by division', 'All divisions', divisions, toldApartBy(divisions), division, setDivision],
                    ['Filter by event', 'All events', events, toldApartBy(events), event, setEvent],
                  ] as const
                ).map(([label, all, list, from, value, set]) => (
                  <label key={label}>
                    <span className="font-medium">{label}</span>
                    <select
                      value={value}
                      onChange={(e) => set(e.target.value)}
                      className="mt-1 block rounded border px-2 py-1.5 text-sm"
                      style={{ borderColor: COLORS.border }}
                    >
                      <option value={ALL}>{all}</option>
                      {list.map((r) => (
                        <option key={r.id} value={r.id}>
                          {withWhose(r.name, from(r))}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="grow min-w-[10rem]">
                  <span className="font-medium">Find on your list</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Name or code"
                    className="mt-1 block w-full rounded border px-2 py-1.5 text-sm"
                    style={{ borderColor: COLORS.border }}
                  />
                </label>
                <span className="pb-2" style={{ color: COLORS.muted }}>
                  {shown.length === classes.length
                    ? classCount(classes.length)
                    : `${shown.length} of ${classCount(classes.length)}`}
                </span>
              </div>
            )}
            {ticks.picked.length > 0 && (
              // Kept apart: Remove takes the ticked classes off at once.
              <div className="flex flex-wrap justify-between gap-2">
                <ExportButton
                  organization={companyName}
                  list="Classes"
                  count={classCount}
                  columns={[
                    ['Association', (c) => c.association_code],
                    ['Code', (c) => c.class_code],
                    ['Class', (c) => c.name],
                    ['Division', (c) => c.division],
                    ['Event', (c) => c.event],
                  ]}
                  rows={ticks.picked}
                />
                <button
                  type="button"
                  onClick={() => void remove(new Set(ticks.picked.map((c) => c.id)))}
                  disabled={busy}
                  className={button}
                  style={{ borderColor: 'var(--error)', color: 'var(--error)', backgroundColor: COLORS.bg }}
                >
                  Remove {classCount(ticks.picked.length)}
                </button>
              </div>
            )}
            {shown.length === 0 && (
              <p className="text-sm" style={{ color: COLORS.muted }}>
                No class on your list matches.
              </p>
            )}
            {/* `relative`: the hidden column heading would otherwise widen the page on a phone. */}
            <div className="relative overflow-x-auto" hidden={shown.length === 0}>
              <table className="text-sm w-full">
                <thead>
                  <tr className="text-xs text-left" style={{ color: COLORS.muted }}>
                    <th className="pr-2 pb-1 w-6">
                      <input
                        type="checkbox"
                        checked={ticks.all}
                        onChange={ticks.toggleAll}
                        aria-label={
                          shown.length === classes.length ? 'Select every class' : `Select the ${shown.length} shown`
                        }
                      />
                    </th>
                    <th className="pr-4 pb-1 font-normal">Association</th>
                    <th className="pr-4 pb-1 font-normal">Code</th>
                    <th className="pr-4 pb-1 font-normal">Class</th>
                    <th className="hidden sm:table-cell pr-4 pb-1 font-normal">Division</th>
                    <th className="hidden sm:table-cell pr-4 pb-1 font-normal">Event</th>
                    <th className="pb-1 font-normal">
                      <span className="sr-only">Rename or remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id} className="border-t align-top" style={{ borderColor: COLORS.soft }}>
                      <td className="pr-2 py-1.5">
                        <input
                          type="checkbox"
                          checked={ticks.has(c.id)}
                          onChange={() => ticks.toggle(c.id)}
                          aria-label={`Select ${nameOf(c)}`}
                        />
                      </td>
                      <td className="pr-4 py-1.5 whitespace-nowrap" style={{ color: COLORS.muted }}>
                        {c.association_code ?? '—'}
                      </td>
                      <td className="pr-4 py-1.5 whitespace-nowrap" style={{ color: COLORS.muted }}>
                        {c.class_code ?? '—'}
                      </td>
                      <td className="pr-4 py-1.5" style={{ color: COLORS.text }}>
                        {renaming?.id === c.id ? (
                          <form
                            className="flex items-center gap-2 flex-wrap"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void saveRename();
                            }}
                          >
                            <input
                              type="text"
                              value={renaming.draft}
                              maxLength={MAX_CLASS_NAME}
                              autoFocus
                              onChange={(e) => setRenaming({ id: c.id, draft: e.target.value })}
                              aria-label={`New name for ${nameOf(c)}`}
                              className="w-56 max-w-full border rounded px-2 py-1 text-sm"
                              style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
                            />
                            <button
                              type="submit"
                              disabled={busy || !tidy(renaming.draft)}
                              className="text-xs rounded px-2.5 py-1 font-medium disabled:opacity-50"
                              style={{ backgroundColor: COLORS.text, color: COLORS.soft }}
                            >
                              {busy ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenaming(null);
                                setError(null);
                              }}
                              disabled={busy}
                              className="text-xs hover:underline disabled:opacity-50"
                              style={{ color: COLORS.muted }}
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          c.name
                        )}
                        <span className="block sm:hidden text-xs" style={{ color: COLORS.muted }}>
                          {c.division} · {c.event}
                        </span>
                        {c.class_code && !c.code_listed && (
                          <span className="block text-xs" style={{ color: COLORS.muted }}>
                            {c.association_code ?? 'The association'}&rsquo;s list no longer has this code, so a new
                            show gets the class without it.
                          </span>
                        )}
                      </td>
                      <td className="hidden sm:table-cell pr-4 py-1.5">{c.division}</td>
                      <td className="hidden sm:table-cell pr-4 py-1.5">{c.event}</td>
                      <td className="py-1.5 text-right">
                        {renaming?.id !== c.id && (
                          <span className="inline-flex flex-col sm:flex-row gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void startRename(c)}
                              disabled={busy}
                              aria-label={`Rename ${nameOf(c)}`}
                              className={small}
                              style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => void remove(new Set([c.id]))}
                              disabled={busy}
                              aria-label={`Remove ${nameOf(c)}`}
                              className={small}
                              style={{ borderColor: COLORS.border, color: 'var(--error)', backgroundColor: COLORS.bg }}
                            >
                              Remove
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </FoldingSection>
  );
}

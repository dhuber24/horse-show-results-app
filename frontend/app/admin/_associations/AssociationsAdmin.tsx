'use client';

import { useState, type ReactNode } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import FoldingSection from '@/components/FoldingSection';
import { useLayoutMode } from '@/components/LayoutMode';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { errorMessage } from '@/lib/api-error';
import {
  DEFAULT_ELIGIBILITY_NAME,
  MAX_CARD_NAME_LENGTH,
  MAX_ELIGIBILITY_NAME_LENGTH,
  RIDER_STATUS_LABELS,
  eligibilityName,
  type CardEnds,
  type MembershipTerm,
  type RiderStatus,
} from '@/lib/membership-cards';
import { pickTab } from '@/lib/show-rules';
import { listOf } from '@/lib/stall-periods';

/**
 * Each association's own list, kept by GaitDesk's admin (2026-12-22): the
 * types of base membership it sells and the rider cards it issues, on the
 * Breed Associations and Clubs pages, so a body changing what it sells is an
 * edit here and not a migration. `backend/association_lists.py` has the rules:
 * a row keeps its kind, each name once, types ahead of cards, and a row riders
 * hold is removed only once it is said where they go.
 *
 * **Two tabs, each a list of the same associations** (the owner, 2026-12-25):
 *
 * - **Memberships**: its details and the types it sells.
 * - **Exhibitor Eligibility**: what a rider holds on top of a membership that
 *   says which classes they may show in. Each association has its own name for
 *   it (AQHA's Skill Level, APHA's Rider Card), given here and read by every
 *   other screen, with the choices a rider picks from. AQHA's Rookie, Level 1
 *   and Level 2 are shown beside them but not changed here: they are read from
 *   its class codes (`backend/class_levels.py`).
 *
 * A row is dragged to its place among its kind, as the Class Builder's classes
 * are (the owner, 2026-12-22): a mouse drags at once, a finger holds first.
 *
 * Two things it leaves out, at the owner's word (2026-12-22): a membership
 * type has no rider status, so it is asked its name alone; and no row says
 * who holds it, or how many.
 */

export type ListKind = 'membership' | 'card';

/** One row of an association's list, as `GET /api/admin/associations` gives it. */
export interface ListRow {
  id: string;
  name: string;
  kind: ListKind;
  rider_status: RiderStatus | null;
  ends: CardEnds | null;
  is_active: boolean;
  /** How many riders hold it, on their profile or at a show. Read only as
   *  whether anyone does, to ask where they go when it is removed: the page
   *  shows no count. */
  held: number;
}

export interface AdminAssociation {
  id: string;
  code: string;
  name: string;
  association_type: 'breed' | 'club';
  is_active: boolean;
  membership_term: MembershipTerm | null;
  issues_member_numbers: boolean;
  /** Its own name for a rider card, null where nobody has given one. */
  eligibility_name: string | null;
  /** The levels its classes ask, lowest first (AQHA's); empty for none. */
  class_levels: string[];
  /** Exhibitors may upload its certificates to be read (migration 243). */
  reads_certificates: boolean;
  /** Whether a reader is built for it. Without one it cannot be switched on. */
  has_certificate_reader: boolean;
  membership_types: ListRow[];
  cards: ListRow[];
}

const TABS = ['memberships', 'eligibility'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = { memberships: 'Memberships', eligibility: 'Exhibitor Eligibility' };

/** When a rider card runs out, as the admin picks it (`association_cards.ends`). */
export const ENDS_LABELS: Record<CardEnds, string> = {
  december_31: 'December 31 of its year',
  with_membership: 'With the membership',
  with_dated_membership: 'With the membership; its own date on a life one',
  own_date: 'The date on the card',
};

const TERM_LABELS: Record<MembershipTerm, string> = {
  from_purchase: 'From the day each is bought',
  calendar_year: 'The calendar year, to December 31',
  life: 'For life, with no expiry date',
};

/** How its memberships run, on its folded line. */
const TERM_SUMMARY: Record<MembershipTerm, string> = {
  from_purchase: 'Runs from the day bought',
  calendar_year: 'Runs by the calendar year',
  life: 'Life memberships',
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  /** The row being dragged, as on the Class Builder. */
  dragging: 'var(--warning-bg)',
} as const;

const INPUT = 'w-full border rounded px-2 py-1.5 text-sm';
const PRIMARY = 'px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50';
const PRIMARY_STYLE = { backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' };
const SECONDARY = 'px-3 py-1.5 rounded text-sm border disabled:opacity-50';
const SMALL = 'px-2 py-0.5 rounded text-xs border disabled:opacity-40';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A row's kind as the page reads it: a card by the association's own name. */
const kindName = (a: AdminAssociation, kind: ListKind) =>
  kind === 'membership' ? 'membership type' : eligibilityName(a);

/** What a row's line says after its name: a card's category and when it runs
 *  out. A type has neither, so it is its name alone. */
export function rowDetail(row: ListRow): string {
  const parts =
    row.kind === 'card'
      ? [
          row.rider_status ? RIDER_STATUS_LABELS[row.rider_status] : 'No category',
          `Runs out: ${row.ends ? ENDS_LABELS[row.ends] : 'not said'}`,
        ]
      : [];
  if (!row.is_active) parts.push('not offered');
  return parts.join(' · ');
}

/** An association folded to one line on the Memberships tab. */
export function associationSummary(a: AdminAssociation): string {
  const parts = [
    a.membership_types.length ? a.membership_types.map((t) => t.name).join(', ') : 'No membership types',
  ];
  if (a.membership_term) parts.push(TERM_SUMMARY[a.membership_term]);
  if (!a.issues_member_numbers) parts.push('No member numbers');
  if (a.reads_certificates) parts.push('Reads certificates');
  if (!a.is_active) parts.push('Not offered');
  return parts.join(' · ');
}

/** And on Exhibitor Eligibility: what it calls it, then what a rider may
 *  answer or pick. "No name yet" is said, since it is the one thing to fill in. */
export function eligibilitySummary(a: AdminAssociation): string {
  const byClass = a.class_levels.length > 0;
  const listed = a.cards.map((c) => c.name).join(', ');
  const parts = [a.eligibility_name ?? 'No name yet'];
  if (byClass) parts.push(`${a.class_levels.join(', ')}, class by class`);
  if (listed) parts.push(byClass ? `${listed}, on the membership` : listed);
  else if (!byClass) parts.push('None listed');
  if (!a.is_active) parts.push('Not offered');
  return parts.join(' · ');
}

/** Sends a change; resolves to the association as saved. */
async function send(url: string, method: string, body?: unknown): Promise<AdminAssociation> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Network error — please try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, 'Could not save that.'));
  return json as AdminAssociation;
}

/** Sends a change and hands the association back to the page; resolves to the
 *  reason it failed, or null. */
type Run = (url: string, method: string, body?: unknown) => Promise<string | null>;

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-red-600">
      {error}
    </p>
  ) : null;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm space-y-1">
      <span style={{ color: COLORS.muted }}>{label}</span>
      {children}
    </label>
  );
}

export default function AssociationsAdmin({
  type,
  initial,
  initialTab,
}: {
  type: 'breed' | 'club';
  initial: AdminAssociation[];
  /** The address's `?tab=`; Memberships for anything else. */
  initialTab?: string;
}) {
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<Tab>(pickTab(TABS, initialTab));
  const noun = type === 'breed' ? 'breed association' : 'club';

  const put = (a: AdminAssociation) =>
    setList((prev) =>
      prev.some((x) => x.id === a.id)
        ? prev.map((x) => (x.id === a.id ? a : x))
        : [...prev, a].sort((x, y) => x.code.localeCompare(y.code)),
    );

  // Both panels stay on the page, the other one hidden, so a look at it loses
  // nothing half typed in this one.
  return (
    <RulesTabs
      tabs={TABS}
      labels={TAB_LABELS}
      current={tab}
      onPick={setTab}
      idPrefix="associations"
      label={type === 'breed' ? 'Breed Associations' : 'Clubs'}
    >
      <div className="space-y-4" hidden={tab !== 'memberships'}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm" style={{ color: COLORS.muted }}>
            {list.length ? `${plural(list.length, noun)} on file` : `No ${noun}s on file.`}
          </p>
          {!adding && (
            <button type="button" className={PRIMARY} style={PRIMARY_STYLE} onClick={() => setAdding(true)}>
              {type === 'breed' ? 'Add Breed Association' : 'Add Club'}
            </button>
          )}
        </div>
        {adding && (
          <NewAssociation
            type={type}
            onSaved={(a) => {
              put(a);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        )}
        {list.map((a) => (
          <MembershipSection key={a.id} association={a} onSaved={put} />
        ))}
      </div>
      <div className="space-y-4" hidden={tab !== 'eligibility'}>
        <p className="text-sm" style={{ color: COLORS.muted }}>
          What a rider holds, beyond the membership itself, to show in certain classes. Each association has its own name
          for it: AQHA&rsquo;s is Skill Level, APHA&rsquo;s is Rider Card. Riders and show offices see the name you give
          here.
        </p>
        {list.length === 0 && (
          <p className="text-sm" style={{ color: COLORS.muted }}>{`No ${noun}s on file.`}</p>
        )}
        {list.map((a) => (
          <EligibilitySection key={a.id} association={a} onSaved={put} />
        ))}
      </div>
    </RulesTabs>
  );
}

function NewAssociation({
  type,
  onSaved,
  onCancel,
}: {
  type: 'breed' | 'club';
  onSaved: (a: AdminAssociation) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await send('/api/admin/associations', 'POST', {
          code: code.trim(),
          name: name.trim(),
          association_type: type,
          is_active: true,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border p-4 space-y-3" style={{ borderColor: COLORS.border }}>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label="Code">
          <input className={`${INPUT} font-mono`} style={{ borderColor: COLORS.border }} value={code} maxLength={20}
            placeholder="e.g. NBHA" onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Name">
          <input className={INPUT} style={{ borderColor: COLORS.border }} value={name} maxLength={200}
            placeholder="e.g. National Barrel Horse Association" onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <button type="button" className={PRIMARY} style={PRIMARY_STYLE} disabled={busy || !code.trim() || !name.trim()}
          onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={SECONDARY} style={{ borderColor: COLORS.border }} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** One association's saves: whether one is on its way, and the way to send one. */
function useRun(onSaved: (a: AdminAssociation) => void): { run: Run; busy: boolean } {
  const [busy, setBusy] = useState(false);
  const run: Run = async (url, method, body) => {
    setBusy(true);
    try {
      onSaved(await send(url, method, body));
      return null;
    } catch (e) {
      return (e as Error).message;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

interface SectionProps {
  association: AdminAssociation;
  onSaved: (a: AdminAssociation) => void;
}

function SectionTitle({ association: a }: { association: AdminAssociation }) {
  return (
    <>
      {/* A code keeps its own case (ApHC, PtHA); the title row is capitals. */}
      <span className="normal-case">{a.code}</span> · {a.name}
    </>
  );
}

function MembershipSection({ association: a, onSaved }: SectionProps) {
  const { run, busy } = useRun(onSaved);
  return (
    <FoldingSection title={<SectionTitle association={a} />} summary={associationSummary(a)}>
      <Details association={a} run={run} busy={busy} />
      <RowList association={a} kind="membership" run={run} busy={busy} />
    </FoldingSection>
  );
}

function EligibilitySection({ association: a, onSaved }: SectionProps) {
  const { run, busy } = useRun(onSaved);
  return (
    <FoldingSection title={<SectionTitle association={a} />} summary={eligibilitySummary(a)}>
      <EligibilityName association={a} run={run} busy={busy} />
      {a.class_levels.length > 0 && (
        <div className="border-t pt-3 space-y-1" style={{ borderColor: COLORS.border }}>
          <h3 className="text-sm font-semibold" style={{ color: COLORS.text }}>
            Answered class by class
          </h3>
          <p className="text-sm" style={{ color: COLORS.text }}>
            {listOf(a.class_levels)}
          </p>
          <p className="text-xs" style={{ color: COLORS.muted }}>
            GaitDesk reads these from {a.code}&rsquo;s class codes and asks class by class, on the profile and at
            registration. They change with a GaitDesk update, not here. Level 3 is never asked, because anybody may
            enter it.
          </p>
        </div>
      )}
      <RowList association={a} kind="card" run={run} busy={busy} />
    </FoldingSection>
  );
}

/** The association's own name for what its riders hold, which every other
 *  screen reads. */
function EligibilityName({ association: a, run, busy }: { association: AdminAssociation; run: Run; busy: boolean }) {
  const [name, setName] = useState(a.eligibility_name ?? '');
  const [error, setError] = useState<string | null>(null);
  // As the server keeps it: its spaces tidied, and no name for a blank box.
  const tidied = name.trim().replace(/\s+/g, ' ') || null;

  const save = async () => {
    setError(await run(`/api/admin/associations/${a.id}`, 'PATCH', { eligibility_name: tidied }));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-full sm:w-72">
          <Field label={`What ${a.code} calls it`}>
            <input className={INPUT} style={{ borderColor: COLORS.border }} value={name}
              maxLength={MAX_ELIGIBILITY_NAME_LENGTH} placeholder={DEFAULT_ELIGIBILITY_NAME}
              onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <button type="button" className={PRIMARY} style={PRIMARY_STYLE}
          disabled={busy || tidied === a.eligibility_name} onClick={save}>
          Save name
        </button>
      </div>
      <p className="text-xs" style={{ color: COLORS.muted }}>
        Left blank, it reads {DEFAULT_ELIGIBILITY_NAME}.
      </p>
      <ErrorLine error={error} />
    </div>
  );
}

function Details({ association: a, run, busy }: { association: AdminAssociation; run: Run; busy: boolean }) {
  const [name, setName] = useState(a.name);
  const [term, setTerm] = useState<string>(a.membership_term ?? '');
  const [numbers, setNumbers] = useState(a.issues_member_numbers);
  const [reads, setReads] = useState(a.reads_certificates);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    name.trim() !== a.name ||
    (term || null) !== a.membership_term ||
    numbers !== a.issues_member_numbers ||
    reads !== a.reads_certificates;

  const save = async () => {
    setError(
      await run(`/api/admin/associations/${a.id}`, 'PATCH', {
        name: name.trim(),
        membership_term: term || null,
        issues_member_numbers: numbers,
        // Only when changed: switching it on is refused where no reader is
        // built, which must not stop the name being saved.
        ...(reads !== a.reads_certificates && { reads_certificates: reads }),
      }),
    );
  };
  // One left on whose reader has since gone can still be switched off.
  const canRead = a.has_certificate_reader || a.reads_certificates;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input className={INPUT} style={{ borderColor: COLORS.border }} value={name} maxLength={200}
            onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Memberships run">
          <select className={INPUT} style={{ borderColor: COLORS.border }} value={term}
            onChange={(e) => setTerm(e.target.value)}>
            <option value="from_purchase">{TERM_LABELS.from_purchase}</option>
            <option value="calendar_year">{TERM_LABELS.calendar_year}</option>
            <option value="life">{TERM_LABELS.life}</option>
            <option value="">Not said</option>
          </select>
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} />
        <span>
          Provides exhibitors with a membership number
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            Leave unchecked if this association does not provide membership IDs/Numbers
          </span>
        </span>
      </label>
      {a.association_type === 'breed' && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={reads} disabled={!canRead}
            onChange={(e) => setReads(e.target.checked)} />
          <span>
            Read certificates with AI
            <span className="block text-xs" style={{ color: COLORS.muted }}>
              {canRead
                ? 'An exhibitor adding a horse can upload its certificate and have the details filled in. Unchecked, they enter them by hand.'
                : `No reader for ${a.code} certificates yet. Exhibitors enter the details by hand.`}
            </span>
          </span>
        </label>
      )}
      <ErrorLine error={error} />
      <button type="button" className={PRIMARY} style={PRIMARY_STYLE} disabled={busy || !dirty || !name.trim()}
        onClick={save}>
        Save details
      </button>
    </div>
  );
}

function RowList({
  association: a,
  kind,
  run,
  busy,
}: {
  association: AdminAssociation;
  kind: ListKind;
  run: Run;
  busy: boolean;
}) {
  const rows = kind === 'membership' ? a.membership_types : a.cards;
  const layout = useLayoutMode();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The order just dropped, shown until the server answers: then the list as
  // saved takes over, or, if the order is refused, the last saved one is back.
  const [dropped, setDropped] = useState<ListRow[] | null>(null);
  const shown = dropped ?? rows;
  const reorderable = shown.length > 1;
  const base = `/api/admin/associations/${a.id}/list`;
  // A type and a card may share a name (migration 237), so each button says
  // which of the two it changes or removes.
  const what = kindName(a, kind);

  // Saved on the drop, the kind's whole order at once, as the Class Builder
  // saves its running order; the server refuses it if a row came or went since.
  const drop = async ({ source, destination }: DropResult) => {
    if (!destination || destination.index === source.index) return;
    const next = [...shown];
    const [moved] = next.splice(source.index, 1);
    next.splice(destination.index, 0, moved);
    setDropped(next);
    setError(await run(`${base}/order`, 'PUT', { kind, row_ids: next.map((r) => r.id) }));
    setDropped(null);
  };

  return (
    <div className="border-t pt-3 space-y-2" style={{ borderColor: COLORS.border }}>
      <div>
        <h3 className="text-sm font-semibold" style={{ color: COLORS.text }}>
          {kind === 'membership' ? 'Membership types' : 'Picked on the membership'}
          {dropped && (
            <span className="text-xs font-normal" style={{ color: COLORS.muted }}>
              {' '}
              · saving…
            </span>
          )}
        </h3>
        <p className="text-xs" style={{ color: COLORS.muted }}>
          {/* An empty list of cards is not picked from, and says below what
              happens instead. */}
          {kind === 'membership'
            ? 'What it sells as a base membership. A rider picks one on their membership.'
            : shown.length > 0 && `A rider picks their ${what} on their ${a.code} membership, one at a time.`}
          {/* A mouse drags at once; a finger has to hold first (the drag
              library's long press), or the page would scroll instead. */}
          {reorderable &&
            (layout === 'desktop'
              ? ' Click and drag a row to change the order.'
              : ' Tap and hold a row, then drag it to change the order.')}
        </p>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          {kind === 'membership'
            ? 'None listed.'
            : a.class_levels.length > 0
              ? 'None listed, so the membership does not ask.'
              : 'None listed, so riders type theirs.'}
        </p>
      ) : (
        <DragDropContext onDragEnd={drop}>
          <Droppable droppableId={`${a.id}:${kind}`}>
            {(dropProvided) => (
              <ul ref={dropProvided.innerRef} {...dropProvided.droppableProps} className="space-y-2">
                {shown.map((row, i) => (
                  <Draggable
                    key={row.id}
                    draggableId={row.id}
                    index={i}
                    // Not while a row is open for a change or a removal, and
                    // not while anything is saving.
                    isDragDisabled={!reorderable || busy || editing === row.id || removing === row.id}
                  >
                    {(dragProvided, snapshot) =>
                      editing === row.id ? (
                        <li ref={dragProvided.innerRef} {...dragProvided.draggableProps}>
                          <RowForm association={a} kind={kind} row={row} run={run} busy={busy}
                            onDone={() => setEditing(null)} />
                        </li>
                      ) : (
                        <li
                          ref={dragProvided.innerRef}
                          {...dragProvided.draggableProps}
                          /* The handle is the whole row, not the ⠿ alone, as on
                           * the Class Builder: a one-character target is too
                           * small for a finger. Change and Remove still work,
                           * because the library starts no drag from a button. */
                          {...(dragProvided.dragHandleProps ?? {})}
                          className="rounded border px-3 py-2 space-y-2"
                          title={
                            dragProvided.dragHandleProps
                              ? layout === 'desktop'
                                ? 'Click and drag to change the order'
                                : 'Tap and hold, then drag to change the order'
                              : undefined
                          }
                          style={{
                            borderColor: COLORS.border,
                            backgroundColor: snapshot.isDragging ? COLORS.dragging : undefined,
                            // Stops the browser scrolling or selecting the row
                            // out from under a press that is becoming a drag.
                            ...(dragProvided.dragHandleProps
                              ? { touchAction: 'none', userSelect: 'none' as const, cursor: 'grab' }
                              : {}),
                            ...dragProvided.draggableProps.style,
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-sm min-w-0">
                              {reorderable && (
                                <span aria-hidden className="select-none shrink-0" style={{ color: COLORS.border }}>
                                  ⠿
                                </span>
                              )}
                              <span>
                                <span className="font-medium" style={{ color: COLORS.text }}>
                                  {row.name}
                                </span>
                                {rowDetail(row) && (
                                  <span className="text-xs" style={{ color: COLORS.muted }}>
                                    {` · ${rowDetail(row)}`}
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              <button type="button" className={SMALL} style={{ borderColor: COLORS.border }}
                                aria-label={`Change ${row.name} ${what}`} disabled={busy}
                                onClick={() => {
                                  setEditing(row.id);
                                  setRemoving(null);
                                }}>
                                Change
                              </button>
                              <button type="button" className={`${SMALL} text-red-600`}
                                style={{ borderColor: COLORS.border }}
                                aria-label={`Remove ${row.name} ${what}`} disabled={busy}
                                onClick={() => {
                                  setRemoving(row.id);
                                  setEditing(null);
                                }}>
                                Remove
                              </button>
                            </div>
                          </div>
                          {removing === row.id && (
                            <RemoveRow association={a} row={row} rows={rows} run={run} busy={busy}
                              onDone={() => setRemoving(null)} />
                          )}
                        </li>
                      )
                    }
                  </Draggable>
                ))}
                {dropProvided.placeholder}
              </ul>
            )}
          </Droppable>
        </DragDropContext>
      )}
      <ErrorLine error={error} />
      {adding ? (
        <RowForm association={a} kind={kind} run={run} busy={busy} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" className={SECONDARY} style={{ borderColor: COLORS.border }} disabled={busy}
          onClick={() => setAdding(true)}>
          {kind === 'membership' ? '+ Add a membership type' : `+ Add ${what}`}
        </button>
      )}
    </div>
  );
}

function RowForm({
  association: a,
  kind,
  row,
  run,
  busy,
  onDone,
}: {
  association: AdminAssociation;
  kind: ListKind;
  row?: ListRow;
  run: Run;
  busy: boolean;
  onDone: () => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [status, setStatus] = useState<string>(row?.rider_status ?? '');
  const [ends, setEnds] = useState<string>(row ? (row.ends ?? '') : 'december_31');
  const [error, setError] = useState<string | null>(null);
  const what = kindName(a, kind);

  const save = async () => {
    // A type has no rider status: only its name is sent.
    const body: Record<string, unknown> = { name: name.trim() };
    if (kind === 'card') Object.assign(body, { rider_status: status || null, ends: ends || null });
    const failed = row
      ? await run(`/api/admin/associations/${a.id}/list/${row.id}`, 'PATCH', body)
      : await run(`/api/admin/associations/${a.id}/list`, 'POST', { ...body, kind });
    if (failed) setError(failed);
    else onDone();
  };

  return (
    <div className="rounded border p-3 space-y-3" style={{ borderColor: COLORS.border }}>
      <div className={`grid gap-3 ${kind === 'card' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <Field label={row ? 'Name' : `New ${what}`}>
          <input className={INPUT} style={{ borderColor: COLORS.border }} value={name} maxLength={MAX_CARD_NAME_LENGTH}
            autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        {kind === 'card' && (
          <Field label="Category">
            <select className={INPUT} style={{ borderColor: COLORS.border }} value={status}
              onChange={(e) => setStatus(e.target.value)}>
              <option value="open">{RIDER_STATUS_LABELS.open}</option>
              <option value="amateur">{RIDER_STATUS_LABELS.amateur}</option>
              <option value="youth">{RIDER_STATUS_LABELS.youth}</option>
              <option value="">None</option>
            </select>
          </Field>
        )}
        {kind === 'card' && (
          <Field label="Runs out">
            <select className={INPUT} style={{ borderColor: COLORS.border }} value={ends}
              onChange={(e) => setEnds(e.target.value)}>
              {(Object.keys(ENDS_LABELS) as CardEnds[]).map((key) => (
                <option key={key} value={key}>
                  {ENDS_LABELS[key]}
                </option>
              ))}
              <option value="">Not said</option>
            </select>
          </Field>
        )}
      </div>
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <button type="button" className={PRIMARY} style={PRIMARY_STYLE} disabled={busy || !name.trim()} onClick={save}>
          {row ? 'Save' : `Add ${what}`}
        </button>
        <button type="button" className={SECONDARY} style={{ borderColor: COLORS.border }} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function RemoveRow({
  association: a,
  row,
  rows,
  run,
  busy,
  onDone,
}: {
  association: AdminAssociation;
  row: ListRow;
  rows: ListRow[];
  run: Run;
  busy: boolean;
  onDone: () => void;
}) {
  const [moveTo, setMoveTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const others = rows.filter((r) => r.id !== row.id);
  const isCard = row.kind === 'card';
  const what = kindName(a, row.kind);

  const remove = async () => {
    const suffix = row.held ? `?move_to=${encodeURIComponent(moveTo)}` : '';
    const failed = await run(`/api/admin/associations/${a.id}/list/${row.id}${suffix}`, 'DELETE');
    if (failed) setError(failed);
    else onDone();
  };

  return (
    <div className="space-y-2 text-sm">
      {row.held === 0 ? (
        <p>Remove {row.name}? Nobody holds it.</p>
      ) : (
        <>
          <p>
            Riders hold {row.name}. Move them to another {what} first, on their profile and at every show.
          </p>
          <label className="block space-y-1">
            <span style={{ color: COLORS.muted }}>Move them to</span>
            <select className={INPUT} style={{ borderColor: COLORS.border }} value={moveTo}
              onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">Choose…</option>
              {others.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
              <option value="none">{`No ${what}`}</option>
            </select>
          </label>
          {isCard && moveTo && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              {moveTo === 'none' ? `Their ${what} and its date come off.` : `Their ${what} keeps its date.`}
            </p>
          )}
        </>
      )}
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <button type="button" className="px-3 py-1.5 rounded text-sm font-medium bg-red-600 text-white disabled:opacity-50"
          disabled={busy || (row.held > 0 && !moveTo)} onClick={remove}>
          {row.held ? 'Move them and remove' : 'Yes, remove'}
        </button>
        <button type="button" className={SECONDARY} style={{ borderColor: COLORS.border }} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

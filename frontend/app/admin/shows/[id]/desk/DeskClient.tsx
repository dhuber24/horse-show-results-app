'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AddExhibitorForm from './AddExhibitorForm';
import MergeExhibitors from './MergeExhibitors';
import ByClassView from './ByClassView';
import CogginsOverridePanel from './CogginsOverridePanel';
import ExhibitorPanel from './ExhibitorPanel';
import type { AssociationOption, LookupOption } from './StaffAddHorseForm';
import {
  COLORS,
  exhibitorNumbers,
  healthAlerts,
  needsBackNumber,
  onlineSignup,
  paperworkToDo,
  unsignedWaivers,
} from './types';
import type { Desk, DeskExhibitor } from './types';
import { formatMoney } from '@/lib/financials';

type View = 'exhibitors' | 'classes';
type Filter = 'all' | 'no_back_number' | 'paperwork' | 'waivers' | 'no_entries';

const FILTER_LABELS: Record<Filter, string> = {
  all: 'Everyone',
  no_back_number: 'No back number',
  paperwork: 'Paperwork to check',
  waivers: 'Unsigned releases',
  no_entries: 'No classes yet',
};

function matchesFilter(desk: Desk, exhibitor: DeskExhibitor, filter: Filter): boolean {
  switch (filter) {
    case 'no_back_number':
      return needsBackNumber(desk, exhibitor);
    // The same count as the Paperwork badge on their panel, health problems
    // included — so there is no separate health filter: a lapsed Coggins is
    // paperwork to sort out whether or not the show inspects the original.
    case 'paperwork':
      return paperworkToDo(exhibitor, desk.requires_physical_document_check) > 0;
    case 'waivers':
      return unsignedWaivers(exhibitor).length > 0;
    case 'no_entries':
      return exhibitor.entries.length === 0;
    default:
      return true;
  }
}

/**
 * One person on the roster, however many exhibitor records they turn up under.
 *
 * A back number lives on the exhibitor record, one per show, so somebody who
 * appears twice with two numbers is two records with the same name — an old
 * account's record left behind when the account went and a new one made when
 * they signed up again, or a walk-up the office typed in before finding the
 * existing profile. Listing each record as its own row put the same person on
 * the desk twice. Grouped by name here, every back number's details sit under
 * one entry; nothing is merged, and each record keeps its own panel, classes,
 * paperwork and account, because a name is not proof two records are the same
 * person and the office can see both side by side to judge.
 */
type PersonGroup = { key: string; name: string; members: DeskExhibitor[] };

function personKey(exhibitor: DeskExhibitor): string {
  return exhibitor.exhibitor_name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** The live registration first, then a desk-added one, then a cancelled one. */
function memberRank(exhibitor: DeskExhibitor): number {
  if (exhibitor.cancelled_at) return 2;
  return exhibitor.signed_up ? 0 : 1;
}

function groupByPerson(exhibitors: DeskExhibitor[]): PersonGroup[] {
  const groups = new Map<string, PersonGroup>();
  for (const exhibitor of exhibitors) {
    const key = personKey(exhibitor);
    const group = groups.get(key) ?? { key, name: exhibitor.exhibitor_name, members: [] };
    group.members.push(exhibitor);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.members.sort(
      (a, b) =>
        memberRank(a) - memberRank(b) ||
        (a.back_number ?? Number.MAX_SAFE_INTEGER) - (b.back_number ?? Number.MAX_SAFE_INTEGER),
    );
    group.name = group.members[0].exhibitor_name;
  }
  // The backend already sorts the roster alphabetically; Map keeps that order.
  return Array.from(groups.values());
}

function haystack(exhibitor: DeskExhibitor): string {
  return [
    exhibitor.exhibitor_name,
    ...exhibitorNumbers(exhibitor).map((n) => `#${n} ${n}`),
    ...exhibitor.horses.map((h) => `${h.horse_name} ${h.barn_name ?? ''}`),
    ...exhibitor.entries.map((e) => `${e.horse_name ?? ''} ${e.class_number ?? ''} ${e.class_name ?? ''}`),
  ]
    .join(' ')
    .toLowerCase();
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide" style={{ color: COLORS.muted }}>{label}</p>
      <p className="text-lg font-semibold" style={{ color: tone ?? COLORS.text }}>{value}</p>
    </div>
  );
}

export default function DeskClient({
  showId,
  associations,
  breeds,
  colors,
  patterns,
  canMerge = false,
  initialExhibitorId = null,
}: {
  showId: string;
  associations: AssociationOption[];
  breeds: LookupOption[];
  colors: LookupOption[];
  patterns: LookupOption[];
  /** A GaitDesk admin. Nobody else joins two records of one person, or is told
   *  that one matches (`backend/exhibitor_reach.py`). */
  canMerge?: boolean;
  /** From `?exhibitor=` — whose panel to open on arrival. Financials links back
   *  here with it so the office can toggle between somebody's registration and
   *  their account without finding them in the roster twice. */
  initialExhibitorId?: string | null;
}) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>('exhibitors');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(initialExhibitorId);
  /** A walk-up just typed in who said they have a horse to enter. The form is
   *  opened in their panel rather than in the roster column it was requested
   *  from: the column is 20rem wide and the horse form is not built for it. */
  const [addHorseFor, setAddHorseFor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/shows/${showId}/desk`, { cache: 'no-store' });
    if (!res.ok) {
      setLoadError('Could not load the desk. Reload the page to try again.');
      setLoading(false);
      return;
    }
    setDesk(await res.json());
    setLoadError(null);
    setLoading(false);
  }, [showId]);

  useEffect(() => {
    load();
  }, [load]);

  const people = useMemo(() => groupByPerson(desk?.exhibitors ?? []), [desk]);

  // A person is listed when any of their records matches — somebody searched
  // for by the back number on their older record is still the same person.
  const shown = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return people.filter((group) =>
      group.members.some(
        (e) =>
          desk !== null &&
          matchesFilter(desk, e, filter) &&
          (tokens.length === 0 || tokens.every((t) => haystack(e).includes(t))),
      ),
    );
  }, [desk, people, query, filter]);

  // Selection is still an exhibitor id — the by-class view and the add form both
  // hand one over — and the panel shows the whole person that record belongs to.
  const selectedGroup = useMemo(
    () => people.find((g) => g.members.some((e) => e.exhibitor_id === selectedId)) ?? null,
    [people, selectedId],
  );

  // A selection that filters itself out of the list stays open — the desk is
  // mid-conversation with that person, and giving them a back number should not
  // close their panel just because "No back number" was the active filter.
  const rosterNumbers = useMemo(
    () => new Map((desk?.exhibitors ?? []).map((e) => [e.exhibitor_id, e.back_number] as const)),
    [desk],
  );

  // Arrived from Financials with somebody's id: their panel is already open on
  // the right, so this only has to put it on screen — on a phone or a laptop
  // the two columns stack and the panel is below the roster. Once only: every
  // save reloads the desk, and re-scrolling on each one would yank the page out
  // from under whoever is typing.
  const scrolledToArrival = useRef(false);
  useEffect(() => {
    if (scrolledToArrival.current || !initialExhibitorId || !desk) return;
    if (!desk.exhibitors.some((e) => e.exhibitor_id === initialExhibitorId)) return;
    scrolledToArrival.current = true;
    document
      .getElementById('desk-exhibitor-panel')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [desk, initialExhibitorId]);

  if (loading) return <p style={{ color: COLORS.muted }}>Loading the desk…</p>;
  if (loadError) return <p className="text-sm text-red-600">{loadError}</p>;
  if (!desk) return null;

  const t = desk.totals;
  // People, not checks, and by the filter's own rule: the stat and the
  // "Paperwork to check" filter beside the roster must read the same number.
  // `totals.paperwork_outstanding` counts individual sign-offs (24 checks
  // across 10 people read as "24") and leaves out health problems at a show
  // that does not inspect originals.
  const paperworkPeople = people.filter((g) =>
    g.members.some((e) => matchesFilter(desk, e, 'paperwork')),
  ).length;

  return (
    <div className="space-y-4">
      {/* Counts of registration work, and nothing else. What the show is owed in
          total is a Financials question — an exhibitor's own balance still shows
          on their panel, because they may be paying it at this counter. */}
      <div
        className="rounded-lg border p-4 grid grid-cols-2 sm:grid-cols-4 gap-4"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
      >
        <Stat label="Exhibitors" value={String(people.length)} />
        <Stat label="Entries" value={String(t.entries)} />
        <Stat
          label="No back #"
          value={String(t.no_back_number)}
          tone={t.no_back_number > 0 ? 'var(--warning)' : undefined}
        />
        <Stat
          label="Paperwork to check"
          value={String(paperworkPeople)}
          tone={paperworkPeople > 0 ? 'var(--warning)' : undefined}
        />
      </div>

      <div className="flex gap-1 border-b" style={{ borderColor: COLORS.border }}>
        {(['exhibitors', 'classes'] as View[]).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-current={view === v ? 'page' : undefined}
            className="px-4 py-2 text-sm font-medium rounded-t-lg border border-b-0 transition-colors"
            style={
              view === v
                ? { backgroundColor: COLORS.surface, borderColor: COLORS.border, color: COLORS.text }
                : { backgroundColor: 'transparent', borderColor: 'transparent', color: COLORS.muted }
            }
          >
            {v === 'exhibitors' ? 'By exhibitor' : 'By class'}
          </button>
        ))}
      </div>

      {view === 'classes' ? (
        <ByClassView
          showId={showId}
          desk={desk}
          onChanged={load}
          onPickExhibitor={(exhibitorId) => {
            setSelectedId(exhibitorId);
            setFilter('all');
            setQuery('');
            setView('exhibitors');
          }}
        />
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-4 items-start">
          <div className="space-y-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, back #, horse…"
              className="w-full border rounded-lg px-3 py-2 text-sm"
              style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface, color: COLORS.text }}
            />

            <div className="flex flex-wrap gap-1">
              {(Object.keys(FILTER_LABELS) as Filter[]).map((f) => {
                const count =
                  f === 'all'
                    ? people.length
                    : people.filter((g) => g.members.some((e) => matchesFilter(desk, e, f))).length;
                const disabled = f !== 'all' && count === 0 && filter !== f;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    aria-pressed={filter === f}
                    disabled={disabled}
                    title={disabled ? `Nobody at this show is in "${FILTER_LABELS[f]}"` : undefined}
                    className="text-xs font-medium px-2.5 py-1 rounded-full border transition disabled:opacity-40"
                    style={
                      filter === f
                        ? { backgroundColor: COLORS.accent, borderColor: COLORS.accent, color: 'var(--surface)' }
                        : { backgroundColor: COLORS.surface, borderColor: COLORS.border, color: COLORS.accent }
                    }
                  >
                    {FILTER_LABELS[f]} {count > 0 && <span className="opacity-70">{count}</span>}
                  </button>
                );
              })}
            </div>

            {adding ? (
              <AddExhibitorForm
                showId={showId}
                signup={onlineSignup(desk)}
                onRoster={rosterNumbers}
                associations={associations}
                breeds={breeds}
                colors={colors}
                patterns={patterns}
                onAdded={async (exhibitorId, opts) => {
                  setAdding(false);
                  setFilter('all');
                  setQuery('');
                  setAddHorseFor(opts?.addHorse ? exhibitorId : null);
                  await load();
                  setSelectedId(exhibitorId);
                  if (opts?.addHorse) {
                    // The horse form is in the panel, which is beside the
                    // roster on a desktop and *below* it once the columns
                    // stack — where a button that appeared to do nothing is
                    // the whole failure.
                    requestAnimationFrame(() =>
                      document
                        .getElementById('desk-exhibitor-panel')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                    );
                  }
                }}
                onCancel={() => setAdding(false)}
              />
            ) : (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="w-full border-2 border-dashed rounded-lg p-2.5 text-sm font-medium hover:bg-amber-50 transition-colors"
                style={{ borderColor: COLORS.border, color: COLORS.accent }}
              >
                + Add someone to this show
              </button>
            )}

            {shown.length === 0 ? (
              <p className="text-sm px-1 py-3" style={{ color: COLORS.muted }}>
                {desk.exhibitors.length === 0
                  ? 'Nobody is on this show’s roster yet. Exhibitors appear here once they sign up, or add one above.'
                  : 'Nobody matches.'}
              </p>
            ) : (
              <ul
                className="rounded-lg border divide-y overflow-hidden lg:max-h-[70vh] lg:overflow-y-auto"
                style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
              >
                {shown.map((group) => {
                  const members = group.members;
                  const isSelected = selectedGroup?.key === group.key;
                  const classCount = members.reduce((n, e) => n + e.entries.length, 0);
                  const potCount = members.reduce((n, e) => n + e.side_pot_ids.length, 0);
                  const toCheck = members.reduce(
                    (n, e) => n + paperworkToDo(e, desk.requires_physical_document_check),
                    0,
                  );
                  const alerts = members.some((e) => healthAlerts(e).length > 0);
                  const unsigned = members.some((e) => unsignedWaivers(e).length > 0);
                  const owing = members.reduce((n, e) => n + Math.max(e.balance_cents, 0), 0);
                  // Checked out at the desk (migration 200): every record of
                  // theirs, so somebody half checked out still shows as here.
                  const checkedOut = members.every((e) => Boolean(e.checked_out_at));
                  // Every number on every record: one per horse at a show
                  // that numbers horses (migration 161).
                  const numbers = members.flatMap(exhibitorNumbers).map((n) => `#${n}`);
                  return (
                    <li key={group.key}>
                      <button
                        type="button"
                        onClick={() => {
                          // One-shot: picking anybody off the roster clears it,
                          // so coming back to this person later opens their
                          // panel as it normally would.
                          setAddHorseFor(null);
                          setSelectedId(members[0].exhibitor_id);
                        }}
                        className="w-full text-left px-3 py-2.5 transition-colors hover:bg-amber-50"
                        style={isSelected ? { backgroundColor: 'var(--bg-subtle)' } : undefined}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium truncate" style={{ color: COLORS.text }}>
                            {group.name}
                          </span>
                          <span className="font-mono text-sm shrink-0" style={{ color: COLORS.accent }}>
                            {numbers.length > 0 ? numbers.join(' · ') : '—'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1 text-xs" style={{ color: COLORS.muted }}>
                          <span>{classCount} class{classCount === 1 ? '' : 'es'}</span>
                          {members.length > 1 && <span>· {members.length} registrations</span>}
                          {potCount > 0 && <span>· {potCount} pot{potCount === 1 ? '' : 's'}</span>}
                          {toCheck > 0 && (
                            <span style={{ color: 'var(--warning)' }}>· {toCheck} to check</span>
                          )}
                          {alerts && <span style={{ color: 'var(--error-strong)' }}>· ⚠ health</span>}
                          {unsigned && <span style={{ color: 'var(--warning)' }}>· unsigned</span>}
                          {owing > 0 && (
                            <span style={{ color: 'var(--error)' }}>· {formatMoney(owing)} owing</span>
                          )}
                          {checkedOut && <span style={{ color: 'var(--success)' }}>· checked out</span>}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div id="desk-exhibitor-panel">
            {selectedGroup ? (
              <div className="space-y-6">
                {selectedGroup.members.length > 1 && (
                  <div
                    className="rounded-lg border p-3 text-sm"
                    style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
                  >
                    <strong>{selectedGroup.name}</strong> is on this show under{' '}
                    {selectedGroup.members.length} exhibitor records, each with its own back number,
                    classes, paperwork and account — shown together below.{' '}
                    {canMerge ? (
                      'If they are the same person, join the records: everything moves onto the one you keep.'
                    ) : (
                      <>
                        If they are the same person, remove the one that shouldn&rsquo;t be here.
                        Where both have classes or payments,{' '}
                        <Link
                          href="/contact?topic=running_shows"
                          className="underline font-medium"
                          style={{ color: COLORS.accent }}
                        >
                          ask GaitDesk to join them
                        </Link>
                        : to protect exhibitors&rsquo; details, only GaitDesk can.
                      </>
                    )}
                  </div>
                )}
                {/* Draws nothing unless it finds a match, which it looks for
                    beyond this show's roster: the office record typed in at
                    the August show is not on it, and the same person here is
                    what has to find it. */}
                {canMerge && (
                  <MergeExhibitors
                    // Keyed so switching to another person on the roster starts
                    // the control closed rather than showing the last person's
                    // candidate list.
                    key={selectedGroup.key}
                    showId={showId}
                    exhibitor={selectedGroup.members[0]}
                    onRoster={rosterNumbers}
                    onMerged={async (keptId) => {
                      await load();
                      setSelectedId(keptId);
                    }}
                  />
                )}
                {selectedGroup.members.map((member, index) => (
                  <div key={member.exhibitor_id} className="space-y-2">
                    {selectedGroup.members.length > 1 && (
                      <p
                        className="text-xs font-semibold uppercase tracking-wide"
                        style={{ color: COLORS.accent }}
                      >
                        {exhibitorNumbers(member).length > 0
                          ? `Back #${exhibitorNumbers(member).join(', #')}`
                          : 'No back number'}
                        {' · '}
                        {member.cancelled_at
                          ? 'cancelled registration'
                          : member.signed_up
                            ? 'signed up'
                            : 'added at the desk'}
                      </p>
                    )}
                    <ExhibitorPanel
                      showId={showId}
                      desk={desk}
                      exhibitor={member}
                      associations={associations}
                      breeds={breeds}
                      colors={colors}
                      patterns={patterns}
                      openAddHorse={member.exhibitor_id === addHorseFor}
                      onChanged={load}
                      onRemoved={() => {
                        // Keep the person open on whichever record is left.
                        const next = selectedGroup.members.find((_, i) => i !== index);
                        setSelectedId(next?.exhibitor_id ?? null);
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div
                className="rounded-lg border p-8 text-center"
                style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
              >
                <p className="text-sm" style={{ color: COLORS.muted }}>
                  Pick someone from the list to give them a back number, enter their classes, and
                  check their paperwork — all from here.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <CogginsOverridePanel showId={showId} />
    </div>
  );
}

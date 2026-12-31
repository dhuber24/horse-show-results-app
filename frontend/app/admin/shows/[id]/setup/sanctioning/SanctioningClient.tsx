'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CLUB_SANCTION_UNITS,
  cardedJudgeCount,
  classPrice,
  judgesLabel,
  unitLabel,
  usesJudgeCount,
  type ClubSanctionUnit,
  type PanelJudge,
} from '@/lib/fee-units';
import { AutosaveNavLink, useRegisterStepAutosave } from '../_lib/StepAutosave';
import FoldingSection from '@/components/FoldingSection';
import { errorMessage } from '@/lib/api-error';
import { hashNumber } from '@/lib/class-number';
import { formatMoney } from '@/lib/my-shows';
import type { ShowClub } from '@/lib/show-clubs';

/**
 * Club Fees & Classes: what each of the show's clubs charges, and which of its
 * classes it approves.
 *
 * Neither charges anybody on its own (a $3 per-class fee against zero approved
 * classes is indistinguishable from a working sanction), so a club's two answers
 * are in one section. The step sits after the classes' because there is
 * nothing for a club to approve before there is a schedule. *Which* clubs was its
 * first question until 2026-12-29, and is Step 1's now, beside the breed
 * associations (`ShowAssociationsQuestion`).
 *
 * Pricing a club is an amount *and* a unit (migration 133), the same pair the
 * Fees step asks for on the show's own class fees and drawn from the same
 * vocabulary. Per class was the only thing a club could charge until then, so an
 * all-day fee per horse or a per-judge assessment had to be worked out by hand
 * into a flat number — or left off the app. Whichever unit is picked, the charge
 * is counted over the classes ticked below it and nowhere else.
 *
 * One Save button for the step, and leaving the step saves it too — see
 * `setup/_lib/StepAutosave.tsx`. Each club is saved on its own (`PUT
 * /shows/{id}/classes/sanctioning/{club}`), and the list of them never: a club
 * picked on Step 1 in another tab since this page was opened would go.
 */

export type SanctionedClass = {
  id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  entry_fee_cents: number;
  /** How that is charged (migration 259); every entry pays it unless it says. */
  entry_fee_unit?: string;
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  borderSoft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function dollarsToCents(input: string): number {
  const n = Number.parseFloat(input);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function formatDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * What this club's fee will actually charge, spelled out.
 *
 * The same job `chargeExplanation` does for the show's own fees, and for the same
 * reason: a rate and a unit do not tell a manager what they just set up, and
 * the number they are checking against a paper show bill is the product. The
 * approved-class count is in every sentence because it is the other half of
 * every one of these charges — a $45 all-day fee against zero ticked classes
 * charges nobody, and is indistinguishable from a working sanction otherwise.
 */
function sanctionExplanation(
  unit: ClubSanctionUnit,
  cents: number,
  approved: number,
  judgeCount: number,
  judgeCode: string | null = null,
): string {
  if (cents === 0) {
    return 'No fee set — ticking classes for this club charges nobody.';
  }
  const rate = formatMoney(cents);
  const classes = `${approved} approved class${approved === 1 ? '' : 'es'}`;
  if (approved === 0) {
    return `${rate} ${unitLabel(unit)}, on no classes yet — tick its classes below.`;
  }
  if (usesJudgeCount(unit) && judgeCount === 0) {
    return `${rate} per judge, and this show has no judges assigned yet — so it is charging nothing.`;
  }
  switch (unit) {
    case 'per_entry':
      return `${rate} × ${classes} = ${formatMoney(cents * approved)} on an entry in every one.`;
    case 'per_exhibitor':
      return `${rate} once per exhibitor who enters any of its ${classes}, however many horses they bring.`;
    case 'per_horse':
      return `${rate} for each horse they enter in its ${classes}.`;
    case 'per_judge_per_exhibitor':
      return `${rate} × ${judgesLabel(judgeCount, judgeCode)} = ${formatMoney(
        cents * judgeCount,
      )} per exhibitor who enters any of its ${classes}.`;
    case 'per_judge_per_horse':
      return `${rate} × ${judgesLabel(judgeCount, judgeCode)} = ${formatMoney(
        cents * judgeCount,
      )} for each horse they enter in its ${classes}.`;
    default:
      return '';
  }
}

/** One club's answers as the page holds them until they are saved. */
type Draft = {
  /** As typed, in dollars; '' charges nothing. */
  fee: string;
  unit: ClubSanctionUnit;
  classIds: Set<string>;
};

const draftOf = (club: ShowClub): Draft => ({
  fee: club.fee_amount_cents > 0 ? centsToDollars(club.fee_amount_cents) : '',
  unit: club.fee_unit,
  classIds: new Set(club.class_ids),
});

const sameAnswers = (a: Draft, b: Draft): boolean =>
  dollarsToCents(a.fee) === dollarsToCents(b.fee) &&
  a.unit === b.unit &&
  a.classIds.size === b.classIds.size &&
  [...a.classIds].every((id) => b.classIds.has(id));

export default function SanctioningClient({
  showId,
  clubs,
  classes,
  judges,
}: {
  showId: string;
  /** The clubs Step 1 picked, with what each charges and approves. */
  clubs: ShowClub[];
  classes: SanctionedClass[];
  /** This show's judge panel, with what each judge is carded with. A club
   *  charging per judge multiplies by the judges carded with *that club* — or
   *  the whole panel when nobody on it is — so a show with none assigned yet
   *  charges nothing for one, which the screen says outright rather than
   *  leaving the manager to find out on somebody's bill. */
  judges: PanelJudge[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // By club. One saved here is `saved` as it was sent, until the page is read again.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saved, setSaved] = useState<Record<string, Draft>>({});
  const savedOf = (club: ShowClub) => saved[club.association_id] ?? draftOf(club);
  const answersOf = (club: ShowClub) => drafts[club.association_id] ?? savedOf(club);
  const unsaved = clubs.filter((club) => !sameAnswers(answersOf(club), savedOf(club)));
  const dirty = unsaved.length > 0;

  function change(club: ShowClub, changes: Partial<Draft>) {
    setSuccessMsg(null);
    setDrafts((prev) => ({ ...prev, [club.association_id]: { ...answersOf(club), ...changes } }));
  }

  /**
   * Write whatever has changed. Throws on a failure so the step's autosave
   * leaves the manager on the screen with the error rather than carrying them
   * forward from it; the Save button catches and shows the same message.
   */
  async function persist(): Promise<void> {
    for (const club of unsaved) {
      const answers = answersOf(club);
      const res = await fetch(`/api/shows/${showId}/classes/sanctioning/${club.association_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          class_ids: [...answers.classIds],
          fee_amount_cents: dollarsToCents(answers.fee),
          fee_unit: answers.unit,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(errorMessage(json, `Could not save what ${club.code} charges and approves.`));
      }
      setSaved((prev) => ({ ...prev, [club.association_id]: answers }));
    }
  }

  // Every club's section is saved by the one Save button, so they start open and
  // fold once it saves (`FoldingSection`); a save that fails opens them again.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const foldAll = (after: boolean) =>
    setFolded(after ? Object.fromEntries(clubs.map((club) => [club.association_id, true])) : {});

  async function saveAll(): Promise<void> {
    setError(null);
    setSuccessMsg(null);
    try {
      await persist();
      foldAll(true);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save what the clubs charge and approve.');
      foldAll(false);
      throw e;
    }
  }

  useRegisterStepAutosave(
    async () => {
      if (dirty) await saveAll();
    },
    () => dirty,
  );

  async function save() {
    setBusy(true);
    try {
      await saveAll();
      setSuccessMsg('Club fees and classes saved.');
    } catch {
      // `saveAll` says why.
    } finally {
      setBusy(false);
    }
  }

  const step1 = (
    <AutosaveNavLink
      href={`/admin/shows/${showId}/edit`}
      className="underline"
      style={{ color: 'var(--accent)' }}
    >
      Step 1, Basics &amp; Staff
    </AutosaveNavLink>
  );

  if (clubs.length === 0) {
    return (
      <p
        className="rounded border p-4 text-sm"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
      >
        No club sanctions this show, so there is nothing to set here. Clubs are picked on {step1}.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {error}
        </div>
      )}
      {successMsg && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--success-border)', backgroundColor: 'var(--success-bg)', color: 'var(--success-strong)' }}
        >
          {successMsg}
        </div>
      )}

      <p className="text-sm" style={{ color: COLORS.muted }}>
        A club&apos;s points apply to the classes it approves, and its fee is charged on those classes and nowhere else.
        Clubs are picked on {step1}.
      </p>

      {classes.length === 0 && (
        <div
          className="rounded border p-4 text-sm"
          style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft, color: COLORS.warn }}
        >
          This show has no classes yet, so there is nothing for a club to approve. Add them on the{' '}
          <Link
            href={`/admin/shows/${showId}/setup/divisions-events?tab=classes`}
            className="underline"
            style={{ color: 'var(--accent)' }}
          >
            Divisions, Events &amp; Classes step
          </Link>{' '}
          and come back. What each club charges can be set now.
        </div>
      )}

      {clubs.map((club) => (
        <ClubSection
          key={club.association_id}
          club={club}
          answers={answersOf(club)}
          judges={judges}
          classes={classes}
          onChange={(changes) => change(club, changes)}
          open={!folded[club.association_id]}
          onToggle={() => setFolded((prev) => ({ ...prev, [club.association_id]: !prev[club.association_id] }))}
        />
      ))}

      <div className="flex items-center justify-end gap-3">
        <span className="text-xs" style={{ color: COLORS.muted }}>
          {dirty ? 'Unsaved changes — moving on saves them too.' : ' '}
        </span>
        <button
          type="button"
          onClick={save}
          disabled={busy || !dirty}
          title={dirty ? undefined : 'Nothing has changed.'}
          className="text-sm rounded px-4 py-2 disabled:opacity-50"
          style={{ backgroundColor: COLORS.warn, color: 'var(--surface)' }}
        >
          {busy ? 'Saving…' : 'Save club fees & classes'}
        </button>
      </div>
    </div>
  );
}

/** One club: its fee, what the fee counts, and the classes it approves. */
function ClubSection({
  club,
  answers,
  judges,
  classes,
  onChange,
  open,
  onToggle,
}: {
  club: ShowClub;
  answers: Draft;
  judges: PanelJudge[];
  classes: SanctionedClass[];
  onChange: (changes: Partial<Draft>) => void;
  /** The step folds it (`FoldingSection`) once it saves. */
  open: boolean;
  onToggle: () => void;
}) {
  const cents = dollarsToCents(answers.fee);
  const approved = answers.classIds.size;
  const carded = cardedJudgeCount(judges, { id: club.association_id, code: club.code });
  return (
    <FoldingSection
      title={
        <>
          {club.name}{' '}
          <span className="font-mono text-xs normal-case" style={{ color: 'var(--accent)' }}>
            {club.code}
          </span>
        </>
      }
      summary={[
        cents > 0 ? `${formatMoney(cents)} ${unitLabel(answers.unit)}` : 'No fee',
        classes.length > 0 ? `approves ${approved} of ${classes.length} classes` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      open={open}
      onToggle={onToggle}
    >
      <div className="flex items-end gap-3 flex-wrap">
        <label className="block">
          <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
            {club.code} fee ($)
          </span>
          <input
            type="text"
            inputMode="decimal"
            value={answers.fee}
            onChange={(e) => onChange({ fee: e.target.value })}
            className="w-32 border rounded px-3 py-2 text-sm"
            style={{ borderColor: COLORS.border }}
            placeholder="e.g. 3.00"
          />
        </label>
        <label className="block">
          <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
            Charged
          </span>
          <select
            value={answers.unit}
            onChange={(e) => onChange({ unit: e.target.value as ClubSanctionUnit })}
            className="border rounded px-2 py-2 text-sm"
            style={{ borderColor: COLORS.border, color: COLORS.text }}
          >
            {CLUB_SANCTION_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unitLabel(unit)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs pb-2" style={{ color: COLORS.muted }}>
          {sanctionExplanation(answers.unit, cents, approved, carded.count, carded.code)}
        </p>
      </div>
      {classes.length > 0 && (
        <ClubClassPicker
          code={club.code}
          classes={classes}
          selected={answers.classIds}
          onChange={(classIds) => onChange({ classIds })}
        />
      )}
    </FoldingSection>
  );
}

/**
 * One half of the All / Ticked pair. Filled when it is the view being shown,
 * because two outlined buttons side by side say which one you may press and
 * not which one you are looking at.
 */
function ViewButton({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className="text-xs px-2 py-1"
      style={{
        backgroundColor: active ? COLORS.warn : COLORS.bg,
        color: active ? 'var(--surface)' : COLORS.warn,
      }}
    >
      {children}
    </button>
  );
}

/**
 * One club's class list. Controlled — it holds no draft of its own and has no
 * Save button, because the step saves as a whole. Day-grouped with a filter,
 * and select/clear scoped to what the filter is showing: somebody who typed
 * "Pleasure" to find the eleven pleasure classes means those eleven, and a
 * 172-class show is not worked one checkbox at a time.
 *
 * Two views, because ticking the list and checking the list are different jobs.
 * **All** is where the work is done; **Ticked** is the answer on its own — the
 * twenty-one classes this club approves, without scrolling a 172-row schedule
 * hunting for ticks. That review is what somebody does before leaving the step,
 * and against a paper show bill it is the only view that can be read straight
 * down. The text filter narrows whichever view is showing, so "Ticked" plus
 * "Pleasure" answers "which pleasure classes did I give this club?".
 */
function ClubClassPicker({
  code,
  classes,
  selected,
  onChange,
}: {
  code: string;
  classes: SanctionedClass[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<'all' | 'selected'>('all');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    // Both narrowings compose, and the ticked one reads off `selected` rather
    // than a frozen copy: unticking a class in the Ticked view drops it out of
    // the list on the spot, which is what taking it off the club's list means.
    // A snapshot would leave a row behind that says it is not approved, which
    // is the same list disagreeing with itself.
    return classes.filter(
      (c) =>
        (view === 'all' || selected.has(c.id)) &&
        (!q ||
          c.class_name.toLowerCase().includes(q) ||
          c.class_number.toLowerCase().includes(q)),
    );
  }, [classes, filter, view, selected]);

  const byDay = useMemo(() => {
    const map = new Map<string, SanctionedClass[]>();
    for (const c of filtered) {
      const list = map.get(c.class_date) ?? [];
      list.push(c);
      map.set(c.class_date, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  }

  function setAllVisible(on: boolean) {
    const next = new Set(selected);
    for (const c of filtered) {
      if (on) next.add(c.id);
      else next.delete(c.id);
    }
    onChange(next);
  }

  const visibleSelected = filtered.filter((c) => selected.has(c.id)).length;
  const searching = filter.trim().length > 0;
  // What the bulk buttons would act on, said in words. "all" is only honest
  // when nothing is narrowing the list — with either filter on it is a subset,
  // and a button reading "Clear all" that clears eleven of a hundred and
  // seventy-two is the one press nobody can undo.
  const visibleDescription = searching
    ? `the ${filtered.length} class${filtered.length === 1 ? '' : 'es'} matching "${filter.trim()}"${
        view === 'selected' ? ' that are ticked' : ''
      }`
    : view === 'selected'
      ? `the ${filtered.length} class${filtered.length === 1 ? '' : 'es'} ticked for this club`
      : 'every class in the show';

  return (
    <div>
      <p className="text-sm font-medium mb-2" style={{ color: COLORS.text }}>
        Classes {code} approves
      </p>
      {/* Edge to edge under the title, as the card had it before it folded. */}
      <div className="-mx-4 -mb-4 border-t" style={{ borderColor: COLORS.borderSoft }}>
        <div
          className="px-4 py-2 flex items-center gap-2 flex-wrap border-b"
          style={{ borderColor: COLORS.borderSoft }}
        >
          {/* Which classes the list is showing. First in the row because it is
              the lens everything after it works through — the text filter
              narrows this view, and the bulk buttons act on what it leaves. */}
          <div className="flex rounded border overflow-hidden" style={{ borderColor: COLORS.border }}>
            <ViewButton
              active={view === 'all'}
              onClick={() => setView('all')}
              title="Show every class in the show"
            >
              All ({classes.length})
            </ViewButton>
            <ViewButton
              active={view === 'selected'}
              onClick={() => setView('selected')}
              title={
                selected.size === 0
                  ? 'Nothing is ticked for this club yet'
                  : `Show only the ${selected.size} class${
                      selected.size === 1 ? '' : 'es'
                    } ticked for this club`
              }
            >
              Ticked ({selected.size})
            </ViewButton>
          </div>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by number or name"
            aria-label={`Filter the classes ${code} approves by number or name`}
            className="text-sm border rounded px-2 py-1"
            style={{ borderColor: COLORS.border }}
          />
          <button
            type="button"
            onClick={() => setAllVisible(true)}
            /* Every row in the Ticked view is ticked already, so there is
               nothing for this to do. Disabled with a reason rather than
               hidden: a control that vanishes reads as a bug in a toolbar
               somebody was just using. */
            disabled={view === 'selected'}
            className="text-xs rounded px-2 py-1 border disabled:opacity-50"
            style={{ borderColor: COLORS.border, color: COLORS.warn }}
            title={
              view === 'selected'
                ? 'Every class in this view is already ticked — switch to All to add more'
                : `Tick ${visibleDescription}`
            }
          >
            Select {searching ? `matching (${filtered.length})` : 'all'}
          </button>
          <button
            type="button"
            onClick={() => setAllVisible(false)}
            className="text-xs rounded px-2 py-1 border"
            style={{ borderColor: COLORS.border, color: COLORS.warn }}
            title={`Untick ${visibleDescription}`}
          >
            Clear{' '}
            {searching
              ? `matching (${visibleSelected})`
              : view === 'selected'
                ? `these (${visibleSelected})`
                : 'all'}
          </button>
        </div>

        <div className="overflow-y-auto" style={{ maxHeight: '360px' }}>
          {byDay.length === 0 ? (
            <p className="p-3 text-sm" style={{ color: COLORS.muted }}>
              {/* An empty Ticked view is not a failed search — it is the honest
                  answer to "what has this club got so far?", and saying "no
                  matching classes" over it reads as the filter being broken. */}
              {view === 'selected' && !searching
                ? `No classes are ticked for ${code} yet — switch to All and tick the ones it approves.`
                : view === 'selected'
                  ? 'None of the ticked classes match that filter.'
                  : 'No matching classes.'}
            </p>
          ) : (
            byDay.map(([day, dayClasses]) => (
              <div key={day}>
                <div
                  className="px-3 py-1.5 text-xs font-medium sticky top-0"
                  style={{ backgroundColor: 'var(--background)', color: 'var(--text-deep)' }}
                >
                  {formatDay(day)}
                </div>
                {dayClasses.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2 px-3 py-1.5 text-sm border-t cursor-pointer hover:bg-amber-50"
                    style={{ borderColor: COLORS.borderSoft }}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                    <span
                      className="text-xs font-mono px-1.5 py-0.5 rounded"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}
                    >
                      {hashNumber(c.class_number)}
                    </span>
                    <span style={{ color: COLORS.text }}>{c.class_name}</span>
                    <span className="ml-auto text-xs" style={{ color: COLORS.muted }}>
                      {c.entry_fee_cents > 0 ? classPrice(c.entry_fee_cents, c.entry_fee_unit) : '—'}
                    </span>
                  </label>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

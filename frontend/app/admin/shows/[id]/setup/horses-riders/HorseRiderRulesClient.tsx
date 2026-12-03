'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRegisterStepAutosave, useRegisterUnsavedChanges } from '../_lib/StepAutosave';
import BackNumberQuestion, { backNumberLabel, type BackNumberPer } from '@/components/BackNumberQuestion';
import { errorMessage } from '@/lib/api-error';
import type { RuleMode, RuleName } from '@/lib/horse-rider-rules';

/**
 * The show's Horses & Riders rules (migration 210): two sections, each with
 * no rule (the default) or a number set by division, by event type /
 * discipline, or by both — `backend/horse_rider_rules.py` says what each
 * counts. Above them, the one horse per class rule: a horse is shown once in
 * each class, unless the show ticks a box and the classes it allows a horse
 * more than once in, such as a fun class (migration 213).
 *
 * Under a choice, one number for all of its divisions or events, or a
 * different number for each (migration 214); the one number is the rule's,
 * whichever way it is counted. The lists of numbers start folded to a line
 * saying how many are set; a box left blank is no limit there. Until the office
 * saves, the show has no rules, and the banner says so.
 *
 * First on the page, who a back number belongs to (`shows.back_number_per`,
 * migrations 161 and 178) — moved here from Step 1 on 2026-12-02, since it is
 * the other question about horse and rider pairs. It is a column on the show,
 * not part of the rules, so it saves through `PATCH /shows/{id}` on its own
 * and only when it changed: answering it does not answer the rules.
 */

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  border: 'var(--border)',
  surface: 'var(--surface)',
  subtle: 'var(--bg-subtle)',
} as const;

type Division = {
  id: string;
  name: string;
  /** The name with its riders' ages, "Jr. (11-13)" (migration 212). */
  label?: string;
  class_count: number;
};
type Discipline = { id: string; name: string; class_count: number };
type Pair = { division_id: string; discipline_id: string; class_count: number };
type Limit = { rule: RuleName; division_id: string | null; discipline_id: string | null; max_count: number };
/** A class, for the box that lets a horse into it more than once. */
type StepClass = {
  id: string;
  /** "Class 90 (Egg & Spoon)" */
  label: string;
  /** Leaving it out of high point is what usually marks a fun class. */
  high_point_eligible: boolean;
  /** Ticked: a horse may go in more than once while the show's box is on. */
  horse_more_than_once: boolean;
};

export type HorseRiderRules = {
  answered: boolean;
  horses_per_rider: RuleMode;
  riders_per_horse: RuleMode;
  /** Under each answer: one number for all (`_count`, null for no limit) or a
   *  different number for each (`_each`, the `limits`) (migration 214). */
  horses_per_rider_each: boolean;
  horses_per_rider_count: number | null;
  riders_per_horse_each: boolean;
  riders_per_horse_count: number | null;
  /** The box: a horse more than once in the classes ticked (migration 213). */
  horse_more_than_once: boolean;
  limits: Limit[];
  divisions: Division[];
  disciplines: Discipline[];
  pairs: Pair[];
  /** Every class, in the schedule's order. */
  classes: StepClass[];
};

type Draft = {
  modes: Record<RuleName, RuleMode>;
  /** Every number typed, for every choice, keyed by `keyOf`. */
  numbers: Record<string, string>;
  /** A different number for each division or event, rather than one for all. */
  each: Record<RuleName, boolean>;
  /** The one number for all, as typed. */
  counts: Record<RuleName, string>;
  /** The one horse per class box. */
  horseAgain: boolean;
  /** The classes ticked under it, sorted — kept while the box is off. */
  againClassIds: string[];
};

const RULES: RuleName[] = ['horses_per_rider', 'riders_per_horse'];

/** The `open` key of the one horse per class list, and the `folded` key of
 *  its box. The rules' boxes are keyed by their `RuleName`. */
const AGAIN_LIST = 'horse_more_than_once';
/** The `folded` key of the back numbers box. */
const BACK_CARD = 'back_numbers';

const keyOf = (rule: RuleName, divisionId: string | null, disciplineId: string | null) =>
  `${rule}|${divisionId ?? ''}|${disciplineId ?? ''}`;

const labelOf = (d: Division) => d.label ?? d.name;

function draftOf(rules: HorseRiderRules): Draft {
  return {
    modes: { horses_per_rider: rules.horses_per_rider, riders_per_horse: rules.riders_per_horse },
    numbers: Object.fromEntries(
      rules.limits.map((l) => [keyOf(l.rule, l.division_id, l.discipline_id), String(l.max_count)]),
    ),
    each: { horses_per_rider: rules.horses_per_rider_each, riders_per_horse: rules.riders_per_horse_each },
    counts: {
      horses_per_rider: rules.horses_per_rider_count == null ? '' : String(rules.horses_per_rider_count),
      riders_per_horse: rules.riders_per_horse_count == null ? '' : String(rules.riders_per_horse_count),
    },
    horseAgain: rules.horse_more_than_once,
    againClassIds: rules.classes
      .filter((c) => c.horse_more_than_once)
      .map((c) => c.id)
      .sort(),
  };
}

/** A number as typed: null for blank, NaN for anything but 1-99. */
function count(value: string | undefined): number | null {
  if (!value || value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : Number.NaN;
}

const NOT_A_NUMBER = 'Enter a whole number from 1 to 99, or leave the box blank for no limit.';

/** Which choice a number for one division, event or pair belongs to. */
const shapeOf = (divisionId: string, disciplineId: string): RuleMode =>
  divisionId && disciplineId ? 'division_discipline' : divisionId ? 'division' : 'discipline';

/** The `requestOf` key of a rule's one number for all. */
const COUNT_KEY = (rule: RuleName) => `${rule}|count`;

/** What a save sends — every number typed, whichever choice it was typed
 *  under — or why it cannot be sent yet. A box the office can see that is not
 *  a number stops the save; one under a choice it has left is dropped. */
function requestOf(draft: Draft): { body: Record<string, unknown> } | { problem: string; key: string } {
  const limits: Limit[] = [];
  for (const [key, value] of Object.entries(draft.numbers)) {
    const n = count(value);
    if (n == null) continue;
    const [rule, divisionId, disciplineId] = key.split('|') as [RuleName, string, string];
    if (Number.isNaN(n)) {
      if (draft.each[rule] && draft.modes[rule] === shapeOf(divisionId, disciplineId)) return { problem: NOT_A_NUMBER, key };
      continue;
    }
    limits.push({
      rule: rule as RuleName,
      division_id: divisionId || null,
      discipline_id: disciplineId || null,
      max_count: n,
    });
  }
  const counts = {} as Record<RuleName, number | null>;
  for (const rule of RULES) {
    const n = count(draft.counts[rule]);
    if (n != null && Number.isNaN(n)) {
      if (draft.modes[rule] !== 'none' && !draft.each[rule]) return { problem: NOT_A_NUMBER, key: COUNT_KEY(rule) };
      counts[rule] = null;
    } else counts[rule] = n;
  }
  return {
    body: {
      horses_per_rider: draft.modes.horses_per_rider,
      riders_per_horse: draft.modes.riders_per_horse,
      horses_per_rider_each: draft.each.horses_per_rider,
      horses_per_rider_count: counts.horses_per_rider,
      riders_per_horse_each: draft.each.riders_per_horse,
      riders_per_horse_count: counts.riders_per_horse,
      limits,
      horse_more_than_once: draft.horseAgain,
      horse_more_than_once_classes: draft.againClassIds,
    },
  };
}

/** One of the step's boxes. Its title folds it; folded, it shows one line
 *  saying what it is set to instead of its hint and controls. */
function Card({
  title,
  hint,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** The box's answer in one line, shown while it is folded. */
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border p-4 space-y-3" style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
      <div>
        <h2 className="text-sm font-bold uppercase tracking-wide" style={{ color: COLORS.accent }}>
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="w-full flex items-center justify-between gap-3 text-left font-bold uppercase tracking-wide"
          >
            <span>{title}</span>
            <span aria-hidden="true" className="text-xs font-normal normal-case tracking-normal shrink-0">
              {open ? 'click to collapse' : 'click to expand'}
            </span>
          </button>
        </h2>
        {open
          ? hint && (
              <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
                {hint}
              </p>
            )
          : (
              <p className="text-sm mt-1" style={{ color: COLORS.text }}>
                {summary}
              </p>
            )}
      </div>
      {open && children}
    </section>
  );
}

/** A list a choice opens, folded to a line that says where it stands. */
function Collapsible({
  summary,
  toggle,
  open,
  onToggle,
  children,
}: {
  summary: string;
  /** What the list holds, for the toggle: "divisions", "disciplines"… */
  toggle: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded border" style={{ borderColor: COLORS.border }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-sm"
        style={{ color: COLORS.text }}
      >
        <span>{summary}</span>
        <span className="text-xs shrink-0" style={{ color: COLORS.accent }}>
          {open ? `click to collapse ${toggle}` : `click to expand ${toggle}`}
        </span>
      </button>
      {open && <div className="px-3 pb-3 space-y-1">{children}</div>}
    </div>
  );
}

/** A box for one number, 1-99; blank is no limit. */
function NumberBox({
  id,
  value,
  onChange,
  aria,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  aria: string;
}) {
  const invalid = Number.isNaN(count(value));
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      min={1}
      max={99}
      value={value}
      placeholder="—"
      onChange={(e) => onChange(e.target.value)}
      aria-label={aria}
      aria-invalid={invalid}
      className="w-20 border rounded px-2 py-1 text-sm shrink-0"
      style={{ borderColor: invalid ? 'var(--error)' : COLORS.border }}
    />
  );
}

function NumberRow({
  id,
  label,
  hint,
  value,
  onChange,
  aria,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  aria: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm py-0.5">
      <label htmlFor={id} style={{ color: COLORS.text }}>
        {label}
        {hint && (
          <span className="text-xs ml-2" style={{ color: COLORS.muted }}>
            {hint}
          </span>
        )}
      </label>
      <NumberBox id={id} value={value} onChange={onChange} aria={aria} />
    </div>
  );
}

/** What one number covers, and what a number for each is set on, per choice. */
const PLACES: Record<Exclude<RuleMode, 'none'>, { all: string; each: string }> = {
  division: { all: 'all divisions', each: 'each division' },
  discipline: { all: 'all event types/disciplines', each: 'each event type/discipline' },
  division_discipline: {
    all: 'all divisions and event types/disciplines',
    each: 'each division and event type/discipline',
  },
};

const classes = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;

/** The one horse per class rule, and the classes a show lets a horse into
 *  more than once. */
function OneHorseSection({
  rules,
  draft,
  cardOpen,
  onToggleCard,
  open,
  setOpen,
  setHorseAgain,
  toggleClass,
}: {
  rules: HorseRiderRules;
  draft: Draft;
  cardOpen: boolean;
  onToggleCard: () => void;
  open: boolean;
  setOpen: (value: boolean) => void;
  setHorseAgain: (value: boolean) => void;
  toggleClass: (id: string) => void;
}) {
  const ticked = new Set(draft.againClassIds);
  const tickedHere = rules.classes.filter((c) => ticked.has(c.id)).length;
  return (
    <Card
      title="One Horse per Class Rule"
      hint="The rule of one horse per class is a GaitDesk default. Check the box below to make exceptions."
      summary={
        draft.horseAgain
          ? `A horse may go more than once in ${tickedHere} of ${classes(rules.classes.length)}`
          : 'One horse per class in every class'
      }
      open={cardOpen}
      onToggle={onToggleCard}
    >
      <label className="flex items-start gap-2 text-sm" style={{ color: COLORS.text }}>
        <input
          type="checkbox"
          className="mt-1"
          checked={draft.horseAgain}
          onChange={(e) => setHorseAgain(e.target.checked)}
        />
        <span>
          Allow a horse more than once in some classes
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            After checking the box, select the classes you want to waive this rule for.
          </span>
        </span>
      </label>
      {draft.horseAgain && (
        <div className="ml-6">
          {rules.classes.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              This show has no classes yet. Add them in the Class Builder, then tick them here.
            </p>
          ) : (
            <Collapsible
              summary={`Allowed in ${tickedHere} of ${classes(rules.classes.length)}`}
              toggle="classes"
              open={open}
              onToggle={() => setOpen(!open)}
            >
              {rules.classes.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm py-0.5" style={{ color: COLORS.text }}>
                  <input
                    type="checkbox"
                    checked={ticked.has(c.id)}
                    onChange={() => toggleClass(c.id)}
                    aria-label={`A horse more than once in ${c.label}`}
                  />
                  <span>
                    {c.label}
                    {!c.high_point_eligible && (
                      <span className="text-xs ml-2" style={{ color: COLORS.muted }}>
                        not in high point
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </Collapsible>
          )}
        </div>
      )}
    </Card>
  );
}

/** One of the two rules: its four choices, and the numbers the choice opens. */
function RuleSection({
  rule,
  rules,
  draft,
  cardOpen,
  onToggleCard,
  open,
  setOpen,
  setNumber,
  setMode,
  setEach,
  setCount,
}: {
  rule: RuleName;
  rules: HorseRiderRules;
  draft: Draft;
  cardOpen: boolean;
  onToggleCard: () => void;
  open: Record<string, boolean>;
  setOpen: (key: string, value: boolean) => void;
  setNumber: (key: string, value: string) => void;
  setMode: (mode: RuleMode) => void;
  setEach: (each: boolean) => void;
  setCount: (value: string) => void;
}) {
  const horses = rule === 'horses_per_rider';
  const noun = horses ? 'Horses per Rider' : 'Riders per Horse';
  const aria = horses ? 'Horses per rider' : 'Riders per horse';
  const mode = draft.modes[rule];
  const disciplineName = new Map(rules.disciplines.map((d) => [d.id, d.name]));
  const divisionById = new Map(rules.divisions.map((d) => [d.id, d]));
  const setInList = (keys: string[]) => keys.filter((k) => count(draft.numbers[k]) != null).length;
  /** The boxes each choice's list for a number each holds. */
  const listKeys: Record<Exclude<RuleMode, 'none'>, string[]> = {
    division: rules.divisions.map((d) => keyOf(rule, d.id, null)),
    discipline: rules.disciplines.map((d) => keyOf(rule, null, d.id)),
    division_discipline: rules.pairs.map((p) => keyOf(rule, p.division_id, p.discipline_id)),
  };
  const listKey = (m: RuleMode) => `${rule}:${m}`;

  const divisionList = (
    <Collapsible
      summary={`Numbers for ${rules.divisions.length} division${rules.divisions.length === 1 ? '' : 's'} — ${setInList(listKeys.division)} set`}
      toggle="divisions"
      open={Boolean(open[listKey('division')])}
      onToggle={() => setOpen(listKey('division'), !open[listKey('division')])}
    >
      {rules.divisions.map((d) => (
        <NumberRow
          key={d.id}
          id={`${rule}-div-${d.id}`}
          label={labelOf(d)}
          hint={classes(d.class_count)}
          value={draft.numbers[keyOf(rule, d.id, null)] ?? ''}
          onChange={(v) => setNumber(keyOf(rule, d.id, null), v)}
          aria={`${aria} in ${labelOf(d)}`}
        />
      ))}
    </Collapsible>
  );

  const disciplineList = (
    <Collapsible
      summary={`Numbers for ${rules.disciplines.length} discipline${rules.disciplines.length === 1 ? '' : 's'} — ${setInList(listKeys.discipline)} set`}
      toggle="disciplines"
      open={Boolean(open[listKey('discipline')])}
      onToggle={() => setOpen(listKey('discipline'), !open[listKey('discipline')])}
    >
      {rules.disciplines.map((d) => (
        <NumberRow
          key={d.id}
          id={`${rule}-dis-${d.id}`}
          label={d.name}
          hint={classes(d.class_count)}
          value={draft.numbers[keyOf(rule, null, d.id)] ?? ''}
          onChange={(v) => setNumber(keyOf(rule, null, d.id), v)}
          aria={`${aria} in ${d.name}`}
        />
      ))}
    </Collapsible>
  );

  // Grouped by discipline, its divisions under it, as the pairs arrive.
  const groups: { disciplineId: string; pairs: Pair[] }[] = [];
  for (const pair of rules.pairs) {
    const last = groups[groups.length - 1];
    if (last && last.disciplineId === pair.discipline_id) last.pairs.push(pair);
    else groups.push({ disciplineId: pair.discipline_id, pairs: [pair] });
  }
  const pairList = (
    <Collapsible
      summary={`Numbers for ${rules.pairs.length} division and discipline pair${rules.pairs.length === 1 ? '' : 's'} — ${setInList(listKeys.division_discipline)} set`}
      toggle="divisions and disciplines"
      open={Boolean(open[listKey('division_discipline')])}
      onToggle={() => setOpen(listKey('division_discipline'), !open[listKey('division_discipline')])}
    >
      {groups.map((group) => (
        <div key={group.disciplineId} className="pt-1">
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
            {disciplineName.get(group.disciplineId)}
          </p>
          {group.pairs.map((p) => {
            const division = divisionById.get(p.division_id);
            const name = division ? labelOf(division) : '';
            return (
              <NumberRow
                key={`${p.discipline_id}-${p.division_id}`}
                id={`${rule}-pair-${p.discipline_id}-${p.division_id}`}
                label={name}
                hint={classes(p.class_count)}
                value={draft.numbers[keyOf(rule, p.division_id, p.discipline_id)] ?? ''}
                onChange={(v) => setNumber(keyOf(rule, p.division_id, p.discipline_id), v)}
                aria={`${aria} in ${disciplineName.get(group.disciplineId)}, ${name}`}
              />
            );
          })}
        </div>
      ))}
    </Collapsible>
  );

  // Under a choice: one number for all of it, or the list for a number each.
  const numbers = (m: Exclude<RuleMode, 'none'>, list: ReactNode) => {
    const places = PLACES[m];
    const each = draft.each[rule];
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-2" style={{ color: COLORS.text }}>
            <input type="radio" name={`${rule}-numbers`} checked={!each} onChange={() => setEach(false)} />
            One number for {places.all}
          </label>
          {!each && (
            <NumberBox
              id={`${rule}-count`}
              value={draft.counts[rule]}
              onChange={setCount}
              aria={`${aria} in ${places.all}`}
            />
          )}
        </div>
        <label className="flex items-center gap-2 text-sm" style={{ color: COLORS.text }}>
          <input type="radio" name={`${rule}-numbers`} checked={each} onChange={() => setEach(true)} />
          A different number for {places.each}
        </label>
        {each && <div className="ml-6">{list}</div>}
      </div>
    );
  };

  const options: { value: RuleMode; label: string; detail?: string; more?: ReactNode }[] = [
    { value: 'none', label: 'No Rules (default) - Nothing will be enforced by GaitDesk' },
    {
      value: 'division',
      label: `Number of ${noun} per Division`,
      detail: "Counted across all of a division's classes.",
      more: numbers('division', divisionList),
    },
    {
      value: 'discipline',
      label: `Number of ${noun} per Event Type/Discipline`,
      detail: "Counted across all of an event's classes, whatever the division.",
      more: numbers('discipline', disciplineList),
    },
    {
      value: 'division_discipline',
      label: `Number of ${noun} per Division and Event Type/Discipline`,
      detail: "Counted across an event's classes within one division.",
      more: numbers('division_discipline', pairList),
    },
  ];

  // Folded, the choice and its number: "… per Division — 3 for all divisions".
  const chosen = options.find((o) => o.value === mode) ?? options[0];
  let summary = chosen.label;
  if (mode !== 'none') {
    if (draft.each[rule]) {
      summary += ` — a different number for ${PLACES[mode].each}, ${setInList(listKeys[mode])} set`;
    } else {
      const n = count(draft.counts[rule]);
      summary += ` — ${n == null ? 'no limit' : Number.isNaN(n) ? 'not a number' : n} for ${PLACES[mode].all}`;
    }
  }

  return (
    <Card
      title={`${noun} Rules`}
      summary={summary}
      open={cardOpen}
      onToggle={onToggleCard}
      hint={
        horses
          ? 'Choose the rule that governs how many different horses one rider may show. Leave a box blank for no limit.'
          : 'Choose the rule that governs how many different riders may show one horse. Leave a box blank for no limit.'
      }
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">{`${noun} Rules`}</legend>
        {options.map((o) => (
          <div key={o.value}>
            <label className="flex items-start gap-2 text-sm" style={{ color: COLORS.text }}>
              <input
                type="radio"
                name={`${rule}-mode`}
                className="mt-1"
                checked={mode === o.value}
                onChange={() => setMode(o.value)}
              />
              <span>
                {o.label}
                {o.detail && (
                  <span className="block text-xs" style={{ color: COLORS.muted }}>
                    {o.detail}
                  </span>
                )}
              </span>
            </label>
            {mode === o.value && o.more && <div className="ml-6 mt-2">{o.more}</div>}
          </div>
        ))}
      </fieldset>
    </Card>
  );
}

export default function HorseRiderRulesClient({
  showId,
  initial,
  backNumberPer,
  showStatus,
}: {
  showId: string;
  initial: HorseRiderRules;
  /** What the show has saved for who a back number belongs to. */
  backNumberPer: BackNumberPer;
  /** For the question's warning about switching once the show is running. */
  showStatus?: string;
}) {
  const router = useRouter();
  const [rules, setRules] = useState(initial);
  const [backNumber, setBackNumber] = useState(backNumberPer);
  const [savedBackNumber, setSavedBackNumber] = useState(backNumberPer);
  const backChanged = backNumber !== savedBackNumber;
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [open, setOpenState] = useState<Record<string, boolean>>({});
  // The boxes start open; a box is in here once its title folds it.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const toggleCard = (key: string) => () => setFolded((prev) => ({ ...prev, [key]: !prev[key] }));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const savedDraft = useRef(draftOf(initial));
  const request = requestOf(draft);
  const canSave = 'body' in request;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(savedDraft.current);

  const setOpen = (key: string, value: boolean) => setOpenState((prev) => ({ ...prev, [key]: value }));

  /** Saves what changed: the back numbers when they did, and the rules when
   *  `saveRules` — the button always saves an unanswered show's rules, leaving
   *  saves them only when they changed. */
  const save = async (saveRules: boolean): Promise<boolean> => {
    const req = requestOf(draft);
    if (saveRules && !('body' in req)) {
      setError(req.problem);
      // Open the list the bad box is in, wherever it was folded. The one
      // number for all is never folded.
      const [rule, divisionId, disciplineId] = req.key.split('|');
      setFolded((prev) => ({ ...prev, [rule]: false }));
      if (disciplineId !== undefined) setOpen(`${rule}:${shapeOf(divisionId, disciplineId)}`, true);
      return false;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      if (backChanged) {
        const res = await fetch(`/api/shows/${showId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ back_number_per: backNumber }),
        });
        if (!res.ok) {
          setError(errorMessage(await res.json().catch(() => null), 'Could not save the back numbers.'));
          return false;
        }
        setSavedBackNumber(backNumber);
      }
      if (saveRules && 'body' in req) {
        const res = await fetch(`/api/shows/${showId}/horse-rider-rules`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req.body),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const detail = body?.detail ?? body?.error;
          setError(
            typeof detail === 'string' ? detail : (detail?.message as string | undefined) ?? 'Could not save these rules.',
          );
          return false;
        }
        const next = body as HorseRiderRules;
        setRules(next);
        const nextDraft = draftOf(next);
        savedDraft.current = nextDraft;
        setDraft(nextDraft);
      }
      setSaved(true);
      router.refresh();
      return true;
    } catch {
      setError('Network error — please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Leaving the step saves a changed answer that is finished; one with a box
  // that is not a number cannot be saved, so leaving asks. Untouched defaults
  // are not saved for the office: the banner says so. A changed back number
  // is saved either way.
  useRegisterStepAutosave(
    async () => {
      const rulesDue = changed() && canSave;
      if ((backChanged || rulesDue) && !(await save(rulesDue))) throw new Error('This step could not be saved.');
    },
    () => backChanged || (changed() && canSave),
  );
  useRegisterUnsavedChanges(() => changed() && !canSave);

  const setEach = (rule: RuleName) => (each: boolean) => {
    setDraft((prev) => ({ ...prev, each: { ...prev.each, [rule]: each } }));
    setSaved(false);
    setError(null);
  };
  const setCount = (rule: RuleName) => (value: string) => {
    setDraft((prev) => ({ ...prev, counts: { ...prev.counts, [rule]: value } }));
    setSaved(false);
    setError(null);
  };
  const setMode = (rule: RuleName) => (mode: RuleMode) => {
    setDraft((prev) => ({ ...prev, modes: { ...prev.modes, [rule]: mode } }));
    setSaved(false);
    setError(null);
  };
  const setNumber = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, numbers: { ...prev.numbers, [key]: value } }));
    setSaved(false);
    setError(null);
  };
  const setHorseAgain = (value: boolean) => {
    setDraft((prev) => ({ ...prev, horseAgain: value }));
    // Ticking the box with no classes ticked yet opens the list to tick them in.
    if (value && draft.againClassIds.length === 0) setOpen(AGAIN_LIST, true);
    setSaved(false);
    setError(null);
  };
  const toggleClass = (id: string) => {
    setDraft((prev) => {
      const ids = new Set(prev.againClassIds);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      return { ...prev, againClassIds: [...ids].sort() };
    });
    setSaved(false);
    setError(null);
  };

  return (
    <div className="space-y-4">
      <Card
        title="Back Numbers"
        hint="Who a back number belongs to at this show: the exhibitor, the horse, or each exhibitor on each horse."
        summary={`${backNumberLabel(backNumber)}${backChanged ? ' (not saved yet)' : ''}`}
        open={!folded[BACK_CARD]}
        onToggle={toggleCard(BACK_CARD)}
      >
        <BackNumberQuestion
          value={backNumber}
          onChange={(value) => {
            setBackNumber(value);
            setSaved(false);
            setError(null);
          }}
          showStatus={showStatus}
          savedValue={savedBackNumber}
        />
      </Card>

      {!rules.answered && (
        <div
          className="rounded border p-3 text-sm"
          role="status"
          style={{ borderColor: 'var(--warning)', backgroundColor: COLORS.subtle, color: COLORS.text }}
        >
          <span className="font-medium">Not saved yet.</span> Until you save, this show has no horse or rider rules.
        </div>
      )}

      <OneHorseSection
        rules={rules}
        draft={draft}
        cardOpen={!folded[AGAIN_LIST]}
        onToggleCard={toggleCard(AGAIN_LIST)}
        open={Boolean(open[AGAIN_LIST])}
        setOpen={(value) => setOpen(AGAIN_LIST, value)}
        setHorseAgain={setHorseAgain}
        toggleClass={toggleClass}
      />

      {RULES.map((rule) => (
        <RuleSection
          key={rule}
          rule={rule}
          rules={rules}
          draft={draft}
          cardOpen={!folded[rule]}
          onToggleCard={toggleCard(rule)}
          open={open}
          setOpen={setOpen}
          setNumber={setNumber}
          setMode={setMode(rule)}
          setEach={setEach(rule)}
          setCount={setCount(rule)}
        />
      ))}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save(!rules.answered || changed())}
          disabled={busy || (rules.answered && !changed() && !backChanged)}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: COLORS.text, color: COLORS.subtle }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {saved && !changed() && !backChanged && (
          <span className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
            Saved.
          </span>
        )}
      </div>
      {error && (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
      <p className="text-xs" style={{ color: COLORS.muted }}>
        Exhibitors entering online are held to these rules. At the registration desk the office is told and can enter
        anyway. Entries already made stay as they are.
      </p>
    </div>
  );
}

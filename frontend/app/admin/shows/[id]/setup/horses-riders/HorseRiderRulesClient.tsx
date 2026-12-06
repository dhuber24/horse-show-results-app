'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRegisterStepAutosave, useRegisterUnsavedChanges } from '../_lib/StepAutosave';
import BackNumberQuestion, { backNumberLabel, type BackNumberPer } from '@/components/BackNumberQuestion';
import FoldingSection from '@/components/FoldingSection';
import { errorMessage } from '@/lib/api-error';
import type { RuleMode, RuleName } from '@/lib/horse-rider-rules';
import { useTapOrClick } from '@/components/LayoutMode';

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
 * saying how many are set. Every box a rule shows needs a number: a show that
 * wants no limit chooses No Rules (2026-12-06). Until the office saves, the
 * show has no rules, and the banner says so.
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
type Limit = {
  rule: RuleName;
  division_id: string | null;
  discipline_id: string | null;
  max_count: number;
};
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
    modes: {
      horses_per_rider: rules.horses_per_rider,
      riders_per_horse: rules.riders_per_horse,
    },
    numbers: Object.fromEntries(
      rules.limits.map((l) => [keyOf(l.rule, l.division_id, l.discipline_id), String(l.max_count)]),
    ),
    each: {
      horses_per_rider: rules.horses_per_rider_each,
      riders_per_horse: rules.riders_per_horse_each,
    },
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

const NOT_A_NUMBER = 'Enter a whole number from 1 to 99.';
/** A box left blank under a rule: no limit is No Rules, not a blank. */
const NO_NUMBER = (rule: RuleName, where: string) =>
  `${rule === 'horses_per_rider' ? 'Horses per rider' : 'Riders per horse'}: enter a number for ${where}, or choose No Rules.`;

/** Which choice a number for one division, event or pair belongs to. */
const shapeOf = (divisionId: string, disciplineId: string): RuleMode =>
  divisionId && disciplineId ? 'division_discipline' : divisionId ? 'division' : 'discipline';

/** The `requestOf` key of a rule's one number for all. */
const COUNT_KEY = (rule: RuleName) => `${rule}|count`;

/** The boxes a choice's list for a number each holds. */
function listKeysOf(rule: RuleName, mode: Exclude<RuleMode, 'none'>, rules: HorseRiderRules): string[] {
  if (mode === 'division') return rules.divisions.map((d) => keyOf(rule, d.id, null));
  if (mode === 'discipline') return rules.disciplines.map((d) => keyOf(rule, null, d.id));
  return rules.pairs.map((p) => keyOf(rule, p.division_id, p.discipline_id));
}

/** What a save sends — every number typed, whichever choice it was typed
 *  under — or why it cannot be sent yet. A box the office can see that is
 *  blank or not a number stops the save; one under a choice it has left is
 *  dropped. */
function requestOf(
  draft: Draft,
  rules: HorseRiderRules,
): { body: Record<string, unknown> } | { problem: string; key: string } {
  for (const rule of RULES) {
    const mode = draft.modes[rule];
    if (mode === 'none') continue;
    if (!draft.each[rule]) {
      if (count(draft.counts[rule]) == null)
        return {
          problem: NO_NUMBER(rule, PLACES[mode].all),
          key: COUNT_KEY(rule),
        };
      continue;
    }
    const blank = listKeysOf(rule, mode, rules).find((k) => count(draft.numbers[k]) == null);
    if (blank) return { problem: NO_NUMBER(rule, PLACES[mode].each), key: blank };
  }
  const limits: Limit[] = [];
  for (const [key, value] of Object.entries(draft.numbers)) {
    const n = count(value);
    if (n == null) continue;
    const [rule, divisionId, disciplineId] = key.split('|') as [RuleName, string, string];
    if (Number.isNaN(n)) {
      if (draft.each[rule] && draft.modes[rule] === shapeOf(divisionId, disciplineId))
        return { problem: NOT_A_NUMBER, key };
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

/** A list a choice opens, folded to a line that says where it stands. */
function Collapsible({
  summary,
  toggle,
  open,
  onToggle,
  children,
  rows = true,
  column,
}: {
  summary: string;
  /** What the list holds, for the toggle: "divisions", "disciplines"… */
  toggle: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Its children are the rows, shaded under the pointer (`data-rows`,
   *  globals.css). False where they are groups that mark their own. */
  rows?: boolean;
  /** A title over the column of number boxes: "Max #". */
  column?: string;
}) {
  const tapOrClick = useTapOrClick();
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
          {`${tapOrClick('tap')} to ${open ? 'hide' : 'show'} ${toggle}`}
        </span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          {column && (
            // Over the boxes, which are `NumberBox`'s width at the row's right.
            <div className="flex justify-end pb-1 text-xs font-semibold" style={{ color: COLORS.muted }}>
              <span className="w-20 text-center">{column}</span>
            </div>
          )}
          <div className="space-y-1" data-rows={rows ? '' : undefined}>
            {children}
          </div>
        </div>
      )}
    </div>
  );
}

/** A box for one number, 1-99. Blank is marked once a save asked for it. */
function NumberBox({
  id,
  value,
  onChange,
  aria,
  flagBlank,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  aria: string;
  flagBlank: boolean;
}) {
  const n = count(value);
  const invalid = Number.isNaN(n) || (flagBlank && n == null);
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      min={1}
      max={99}
      required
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
  flagBlank,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  aria: string;
  flagBlank: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm py-0.5 -mx-2 px-2 rounded">
      <label htmlFor={id} style={{ color: COLORS.text }}>
        {label}
        {hint && (
          <span className="text-xs ml-2" style={{ color: COLORS.muted }}>
            {hint}
          </span>
        )}
      </label>
      <NumberBox id={id} value={value} onChange={onChange} aria={aria} flagBlank={flagBlank} />
    </div>
  );
}

/** What one number covers, and what a number for each is set on, per choice. */
const PLACES: Record<Exclude<RuleMode, 'none'>, { all: string; each: string }> = {
  division: { all: 'all divisions', each: 'each division' },
  discipline: {
    all: 'all event types/disciplines',
    each: 'each event type/discipline',
  },
  division_discipline: {
    all: 'all divisions and event types/disciplines',
    each: 'each division and event type/discipline',
  },
};

const classes = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;

/** Horses per Rider's own words for the two numbers options, where the office
 *  has set them: the option, and the prompt it adds once chosen. The rest say
 *  "One number for …" and "A different number for …". */
const HORSE_WORDS: Partial<Record<Exclude<RuleMode, 'none'>, { all: [string, string]; each?: [string, string] }>> = {
  division: {
    all: ['Max number of horses allowed for one rider is the same for all divisions.', ' Enter the Max number here:'],
    each: [
      "Max number of horses per rider depends on the rider's division",
      ', Enter the max number for each division below:',
    ],
  },
  discipline: {
    all: ['Each event has a max number of horses per rider.', ' Enter the max number of horses here:'],
    each: ['Max number of horses per rider depends on the event', ', Enter the max number for each event below'],
  },
  division_discipline: {
    all: ['Max number of horses for one division per event:', ''],
    each: [
      'Max number of horses is different for each division and event.',
      ' Enter the max number of horses allowed per division/event below:',
    ],
  },
};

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
    <FoldingSection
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
                <label
                  key={c.id}
                  className="flex items-center gap-2 text-sm py-0.5 -mx-2 px-2 rounded"
                  style={{ color: COLORS.text }}
                >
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
    </FoldingSection>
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
  flagBlank,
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
  /** A save was stopped for a blank box: mark the blank ones. */
  flagBlank: boolean;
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
    division: listKeysOf(rule, 'division', rules),
    discipline: listKeysOf(rule, 'discipline', rules),
    division_discipline: listKeysOf(rule, 'division_discipline', rules),
  };
  const listKey = (m: RuleMode) => `${rule}:${m}`;

  const divisionList = (
    <Collapsible
      summary={`Numbers for ${rules.divisions.length} division${rules.divisions.length === 1 ? '' : 's'} — ${setInList(listKeys.division)} set`}
      toggle="divisions"
      column="Max #"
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
          flagBlank={flagBlank}
        />
      ))}
    </Collapsible>
  );

  const disciplineList = (
    <Collapsible
      summary={`Numbers for ${rules.disciplines.length} discipline${rules.disciplines.length === 1 ? '' : 's'} — ${setInList(listKeys.discipline)} set`}
      toggle={horses ? 'events' : 'disciplines'}
      column="Max #"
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
          flagBlank={flagBlank}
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
      column="Max #"
      rows={false}
      open={Boolean(open[listKey('division_discipline')])}
      onToggle={() => setOpen(listKey('division_discipline'), !open[listKey('division_discipline')])}
    >
      {groups.map((group) => (
        <div key={group.disciplineId} className="pt-1">
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
            {disciplineName.get(group.disciplineId)}
          </p>
          <div data-rows="">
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
                  flagBlank={flagBlank}
                />
              );
            })}
          </div>
        </div>
      ))}
    </Collapsible>
  );

  // Under a choice: one number for all of it, or the list for a number each.
  const numbers = (m: Exclude<RuleMode, 'none'>, list: ReactNode) => {
    const places = PLACES[m];
    const each = draft.each[rule];
    const words = horses ? HORSE_WORDS[m] : undefined;
    // The prompt to enter a number shows once its option is chosen.
    const allLabel = words ? `${words.all[0]}${each ? '' : words.all[1]}` : `One number for ${places.all}`;
    const eachLabel = words?.each
      ? `${words.each[0]}${each ? words.each[1] : ''}`
      : `A different number for ${places.each}`;
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-2" style={{ color: COLORS.text }}>
            <input type="radio" name={`${rule}-numbers`} checked={!each} onChange={() => setEach(false)} />
            {allLabel}
          </label>
          {!each && (
            <NumberBox
              id={`${rule}-count`}
              value={draft.counts[rule]}
              onChange={setCount}
              aria={`${aria} in ${places.all}`}
              flagBlank={flagBlank}
            />
          )}
        </div>
        <label className="flex items-center gap-2 text-sm" style={{ color: COLORS.text }}>
          <input type="radio" name={`${rule}-numbers`} checked={each} onChange={() => setEach(true)} />
          {eachLabel}
        </label>
        {each && <div className="ml-6">{list}</div>}
      </div>
    );
  };

  const options: {
    value: RuleMode;
    label: string;
    detail?: string;
    more?: ReactNode;
  }[] = [
    {
      value: 'none',
      label: 'No Rules (default) - Nothing will be enforced by GaitDesk',
    },
    {
      value: 'division',
      label: `Number of ${noun} per Division`,
      more: numbers('division', divisionList),
    },
    {
      value: 'discipline',
      label: horses ? `Number of ${noun} per Event` : `Number of ${noun} per Event Type/Discipline`,
      detail: "Counted across all of an event's classes.",
      more: numbers('discipline', disciplineList),
    },
    {
      value: 'division_discipline',
      label: horses
        ? `Number of ${noun} per Division per Event`
        : `Number of ${noun} per Division and Event Type/Discipline`,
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
      summary += ` — ${n == null ? 'no number yet' : Number.isNaN(n) ? 'not a number' : n} for ${PLACES[mode].all}`;
    }
  }

  return (
    <FoldingSection
      title={`${noun} Rules`}
      summary={summary}
      open={cardOpen}
      onToggle={onToggleCard}
      hint={
        horses
          ? 'Choose the rule that governs how many different horses one rider may show.'
          : 'Choose the rule that governs how many different riders may show one horse.'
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
    </FoldingSection>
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
  // A save was stopped for a blank box: the blank boxes are marked from then on.
  const [flagBlank, setFlagBlank] = useState(false);

  const savedDraft = useRef(draftOf(initial));
  const request = requestOf(draft, rules);
  const canSave = 'body' in request;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(savedDraft.current);

  const setOpen = (key: string, value: boolean) => setOpenState((prev) => ({ ...prev, [key]: value }));

  /** Saves what changed: the back numbers when they did, and the rules when
   *  `saveRules` — the button always saves an unanswered show's rules, leaving
   *  saves them only when they changed. */
  const save = async (saveRules: boolean): Promise<boolean> => {
    const req = requestOf(draft, rules);
    if (saveRules && !('body' in req)) {
      setError(req.problem);
      setFlagBlank(true);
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
            typeof detail === 'string'
              ? detail
              : ((detail?.message as string | undefined) ?? 'Could not save these rules.'),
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
      // Saved, every box folds to its one line (`FoldingSection`).
      setFolded(Object.fromEntries([BACK_CARD, AGAIN_LIST, ...RULES].map((key) => [key, true])));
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
    setDraft((prev) => ({
      ...prev,
      counts: { ...prev.counts, [rule]: value },
    }));
    setSaved(false);
    setError(null);
  };
  const setMode = (rule: RuleName) => (mode: RuleMode) => {
    setDraft((prev) => ({ ...prev, modes: { ...prev.modes, [rule]: mode } }));
    setSaved(false);
    setError(null);
  };
  const setNumber = (key: string, value: string) => {
    setDraft((prev) => ({
      ...prev,
      numbers: { ...prev.numbers, [key]: value },
    }));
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
      <FoldingSection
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
      </FoldingSection>

      {!rules.answered && (
        <div
          className="rounded border p-3 text-sm"
          role="status"
          style={{
            borderColor: 'var(--warning)',
            backgroundColor: COLORS.subtle,
            color: COLORS.text,
          }}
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
          flagBlank={flagBlank}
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

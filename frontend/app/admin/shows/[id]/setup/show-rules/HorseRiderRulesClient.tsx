'use client';

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRegisterStepAutosave, useRegisterUnsavedChanges } from '../_lib/StepAutosave';
import BackNumberQuestion, { backNumberLabel, type BackNumberPer } from '@/components/BackNumberQuestion';
import FoldingSection from '@/components/FoldingSection';
import OrganizationSetting, { OrganizationNote } from '@/components/OrganizationSetting';
import type { RulesOwner } from '@/components/show-rules/parts';
import { errorMessage } from '@/lib/api-error';
import type { ClassConflict, RuleMode, RuleName } from '@/lib/horse-rider-rules';
import {
  countDifferences,
  horsesDifferences,
  limitKey,
  type Difference,
  type Differences,
  type HorsesField,
  type LimitKey,
  type OrganizationSettings,
} from '@/lib/organization-settings';
import {
  ConflictsSection,
  WorkloadSection,
  conflictBody,
  conflictLine,
  conflictsProblem,
  workloadRequest,
  type Workload,
} from '@/components/show-rules/HorseLimitsSections';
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
 *
 * **The same editor sets an organization's defaults** (`HorseRiderRulesEditor`,
 * Show Rules in My Organizations, migration 225), with its numbers keyed to the
 * organization's own division and event lists. There it has no classes: the
 * box for a horse more than once is only the box, each show ticking its own
 * classes, and a number per division per event may be left blank — the
 * organization's lists do not say which events run in which divisions, so a
 * blank pair has no limit. Its back number rides with the rules in one save.
 *
 * **Three more rules came with migration 228**: a fifth answer to each rule,
 * a number for the whole show; Classes per Horse, the most classes one horse
 * goes in a day and for the show; and Classes That Conflict, "not both group A
 * and group B" for a rider, a horse or a pair (`HorseLimitsSections.tsx`).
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
  /** A show's: how many of its classes run in it. An organization's lists have none. */
  class_count?: number;
};
type Discipline = { id: string; name: string; class_count?: number };
type Pair = { division_id: string; discipline_id: string; class_count?: number };
export type Limit = {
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
  /** The most classes one horse goes in (migration 228); null, no limit. */
  classes_per_horse_day?: number | null;
  classes_per_horse_show?: number | null;
  /** Classes that conflict (migration 228). */
  conflicts?: ClassConflict[];
  /** Every division and event a conflict may name, classes or not — a show's.
   *  An organization's are its `divisions` and `disciplines`. */
  all_divisions?: Division[];
  all_disciplines?: Discipline[];
  limits: Limit[];
  divisions: Division[];
  disciplines: Discipline[];
  pairs: Pair[];
  /** Every class, in the schedule's order. */
  classes: StepClass[];
};

type Draft = {
  modes: Record<RuleName, RuleMode>;
  /** Every number typed, for every choice, keyed by `limitKey`. */
  numbers: Record<string, string>;
  /** A different number for each division or event, rather than one for all. */
  each: Record<RuleName, boolean>;
  /** The one number for all, as typed. */
  counts: Record<RuleName, string>;
  /** The one horse per class box. */
  horseAgain: boolean;
  /** The classes ticked under it, sorted — kept while the box is off. */
  againClassIds: string[];
  /** The most classes one horse goes in, as typed: blank is no limit. */
  workload: Workload;
  conflicts: ClassConflict[];
};

const RULES: RuleName[] = ['horses_per_rider', 'riders_per_horse'];

/** The `open` key of the one horse per class list, and the `folded` key of
 *  its box. The rules' boxes are keyed by their `RuleName`. */
const AGAIN_LIST = 'horse_more_than_once';
/** The `folded` key of the back numbers box. */
const BACK_CARD = 'back_numbers';
/** The `folded` keys of the Classes per Horse and Classes That Conflict boxes:
 *  the first part of their problems' keys. */
const WORKLOAD_CARD = 'workload';
const CONFLICTS_CARD = 'conflicts';

const labelOf = (d: Division) => d.label ?? d.name;

function draftOf(rules: HorseRiderRules): Draft {
  return {
    modes: {
      horses_per_rider: rules.horses_per_rider,
      riders_per_horse: rules.riders_per_horse,
    },
    numbers: Object.fromEntries(
      rules.limits.map((l) => [limitKey(l.rule, l.division_id, l.discipline_id), String(l.max_count)]),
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
    workload: {
      day: rules.classes_per_horse_day == null ? '' : String(rules.classes_per_horse_day),
      show: rules.classes_per_horse_show == null ? '' : String(rules.classes_per_horse_show),
    },
    conflicts: rules.conflicts ?? [],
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
/** An organization's numbers per division per event, every one left blank. */
const NO_PAIR_NUMBER = (rule: RuleName) =>
  `${rule === 'horses_per_rider' ? 'Horses per rider' : 'Riders per horse'}: enter a number for at least one division and event, or choose No Rules.`;

/** Which choice a number for one division, event or pair belongs to. */
const shapeOf = (divisionId: string, disciplineId: string): RuleMode =>
  divisionId && disciplineId ? 'division_discipline' : divisionId ? 'division' : 'discipline';

/** The `requestOf` key of a rule's one number for all. */
const COUNT_KEY = (rule: RuleName) => `${rule}|count`;

/** The boxes a choice's list for a number each holds. */
function listKeysOf(rule: RuleName, mode: Exclude<RuleMode, 'none'>, rules: HorseRiderRules): LimitKey[] {
  if (mode === 'show') return [];
  if (mode === 'division') return rules.divisions.map((d) => limitKey(rule, d.id, null));
  if (mode === 'discipline') return rules.disciplines.map((d) => limitKey(rule, null, d.id));
  return rules.pairs.map((p) => limitKey(rule, p.division_id, p.discipline_id));
}

/** What a save sends — every number typed, whichever choice it was typed
 *  under — or why it cannot be sent yet. A box the office can see that is
 *  blank or not a number stops the save; one under a choice it has left is
 *  dropped. `blankPairs`: a number per division per event may be left blank
 *  (an organization's), so long as one is set. */
function requestOf(
  draft: Draft,
  rules: HorseRiderRules,
  blankPairs = false,
): { body: Record<string, unknown> } | { problem: string; key: string } {
  for (const rule of RULES) {
    const mode = draft.modes[rule];
    if (mode === 'none') continue;
    // The whole show has one number, whatever "a number for each" says.
    if (!draft.each[rule] || mode === 'show') {
      if (count(draft.counts[rule]) == null)
        return {
          problem: NO_NUMBER(rule, PLACES[mode].all),
          key: COUNT_KEY(rule),
        };
      continue;
    }
    const keys = listKeysOf(rule, mode, rules);
    if (blankPairs && mode === 'division_discipline') {
      if (keys.length > 0 && !keys.some((k) => count(draft.numbers[k]) != null))
        return { problem: NO_PAIR_NUMBER(rule), key: keys[0] };
      continue;
    }
    const blank = keys.find((k) => count(draft.numbers[k]) == null);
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
      if (draft.modes[rule] !== 'none' && (!draft.each[rule] || draft.modes[rule] === 'show'))
        return { problem: NOT_A_NUMBER, key: COUNT_KEY(rule) };
      counts[rule] = null;
    } else counts[rule] = n;
  }
  const workload = workloadRequest(draft.workload);
  if ('problem' in workload) return workload;
  const conflictProblem = conflictsProblem(draft.conflicts);
  if (conflictProblem) return conflictProblem;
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
      classes_per_horse_day: workload.day,
      classes_per_horse_show: workload.show,
      conflicts: draft.conflicts.map(conflictBody),
    },
  };
}

/** What a show's answers have different from its organization's, by field: as they are
 *  typed, or as they are saved where no `draft` is given. */
export function horseRiderDifferences(
  organization: OrganizationSettings | null | undefined,
  rules: HorseRiderRules,
  backNumber: BackNumberPer,
  draft: Draft = draftOf(rules),
): Differences<HorsesField> {
  if (!organization) return {};
  const now = {
    back_number_per: backNumber,
    horses_per_rider: draft.modes.horses_per_rider,
    riders_per_horse: draft.modes.riders_per_horse,
    horses_per_rider_each: draft.each.horses_per_rider,
    horses_per_rider_count: count(draft.counts.horses_per_rider),
    riders_per_horse_each: draft.each.riders_per_horse,
    riders_per_horse_count: count(draft.counts.riders_per_horse),
    horse_more_than_once: draft.horseAgain,
    classes_per_horse_day: count(draft.workload.day),
    classes_per_horse_show: count(draft.workload.show),
    conflicts: draft.conflicts.map(conflictBody),
    limits: Object.entries(draft.numbers).flatMap(([key, value]) => {
      const n = count(value);
      const [rule, division, discipline] = key.split('|') as [RuleName, string, string];
      return n == null
        ? []
        : [{ rule, division_id: division || null, discipline_id: discipline || null, max_count: n }];
    }),
  };
  const divisions = rules.all_divisions ?? rules.divisions;
  const disciplines = rules.all_disciplines ?? rules.disciplines;
  return horsesDifferences(
    organization,
    now,
    (conflict) => conflictLine(conflict, divisions, disciplines),
    (rule, mode) => listKeysOf(rule, mode, rules),
  );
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
  empty,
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
  /** Said in place of the rows when there are none. */
  empty?: string;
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
      {open && empty && (
        <p className="px-3 pb-3 text-sm" style={{ color: COLORS.muted }}>
          {empty}
        </p>
      )}
      {open && !empty && (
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
  difference,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  aria: string;
  flagBlank: boolean;
  /** The organization has another number for it. */
  difference?: Difference;
}) {
  return (
    <OrganizationSetting difference={difference}>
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
    </OrganizationSetting>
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
  show: { all: 'the whole show', each: 'the whole show' },
};

const classes = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;
/** A row's class count, where it has one: an organization's rows have none. */
const classHint = (n: number | undefined) => (n == null ? undefined : classes(n));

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
  owner,
  rules,
  draft,
  difference,
  cardOpen,
  onToggleCard,
  open,
  setOpen,
  setHorseAgain,
  toggleClass,
}: {
  owner: RulesOwner;
  rules: HorseRiderRules;
  draft: Draft;
  difference?: Difference;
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
      difference={difference}
      hint="The rule of one horse per class is a GaitDesk default. Check the box below to make exceptions."
      summary={
        !draft.horseAgain
          ? 'One horse per class in every class'
          : owner === 'organization'
            ? 'A horse may go more than once in the classes each show picks'
            : `A horse may go more than once in ${tickedHere} of ${classes(rules.classes.length)}`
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
            {owner === 'organization'
              ? 'Each show picks the classes on its own Show Rules step.'
              : 'After checking the box, select the classes you want to waive this rule for.'}
          </span>
        </span>
      </label>
      {draft.horseAgain && owner === 'show' && (
        <div className="ml-6">
          {rules.classes.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              This show has no classes yet. Add them on the Divisions, Events &amp; Classes step, then tick them here.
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
  owner,
  rule,
  rules,
  draft,
  different,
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
  owner: RulesOwner;
  rule: RuleName;
  rules: HorseRiderRules;
  draft: Draft;
  different: Differences<HorsesField>;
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
  const listKeys: Record<Exclude<RuleMode, 'none'>, LimitKey[]> = {
    division: listKeysOf(rule, 'division', rules),
    discipline: listKeysOf(rule, 'discipline', rules),
    division_discipline: listKeysOf(rule, 'division_discipline', rules),
    show: [],
  };
  const listKey = (m: RuleMode) => `${rule}:${m}`;
  // An organization's pairs are every division under every event: a blank one
  // has no limit, so it is never marked.
  const blankPairs = owner === 'organization';
  const where = owner === 'organization' ? 'Divisions & Events page' : 'Divisions, Events & Classes step';
  const noDivisions = rules.divisions.length === 0 ? `No divisions yet. Add them on the ${where}.` : undefined;
  const noEvents = rules.disciplines.length === 0 ? `No events yet. Add them on the ${where}.` : undefined;
  const noPairs =
    rules.pairs.length > 0
      ? undefined
      : owner === 'organization'
        ? `Add divisions and events on the ${where} first.`
        : 'No class runs a division in an event yet. Add them on its Classes tab.';

  const divisionList = (
    <Collapsible
      summary={`Numbers for ${rules.divisions.length} division${rules.divisions.length === 1 ? '' : 's'} — ${setInList(listKeys.division)} set`}
      toggle="divisions"
      column="Max #"
      open={Boolean(open[listKey('division')])}
      onToggle={() => setOpen(listKey('division'), !open[listKey('division')])}
      empty={noDivisions}
    >
      {rules.divisions.map((d) => (
        <NumberRow
          key={d.id}
          id={`${rule}-div-${d.id}`}
          label={labelOf(d)}
          hint={classHint(d.class_count)}
          value={draft.numbers[limitKey(rule, d.id, null)] ?? ''}
          onChange={(v) => setNumber(limitKey(rule, d.id, null), v)}
          aria={`${aria} in ${labelOf(d)}`}
          flagBlank={flagBlank}
          difference={different[limitKey(rule, d.id, null)]}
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
      empty={noEvents}
    >
      {rules.disciplines.map((d) => (
        <NumberRow
          key={d.id}
          id={`${rule}-dis-${d.id}`}
          label={d.name}
          hint={classHint(d.class_count)}
          value={draft.numbers[limitKey(rule, null, d.id)] ?? ''}
          onChange={(v) => setNumber(limitKey(rule, null, d.id), v)}
          aria={`${aria} in ${d.name}`}
          flagBlank={flagBlank}
          difference={different[limitKey(rule, null, d.id)]}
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
      empty={noPairs}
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
                  hint={classHint(p.class_count)}
                  value={draft.numbers[limitKey(rule, p.division_id, p.discipline_id)] ?? ''}
                  onChange={(v) => setNumber(limitKey(rule, p.division_id, p.discipline_id), v)}
                  aria={`${aria} in ${disciplineName.get(group.disciplineId)}, ${name}`}
                  flagBlank={flagBlank && !blankPairs}
                  difference={different[limitKey(rule, p.division_id, p.discipline_id)]}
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
        {each && blankPairs && m === 'division_discipline' && (
          <p className="ml-6 text-xs" style={{ color: COLORS.muted }}>
            Leave a division blank under an event for no limit there.
          </p>
        )}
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
    {
      value: 'show',
      label: `Number of ${noun} for the Whole Show`,
      detail: 'Counted across every class, whatever its division or event.',
      more: (
        <div className="flex items-center gap-3 text-sm">
          <span style={{ color: COLORS.text }}>
            {horses
              ? `Max number of horses one rider may show at ${owner === 'organization' ? 'a' : 'this'} show:`
              : `Max number of riders who may show one horse at ${owner === 'organization' ? 'a' : 'this'} show:`}
          </span>
          <NumberBox
            id={`${rule}-show-count`}
            value={draft.counts[rule]}
            onChange={setCount}
            aria={`${aria} for the whole show`}
            flagBlank={flagBlank}
          />
        </div>
      ),
    },
  ];

  // Folded, the choice and its number: "… per Division — 3 for all divisions".
  const chosen = options.find((o) => o.value === mode) ?? options[0];
  let summary = chosen.label;
  if (mode !== 'none') {
    if (draft.each[rule] && mode !== 'show') {
      summary += ` — a different number for ${PLACES[mode].each}, ${setInList(listKeys[mode])} set`;
    } else {
      const n = count(draft.counts[rule]);
      summary += ` — ${n == null ? 'no number yet' : Number.isNaN(n) ? 'not a number' : n} for ${PLACES[mode].all}`;
    }
  }

  return (
    <FoldingSection
      title={`${noun} Rules`}
      difference={different[rule]}
      different={mode === 'none' ? 0 : countDifferences(different, listKeys[mode])}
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

/**
 * How a Horses & Riders editor saves: a show's step, or an organization's
 * defaults.
 */
export type HorseRiderPersist = {
  /** A show's back number saves on its own (`PATCH /shows/{id}`), only when it
   *  changed. Left out, it rides with the rules in every save. */
  saveBackNumber?: (value: BackNumberPer) => Promise<void>;
  /** Saves the rules (and the back number, without `saveBackNumber`) and
   *  resolves to them as saved. Throws an Error with the reason. */
  saveRules: (body: Record<string, unknown>, backNumber: BackNumberPer) => Promise<HorseRiderRules>;
  /** After a save that wrote anything. */
  afterSave?: () => void;
};

/** What a response's error says, for a thrown Error. */
async function failure(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null);
  const detail = body?.detail ?? body?.error;
  if (typeof detail === 'string') return new Error(detail);
  if (typeof detail?.message === 'string') return new Error(detail.message);
  return new Error(errorMessage(body, fallback));
}

/** How a show's Horses & Riders save: the back number on the show, the rules
 *  on their own endpoint. `refresh` re-reads the page once saved. */
export function showHorseRiderPersist(showId: string, refresh: () => void): HorseRiderPersist {
  return {
    saveBackNumber: async (value) => {
      const res = await fetch(`/api/shows/${showId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ back_number_per: value }),
      });
      if (!res.ok) throw await failure(res, 'Could not save the back numbers.');
    },
    saveRules: async (body) => {
      const res = await fetch(`/api/shows/${showId}/horse-rider-rules`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await failure(res, 'Could not save these rules.');
      return (await res.json()) as HorseRiderRules;
    },
    afterSave: refresh,
  };
}

/** A show's Horses & Riders rules: the first tab of its Show Rules step. */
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
  const persist = useMemo(() => showHorseRiderPersist(showId, () => router.refresh()), [showId, router]);
  return (
    <HorseRiderRulesEditor
      owner="show"
      initial={initial}
      backNumberPer={backNumberPer}
      showStatus={showStatus}
      persist={persist}
    />
  );
}

/** The Horses & Riders rules, for a show or an organization (`persist` says how
 *  they save). */
export function HorseRiderRulesEditor({
  owner,
  initial,
  backNumberPer,
  showStatus,
  persist,
  organization = null,
}: {
  owner: RulesOwner;
  initial: HorseRiderRules;
  /** What is saved for who a back number belongs to. */
  backNumberPer: BackNumberPer;
  /** A show's, for the question's warning about switching once it is running. */
  showStatus?: string;
  persist: HorseRiderPersist;
  /** A show's: its organization's settings, to highlight what is different. */
  organization?: OrganizationSettings | null;
}) {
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
  const blankPairs = owner === 'organization';
  // The back number saves with the rules, or on its own.
  const separateBackNumber = Boolean(persist.saveBackNumber);

  const savedDraft = useRef(draftOf(initial));
  const request = requestOf(draft, rules, blankPairs);
  const canSave = 'body' in request;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(savedDraft.current);

  const setOpen = useCallback((key: string, value: boolean) => setOpenState((prev) => ({ ...prev, [key]: value })), []);

  /** Saves what changed: the back numbers when they did, and the rules when
   *  `saveRules` — the button always saves an unanswered show's rules, leaving
   *  saves them only when they changed. Where the back number rides with the
   *  rules, saving it saves them too. */
  const save = async (saveRules: boolean): Promise<boolean> => {
    const rulesDue = saveRules || (backChanged && !separateBackNumber);
    const req = requestOf(draft, rules, blankPairs);
    if (rulesDue && !('body' in req)) {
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
      if (backChanged && persist.saveBackNumber) {
        await persist.saveBackNumber(backNumber);
        setSavedBackNumber(backNumber);
      }
      if (rulesDue && 'body' in req) {
        const next = await persist.saveRules(req.body, backNumber);
        if (!separateBackNumber) setSavedBackNumber(backNumber);
        setRules(next);
        const nextDraft = draftOf(next);
        savedDraft.current = nextDraft;
        setDraft(nextDraft);
      }
      setSaved(true);
      // Saved, every box folds to its one line (`FoldingSection`).
      setFolded(
        Object.fromEntries([BACK_CARD, AGAIN_LIST, ...RULES, WORKLOAD_CARD, CONFLICTS_CARD].map((key) => [key, true])),
      );
      persist.afterSave?.();
      return true;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Network error — please try again.');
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
  const setWorkload = (workload: Workload) => {
    setDraft((prev) => ({ ...prev, workload }));
    setSaved(false);
    setError(null);
  };
  const setConflicts = (conflicts: ClassConflict[]) => {
    setDraft((prev) => ({ ...prev, conflicts }));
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

  const different = horseRiderDifferences(organization, rules, backNumber, draft);

  return (
    <div className="space-y-4">
      <OrganizationNote organization={organization?.organization} count={countDifferences(different)} />
      <FoldingSection
        title="Back Numbers"
        difference={different.back_number_per}
        hint={`Who a back number belongs to ${owner === 'organization' ? 'at every new show' : 'at this show'}: the exhibitor, the horse, or each exhibitor on each horse.`}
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
          <span className="font-medium">Not saved yet.</span>{' '}
          {owner === 'organization'
            ? 'Until you save, new shows start with no horse or rider rules.'
            : 'Until you save, this show has no horse or rider rules.'}
        </div>
      )}

      <OneHorseSection
        owner={owner}
        rules={rules}
        draft={draft}
        difference={different.horse_more_than_once}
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
          owner={owner}
          rule={rule}
          rules={rules}
          draft={draft}
          different={different}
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

      <WorkloadSection
        owner={owner}
        workload={draft.workload}
        onChange={setWorkload}
        different={different}
        open={!folded[WORKLOAD_CARD]}
        onToggle={toggleCard(WORKLOAD_CARD)}
      />

      <ConflictsSection
        owner={owner}
        conflicts={draft.conflicts}
        onChange={setConflicts}
        divisions={rules.all_divisions ?? rules.divisions}
        disciplines={rules.all_disciplines ?? rules.disciplines}
        difference={different.conflicts}
        open={!folded[CONFLICTS_CARD]}
        onToggle={toggleCard(CONFLICTS_CARD)}
      />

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
        {owner === 'organization'
          ? 'Every new show starts with these, its numbers set for the divisions and events it takes from your lists. Changing them changes no show that exists. '
          : ''}
        Exhibitors entering online are held to these rules. At the registration desk the office is told and can enter
        anyway. Entries already made stay as they are.
      </p>
    </div>
  );
}

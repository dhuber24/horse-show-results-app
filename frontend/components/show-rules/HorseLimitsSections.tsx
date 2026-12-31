'use client';

import FoldingSection from '@/components/FoldingSection';
import OrganizationSetting from '@/components/OrganizationSetting';
import type { RulesOwner } from '@/components/show-rules/parts';
import type { ClassConflict, ConflictAppliesTo } from '@/lib/horse-rider-rules';
import { countDifferences, type Difference, type Differences, type HorsesField } from '@/lib/organization-settings';

/**
 * Two of the Horses & Riders tab's sections (migration 228), for a show's step
 * and an organization's page alike:
 *
 * - **Classes per Horse** — the most classes one horse goes in, whoever rides
 *   it: on one day, and over the whole show. Blank is no limit.
 * - **Classes That Conflict** — "the same rider cannot enter both a W/T class
 *   and a Western Pleasure class": for the same rider, the same horse, or the
 *   same rider on the same horse. Both ways:
 *   whichever is entered first rules out the other. Each group is divisions and
 *   events; the second may be every class not in the first.
 *
 * Both refuse an entry as the other Horses & Riders rules do: online the
 * exhibitor is stopped, and the desk may enter anyway.
 */

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  border: 'var(--border)',
};

export type Workload = { day: string; show: string };
export type ListItem = { id: string; name: string; label?: string };

/** A number as typed: null for blank, NaN for anything but 1-99. */
function count(value: string | undefined): number | null {
  if (!value || value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : Number.NaN;
}

export const WORKLOAD_KEYS = { day: 'workload|day', show: 'workload|show' } as const;

/** The workload numbers to send, or why they cannot be sent: a box that is
 *  not blank and not a whole number from 1 to 99. */
export function workloadRequest(
  workload: Workload,
): { day: number | null; show: number | null } | { problem: string; key: string } {
  const day = count(workload.day);
  const show = count(workload.show);
  if (day != null && Number.isNaN(day))
    return { problem: 'Enter a whole number from 1 to 99.', key: WORKLOAD_KEYS.day };
  if (show != null && Number.isNaN(show))
    return { problem: 'Enter a whole number from 1 to 99.', key: WORKLOAD_KEYS.show };
  return { day, show };
}

/** Why a list of conflicts cannot be saved, and the conflict's key — or null.
 *  The same refusals as `conflict_problem` on the server. */
export function conflictsProblem(conflicts: ClassConflict[]): { problem: string; key: string } | null {
  for (const [i, c] of conflicts.entries()) {
    const key = `conflicts|${i}`;
    const a = [...c.a_division_ids, ...c.a_discipline_ids];
    const b = c.b_every_other ? [] : [...c.b_division_ids, ...c.b_discipline_ids];
    if (a.length === 0)
      return { problem: `Classes that conflict, rule ${i + 1}: choose a division or event for the first group.`, key };
    if (!c.b_every_other && b.length === 0)
      return {
        problem: `Classes that conflict, rule ${i + 1}: choose a division or event for the second group, or every other class.`,
        key,
      };
    if (a.some((id) => b.includes(id)))
      return { problem: `Classes that conflict, rule ${i + 1}: a division or event can't be in both groups.`, key };
  }
  return null;
}

/** What a conflict sends: group B emptied when it is every other class. */
export const conflictBody = (c: ClassConflict): ClassConflict =>
  c.b_every_other ? { ...c, b_division_ids: [], b_discipline_ids: [] } : c;

const BLANK_CONFLICT: ClassConflict = {
  applies_to: 'rider',
  a_division_ids: [],
  a_discipline_ids: [],
  b_every_other: false,
  b_division_ids: [],
  b_discipline_ids: [],
};

const APPLIES: { value: ConflictAppliesTo; label: string }[] = [
  { value: 'rider', label: 'The same rider' },
  { value: 'horse', label: 'The same horse, whoever rides it' },
  { value: 'pair', label: 'The same rider on the same horse' },
];

const or = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;

const AN_EXCEPTIONS = ['uni', 'use', 'usu', 'uti', 'eu', 'one', 'once'];

/** "a" or "an" before a name, by its first sound as near as letters tell —
 *  the server's `_article`. */
function article(word: string): string {
  const lower = word.toLowerCase();
  if (/^(8|11|18)(\D|$)/.test(lower)) return 'an';
  if (lower !== '' && 'aeiou'.includes(lower.charAt(0)) && !AN_EXCEPTIONS.some((x) => lower.startsWith(x))) return 'an';
  return 'a';
}

/** A group as a kind of class — "a W/T class", "an Amateur, Youth or Trail
 *  class" — as the server's `group_words` words it in a refusal. */
export function groupWords(
  divisionIds: string[],
  disciplineIds: string[],
  divisions: ListItem[],
  disciplines: ListItem[],
): string {
  const names = [
    ...divisions.filter((d) => divisionIds.includes(d.id)).map((d) => d.name),
    ...disciplines.filter((d) => disciplineIds.includes(d.id)).map((d) => d.name),
  ];
  return names.length === 0 ? '' : `${article(names[0])} ${or(names)} class`;
}

/** A conflict in one sentence, for the folded section and each card's heading:
 *  "The same rider cannot enter both a W/T class and a Western Pleasure class".
 *  The server's `conflict_sentence`, which ends each refusal. */
export function conflictLine(c: ClassConflict, divisions: ListItem[], disciplines: ListItem[]): string {
  const a = groupWords(c.a_division_ids, c.a_discipline_ids, divisions, disciplines) || 'a … class';
  const b = c.b_every_other
    ? 'any other class'
    : groupWords(c.b_division_ids, c.b_discipline_ids, divisions, disciplines) || 'a … class';
  if (c.applies_to === 'horse') return `The same horse cannot be shown in both ${a} and ${b}, whoever rides it`;
  if (c.applies_to === 'pair') return `The same rider cannot show the same horse in both ${a} and ${b}`;
  return `The same rider cannot enter both ${a} and ${b}`;
}

function NumberInput({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const invalid = Number.isNaN(count(value));
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <label htmlFor={id} style={{ color: COLORS.text }}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={99}
        value={value}
        placeholder="No limit"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        className="w-24 border rounded px-2 py-1 text-sm shrink-0"
        style={{ borderColor: invalid ? 'var(--error)' : COLORS.border }}
      />
    </div>
  );
}

/** The most classes one horse goes in, a day and for the show. */
export function WorkloadSection({
  owner,
  workload,
  onChange,
  different = {},
  open,
  onToggle,
}: {
  owner: RulesOwner;
  workload: Workload;
  onChange: (next: Workload) => void;
  /** What of a show's is different from its organization's. */
  different?: Differences<HorsesField>;
  open: boolean;
  onToggle: () => void;
}) {
  const day = count(workload.day);
  const show = count(workload.show);
  const most = [
    day != null && !Number.isNaN(day) ? `${day} a day` : null,
    show != null && !Number.isNaN(show) ? `${show} for the show` : null,
  ].filter(Boolean);
  const where = owner === 'organization' ? 'a show' : 'this show';
  return (
    <FoldingSection
      title="Classes per Horse"
      different={countDifferences(different, ['classes_per_horse_day', 'classes_per_horse_show'])}
      hint="The most classes one horse may go in, whoever rides it. Every go counts: a horse two riders share in one class goes twice. Leave a box blank for no limit."
      summary={most.length > 0 ? `At most ${most.join(' and ')}` : 'No limit'}
      open={open}
      onToggle={onToggle}
    >
      <div className="space-y-2 max-w-md">
        <OrganizationSetting difference={different.classes_per_horse_day}>
          <NumberInput
            id="classes-per-horse-day"
            label="Most classes one horse goes in on one day"
            value={workload.day}
            onChange={(value) => onChange({ ...workload, day: value })}
          />
        </OrganizationSetting>
        <OrganizationSetting difference={different.classes_per_horse_show}>
          <NumberInput
            id="classes-per-horse-show"
            label={`Most classes one horse goes in at ${where}`}
            value={workload.show}
            onChange={(value) => onChange({ ...workload, show: value })}
          />
        </OrganizationSetting>
      </div>
    </FoldingSection>
  );
}

function GroupPicker({
  legend,
  name,
  divisions,
  disciplines,
  divisionIds,
  disciplineIds,
  onChange,
}: {
  legend: string;
  name: string;
  divisions: ListItem[];
  disciplines: ListItem[];
  divisionIds: string[];
  disciplineIds: string[];
  onChange: (divisionIds: string[], disciplineIds: string[]) => void;
}) {
  const flip = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium" style={{ color: COLORS.text }}>
        {legend}
      </legend>
      <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
            Divisions
          </p>
          {divisions.length === 0 && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              None yet.
            </p>
          )}
          {divisions.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm py-0.5" style={{ color: COLORS.text }}>
              <input
                type="checkbox"
                checked={divisionIds.includes(d.id)}
                onChange={() => onChange(flip(divisionIds, d.id), disciplineIds)}
                aria-label={`${name}: ${d.label ?? d.name}`}
              />
              {d.label ?? d.name}
            </label>
          ))}
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
            Events
          </p>
          {disciplines.length === 0 && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              None yet.
            </p>
          )}
          {disciplines.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm py-0.5" style={{ color: COLORS.text }}>
              <input
                type="checkbox"
                checked={disciplineIds.includes(d.id)}
                onChange={() => onChange(divisionIds, flip(disciplineIds, d.id))}
                aria-label={`${name}: ${d.name}`}
              />
              {d.name}
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

/** Classes that conflict: the list, each rule's two groups and who it follows. */
export function ConflictsSection({
  owner,
  conflicts,
  onChange,
  divisions,
  disciplines,
  difference,
  open,
  onToggle,
}: {
  owner: RulesOwner;
  conflicts: ClassConflict[];
  onChange: (next: ClassConflict[]) => void;
  /** A show's conflicts are not its organization's. */
  difference?: Difference;
  divisions: ListItem[];
  disciplines: ListItem[];
  open: boolean;
  onToggle: () => void;
}) {
  const set = (i: number, patch: Partial<ClassConflict>) =>
    onChange(conflicts.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const where = owner === 'organization' ? 'Divisions & Events page' : 'Divisions, Events & Classes step';
  const nothingToPick = divisions.length === 0 && disciplines.length === 0;
  return (
    <FoldingSection
      title="Classes That Conflict"
      difference={difference}
      hint="Classes an entry in one group rules out of the other — for example walk-trot riders in no loping class. It works both ways: whichever is entered first rules out the other."
      summary={
        conflicts.length === 0
          ? 'None'
          : conflicts.length === 1
            ? conflictLine(conflicts[0], divisions, disciplines)
            : `${conflicts.length} rules`
      }
      open={open}
      onToggle={onToggle}
    >
      {nothingToPick ? (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          {`No divisions or events yet. Add them on the ${where} first.`}
        </p>
      ) : (
        <div className="space-y-3">
          {conflicts.map((c, i) => (
            <div
              key={i}
              className="rounded border p-3 space-y-3"
              style={{ borderColor: COLORS.border }}
              data-conflict={i}
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium" style={{ color: COLORS.text }}>
                  {`Rule ${i + 1}: ${conflictLine(c, divisions, disciplines)}`}
                </p>
                <button
                  type="button"
                  className="text-xs underline shrink-0"
                  style={{ color: COLORS.accent }}
                  onClick={() => onChange(conflicts.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </div>
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium" style={{ color: COLORS.text }}>
                  For
                </legend>
                {APPLIES.map((o) => (
                  <label key={o.value} className="flex items-center gap-2 text-sm" style={{ color: COLORS.text }}>
                    <input
                      type="radio"
                      name={`conflict-${i}-applies`}
                      checked={c.applies_to === o.value}
                      onChange={() => set(i, { applies_to: o.value })}
                    />
                    {o.label}
                  </label>
                ))}
              </fieldset>
              <GroupPicker
                legend="An entry in any of these…"
                name={`Rule ${i + 1}, first group`}
                divisions={divisions}
                disciplines={disciplines}
                divisionIds={c.a_division_ids}
                disciplineIds={c.a_discipline_ids}
                onChange={(a_division_ids, a_discipline_ids) => set(i, { a_division_ids, a_discipline_ids })}
              />
              <div className="space-y-2">
                <p className="text-sm font-medium" style={{ color: COLORS.text }}>
                  …rules out an entry in:
                </p>
                <label className="flex items-center gap-2 text-sm" style={{ color: COLORS.text }}>
                  <input
                    type="checkbox"
                    checked={c.b_every_other}
                    onChange={(e) => set(i, { b_every_other: e.target.checked })}
                  />
                  Every other class
                </label>
                {!c.b_every_other && (
                  <GroupPicker
                    legend="Any of these, and the other way round"
                    name={`Rule ${i + 1}, second group`}
                    divisions={divisions}
                    disciplines={disciplines}
                    divisionIds={c.b_division_ids}
                    disciplineIds={c.b_discipline_ids}
                    onChange={(b_division_ids, b_discipline_ids) => set(i, { b_division_ids, b_discipline_ids })}
                  />
                )}
              </div>
            </div>
          ))}
          <button
            type="button"
            className="px-3 py-1.5 rounded border text-sm"
            style={{ borderColor: COLORS.border, color: COLORS.text }}
            onClick={() => onChange([...conflicts, { ...BLANK_CONFLICT }])}
          >
            Add a rule
          </button>
        </div>
      )}
    </FoldingSection>
  );
}

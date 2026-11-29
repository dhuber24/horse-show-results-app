'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRegisterStepAutosave, useRegisterUnsavedChanges } from '../_lib/StepAutosave';
import type { RuleMode, RuleName } from '@/lib/horse-rider-rules';

/**
 * The show's Horses & Riders rules (migration 210): two sections, each with
 * no rule (the default) or a number set by division, by event type /
 * discipline, or by both — `backend/horse_rider_rules.py` says what each
 * counts. A horse is shown once in each class whatever the answers.
 *
 * The lists a choice opens start folded to a line saying how many numbers are
 * set; a box left blank is no limit there. Until the office saves, the show has
 * no rules, and the banner says so.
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

export type HorseRiderRules = {
  answered: boolean;
  horses_per_rider: RuleMode;
  riders_per_horse: RuleMode;
  limits: Limit[];
  divisions: Division[];
  disciplines: Discipline[];
  pairs: Pair[];
};

type Draft = {
  modes: Record<RuleName, RuleMode>;
  /** Every number typed, for every choice, keyed by `keyOf`. */
  numbers: Record<string, string>;
};

const RULES: RuleName[] = ['horses_per_rider', 'riders_per_horse'];

const keyOf = (rule: RuleName, divisionId: string | null, disciplineId: string | null) =>
  `${rule}|${divisionId ?? ''}|${disciplineId ?? ''}`;

const labelOf = (d: Division) => d.label ?? d.name;

function draftOf(rules: HorseRiderRules): Draft {
  return {
    modes: { horses_per_rider: rules.horses_per_rider, riders_per_horse: rules.riders_per_horse },
    numbers: Object.fromEntries(
      rules.limits.map((l) => [keyOf(l.rule, l.division_id, l.discipline_id), String(l.max_count)]),
    ),
  };
}

/** A number as typed: null for blank, NaN for anything but 1-99. */
function count(value: string | undefined): number | null {
  if (!value || value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : Number.NaN;
}

/** What a save sends — every number typed, whichever choice it was typed
 *  under — or why it cannot be sent yet. */
function requestOf(draft: Draft): { body: Record<string, unknown> } | { problem: string; key: string } {
  const limits: Limit[] = [];
  for (const [key, value] of Object.entries(draft.numbers)) {
    const n = count(value);
    if (n == null) continue;
    if (Number.isNaN(n)) return { problem: 'Enter a whole number from 1 to 99, or leave the box blank for no limit.', key };
    const [rule, divisionId, disciplineId] = key.split('|');
    limits.push({
      rule: rule as RuleName,
      division_id: divisionId || null,
      discipline_id: disciplineId || null,
      max_count: n,
    });
  }
  return {
    body: {
      horses_per_rider: draft.modes.horses_per_rider,
      riders_per_horse: draft.modes.riders_per_horse,
      limits,
    },
  };
}

function Card({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border p-4 space-y-3" style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}>
      <div>
        <h2 className="text-sm font-bold uppercase tracking-wide" style={{ color: COLORS.accent }}>
          {title}
        </h2>
        {hint && (
          <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
            {hint}
          </p>
        )}
      </div>
      {children}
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
  const invalid = Number.isNaN(count(value));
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
    </div>
  );
}

const classes = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;

/** One of the two rules: its four choices, and the numbers the choice opens. */
function RuleSection({
  rule,
  rules,
  draft,
  open,
  setOpen,
  setNumber,
  setMode,
}: {
  rule: RuleName;
  rules: HorseRiderRules;
  draft: Draft;
  open: Record<string, boolean>;
  setOpen: (key: string, value: boolean) => void;
  setNumber: (key: string, value: string) => void;
  setMode: (mode: RuleMode) => void;
}) {
  const horses = rule === 'horses_per_rider';
  const noun = horses ? 'Horses per Rider' : 'Riders per Horse';
  const aria = horses ? 'Horses per rider' : 'Riders per horse';
  const mode = draft.modes[rule];
  const disciplineName = new Map(rules.disciplines.map((d) => [d.id, d.name]));
  const divisionById = new Map(rules.divisions.map((d) => [d.id, d]));
  const setCount = (keys: string[]) => keys.filter((k) => count(draft.numbers[k]) != null).length;
  const listKey = (m: RuleMode) => `${rule}:${m}`;

  const divisionList = (
    <Collapsible
      summary={`Numbers for ${rules.divisions.length} division${rules.divisions.length === 1 ? '' : 's'} — ${setCount(
        rules.divisions.map((d) => keyOf(rule, d.id, null)),
      )} set`}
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
      summary={`Numbers for ${rules.disciplines.length} discipline${rules.disciplines.length === 1 ? '' : 's'} — ${setCount(
        rules.disciplines.map((d) => keyOf(rule, null, d.id)),
      )} set`}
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
      summary={`Numbers for ${rules.pairs.length} division and discipline pair${rules.pairs.length === 1 ? '' : 's'} — ${setCount(
        rules.pairs.map((p) => keyOf(rule, p.division_id, p.discipline_id)),
      )} set`}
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

  const options: { value: RuleMode; label: string; detail?: string; more?: ReactNode }[] = [
    { value: 'none', label: 'No Rules (default)' },
    {
      value: 'division',
      label: `Number of ${noun} by Division`,
      detail: "Counted across all of a division's classes.",
      more: divisionList,
    },
    {
      value: 'discipline',
      label: `Number of ${noun} by Event Type/Discipline`,
      detail: "Counted across all of an event's classes, whatever the division.",
      more: disciplineList,
    },
    {
      value: 'division_discipline',
      label: `Number of ${noun} by Division and Event Type/Discipline`,
      detail: "Counted across an event's classes within one division.",
      more: pairList,
    },
  ];

  return (
    <Card
      title={`${noun} Rules`}
      hint={
        horses
          ? 'The most different horses one rider may show. Leave a box blank for no limit.'
          : 'The most different riders who may show one horse. Leave a box blank for no limit.'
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

export default function HorseRiderRulesClient({ showId, initial }: { showId: string; initial: HorseRiderRules }) {
  const router = useRouter();
  const [rules, setRules] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [open, setOpenState] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const savedDraft = useRef(draftOf(initial));
  const request = requestOf(draft);
  const canSave = 'body' in request;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(savedDraft.current);

  const setOpen = (key: string, value: boolean) => setOpenState((prev) => ({ ...prev, [key]: value }));

  const save = async (): Promise<boolean> => {
    const req = requestOf(draft);
    if (!('body' in req)) {
      setError(req.problem);
      // Open the list the bad box is in, wherever it was folded.
      const [rule, divisionId, disciplineId] = req.key.split('|');
      const mode = divisionId && disciplineId ? 'division_discipline' : divisionId ? 'division' : 'discipline';
      setOpen(`${rule}:${mode}`, true);
      return false;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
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
  // are not saved for the office: the banner says so.
  useRegisterStepAutosave(
    async () => {
      if (changed() && canSave && !(await save())) throw new Error('The rules could not be saved.');
    },
    () => changed() && canSave,
  );
  useRegisterUnsavedChanges(() => changed() && !canSave);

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

  return (
    <div className="space-y-4">
      {!rules.answered && (
        <div
          className="rounded border p-3 text-sm"
          role="status"
          style={{ borderColor: 'var(--warning)', backgroundColor: COLORS.subtle, color: COLORS.text }}
        >
          <span className="font-medium">Not saved yet.</span> Until you save, this show has no horse or rider rules.
        </div>
      )}

      <p className="text-sm" style={{ color: COLORS.muted }}>
        A horse is always shown once in each class. These rules limit the rest.
      </p>

      {RULES.map((rule) => (
        <RuleSection
          key={rule}
          rule={rule}
          rules={rules}
          draft={draft}
          open={open}
          setOpen={setOpen}
          setNumber={setNumber}
          setMode={setMode(rule)}
        />
      ))}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || (rules.answered && !changed())}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: COLORS.text, color: COLORS.subtle }}
        >
          {busy ? 'Saving…' : 'Save rules'}
        </button>
        {saved && !changed() && (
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

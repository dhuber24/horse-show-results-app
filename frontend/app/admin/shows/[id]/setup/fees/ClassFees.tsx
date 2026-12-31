'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import FoldingSection from '@/components/FoldingSection';
import { useShowCharges, type ScopeClass, type ShowCharge } from '@/components/ShowChargesEditor';
import { errorMessage } from '@/lib/api-error';
import { hashNumber } from '@/lib/class-number';
import { CLASS_PRICE_UNITS, classPrice, judgesLabel, pricedFor, unitLabel } from '@/lib/fee-units';
import type { ClassJudges, ClassPriceUnit } from '@/lib/fee-units';
import type { OnShow } from '@/lib/whose';
import { useRegisterUnsavedChanges } from '../_lib/StepAutosave';

/** A class as `GET /shows/{id}/classes/` returns it: only what pricing reads. */
export type ClassPriceRow = {
  id: string;
  class_number: string;
  class_name: string;
  entry_fee_cents: number;
  /** How that is charged (migration 259). */
  entry_fee_unit?: ClassPriceUnit;
  is_free?: boolean;
  entered_by_qualification?: boolean;
  is_futurity_class?: boolean;
  /** Whose class it is, by code; none for an open one. */
  association_code?: string | null;
  sanctioning_codes?: string[];
  /** Riders on one entry (migration 192); null for one rider. */
  team_size?: number | null;
};

/** The judges a price for each judge counts, by whose class it is (`classPriceJudges`). */
export type PriceJudges = Record<string, { count: number; code: string | null }>;

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  subtle: 'var(--border-subtle)',
  accent: 'var(--accent)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

/** What a group of classes has in common: a price, or a reason to have none. */
type Kind = 'unpriced' | 'priced' | 'qualifying' | 'futurity' | 'free';
/** The order they are listed in: what is still to do first, then the prices. */
const KINDS: Kind[] = ['unpriced', 'priced', 'futurity', 'qualifying', 'free'];

type Group = {
  key: string;
  kind: Kind;
  whose: string;
  cents: number;
  unit: ClassPriceUnit;
  classes: ClassPriceRow[];
};

/** What is typed for a group or a class and not saved. */
type Draft = { price?: string; unit?: ClassPriceUnit };
type Price = { cents: number; unit: ClassPriceUnit };

const unitOf = (cls: ClassPriceRow): ClassPriceUnit => cls.entry_fee_unit ?? 'per_entry';
const count = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;
const whoseClasses = (whose: string) => `${whose || 'Open'} classes`;

function centsFrom(input: string): number | null {
  const trimmed = input.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  return Math.round(parseFloat(trimmed) * 100);
}

/** What a draft makes of the price on file, and null where nothing is changed or it is
 *  no amount. */
function changed(on: Price, draft: Draft | undefined): Price | null {
  if (!draft) return null;
  const cents = draft.price === undefined ? on.cents : centsFrom(draft.price);
  if (cents === null) return null;
  const unit = draft.unit ?? on.unit;
  return cents === on.cents && unit === on.unit ? null : { cents, unit };
}

/** A class with no price: whether that is still to do. A futurity's classes are priced by
 *  its categories, and nobody signs up for one that is reached by qualifying. */
function kindOf(cls: ClassPriceRow): Kind | null {
  if (cls.is_free) return 'free';
  if (cls.is_futurity_class) return cls.entry_fee_cents > 0 ? 'futurity' : null;
  if (cls.entry_fee_cents > 0) return 'priced';
  return cls.entered_by_qualification ? 'qualifying' : 'unpriced';
}

function groupClasses(classes: ClassPriceRow[]): Group[] {
  const groups = new Map<string, Group>();
  for (const cls of classes) {
    const kind = kindOf(cls);
    if (kind === null) continue;
    const whose = pricedFor(cls);
    const cents = cls.entry_fee_cents;
    const unit = cents > 0 ? unitOf(cls) : 'per_entry';
    const key = [whose, kind, cents, unit].join('|');
    const group = groups.get(key) ?? { key, kind, whose, cents, unit, classes: [] };
    group.classes.push(cls);
    groups.set(key, group);
  }
  // Each association's in turn, a club's after them, and the open ones last.
  const clubs = new Set(classes.filter((cls) => !cls.association_code).map(pricedFor));
  const place = ({ whose }: Group) => (!whose ? 2 : clubs.has(whose) ? 1 : 0);
  return [...groups.values()].sort(
    (a, b) =>
      place(a) - place(b) ||
      a.whose.localeCompare(b.whose) ||
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      a.cents - b.cents ||
      CLASS_PRICE_UNITS.indexOf(a.unit) - CLASS_PRICE_UNITS.indexOf(b.unit),
  );
}

const titleOf = ({ kind, cents, unit }: Group): string =>
  ({
    unpriced: 'No fee yet',
    priced: classPrice(cents, unit),
    futurity: `${classPrice(cents, unit)} on top of a futurity`,
    qualifying: 'Must qualify, no fee',
    free: 'Free',
  })[kind];

/** What a price comes to for whoever enters these classes, and nothing where it is what
 *  every entry pays. */
function meaning({ cents, unit }: Price, judges: PriceJudges[string] | undefined): string {
  if (unit === 'per_entry') return '';
  const once = 'however many of these classes';
  if (unit === 'per_exhibitor') return `Charged once, ${once} an exhibitor enters.`;
  if (unit === 'per_horse') return `Charged once for each horse, ${once} it goes in.`;
  if (!judges?.count) return 'This show has no judges yet, so nothing is charged until it does.';
  const comes = `${classPrice(cents * judges.count)} with ${judgesLabel(judges.count, judges.code)}`;
  if (unit === 'per_judge_per_entry') return `${comes}, for each class entered.`;
  return unit === 'per_judge_per_horse'
    ? `${comes}, charged once for each horse, ${once} it goes in.`
    : `${comes}, charged once, ${once} an exhibitor enters.`;
}

/**
 * *Class Fees* on the Show Fees step: what each class costs to enter, grouped by price, and
 * the one place that is set (the owner, 2026-12-30: "There shouldn't be two places to manage
 * class prices/fees", and then that this and the fees on top of it "are redundant and should
 * become one fee section"). The show's fees that are not a class's are in *Other Fees*
 * under it (`ShowChargesEditor.tsx`).
 *
 * A show bill prices its classes in a handful of rates, "Single class $20", "Double class
 * $40", and the bill reader writes the rate onto each class it applies to. Here each rate
 * is one row, by whose classes they are: change its price, or what it is charged per, and
 * every class in it is repriced in one write (`POST /classes/entry-fee`). Open it to move
 * a single class to another price, or to make it free.
 *
 * Under the classes are the show's fee rows that are about them (`charges`): an All Day
 * fee, charged instead of the fees it covers, and any a show bill or an older show has for
 * each class entered.
 */
export default function ClassFees({
  showId,
  initialClasses,
  judges,
  charges,
  associations,
  feeJudges,
  judgesHref,
}: {
  showId: string;
  initialClasses: (ClassPriceRow & ScopeClass)[];
  /** The judges a class's own fee counts. */
  judges: PriceJudges;
  charges: ShowCharge[];
  /** The breed associations the show runs under, for a fee row that is one's. */
  associations: OnShow[];
  /** The judges a fee row counts (`judgesOfClasses`). */
  feeJudges: ClassJudges[];
  judgesHref: string;
}) {
  const router = useRouter();
  const [classes, setClasses] = useState(initialClasses);
  const groups = useMemo(() => groupClasses(classes), [classes]);
  // What is typed, by the group's key or the class's id.
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Kept here, out of the section, so that folding it loses nothing typed.
  const fees = useShowCharges({
    kind: 'class',
    showId,
    initialCharges: charges,
    associations,
    judges: feeJudges,
    judgesHref,
    classes: initialClasses,
  });

  const several = new Set(groups.map(({ whose }) => whose)).size > 1;
  const byFuturity = classes.filter((c) => c.is_futurity_class && !c.is_free && c.entry_fee_cents === 0).length;

  const onFile = (cls: ClassPriceRow): Price => ({ cents: cls.entry_fee_cents, unit: unitOf(cls) });
  useRegisterUnsavedChanges(
    () => groups.some((g) => changed(g, drafts[g.key])) || classes.some((c) => changed(onFile(c), drafts[c.id])),
  );

  const type = (key: string, draft: Draft) => setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], ...draft } }));

  /** One write, and what it makes of these classes. */
  async function save(key: string, ids: string[], url: string, init: RequestInit, change: Partial<ClassPriceRow>) {
    setSaving(key);
    setError(null);
    try {
      const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
      if (!res.ok) {
        setError(errorMessage(await res.json().catch(() => null), 'Could not save that fee.'));
        return;
      }
      setClasses((prev) => prev.map((c) => (ids.includes(c.id) ? { ...c, ...change } : c)));
      setDrafts((prev) => ({ ...prev, [key]: undefined, ...Object.fromEntries(ids.map((id) => [id, undefined])) }));
      router.refresh();
    } catch {
      setError('Could not save that fee.');
    } finally {
      setSaving(null);
    }
  }

  const price = (key: string, ids: string[], { cents, unit }: Price) =>
    save(
      key,
      ids,
      `/api/shows/${showId}/classes/entry-fee`,
      { method: 'POST', body: JSON.stringify({ class_ids: ids, entry_fee_cents: cents, entry_fee_unit: unit }) },
      { entry_fee_cents: cents, entry_fee_unit: unit },
    );

  // Free is a fact about a class (migration 166), not a price of $0: no fee, office charge
  // or club fee counts it. A class no longer free has no price until it is given one.
  const makeFree = (cls: ClassPriceRow, free: boolean) =>
    save(
      cls.id,
      [cls.id],
      '/api/classes',
      { method: 'PATCH', body: JSON.stringify({ showId, classId: cls.id, is_free: free }) },
      { is_free: free, entry_fee_cents: free ? 0 : cls.entry_fee_cents },
    );

  const refused = (said: string | null) =>
    said && (
      <p
        className="rounded border px-3 py-2 text-sm"
        style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
        role="alert"
      >
        {said}
      </p>
    );

  // Each fee saves as it is set, with no Save button for the section, so it
  // starts folded (`FoldingSection`) to the fees and how many classes are at
  // each, or to the refusal, which a folded section must still show.
  const summary =
    refused(error ?? fees.error) ||
    [
      ...groups.map((g) => `${several ? `${g.whose || 'Open'} ` : ''}${titleOf(g)}: ${count(g.classes.length)}`),
      ...fees.charges.map((c) => `${c.label}: ${classPrice(c.amount_cents)} ${unitLabel(c.unit)}`),
    ].join(' · ') ||
    'No classes yet';

  return (
    <FoldingSection
      title="Class Fees"
      hint={
        <>
          What each class costs to enter, and what that is charged per: each class entered, each horse, each exhibitor,
          or each judge. Change a fee to change it for every class in its group, or open the group to give one class
          another fee or make it free.
        </>
      }
      summary={summary}
    >
      {refused(error)}

      {groups.length === 0 ? (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          No classes yet. Add them on the Divisions, Events &amp; Classes step.
        </p>
      ) : (
        <ul className="divide-y rounded border" style={{ borderColor: COLORS.subtle }}>
          {groups.map((group, i) => {
            const { key, kind, whose } = group;
            const n = group.classes.length;
            const next = changed(group, drafts[key]);
            const isOpen = open[key] ?? kind === 'unpriced';
            const title = titleOf(group);
            const priced = `the ${several ? `${whose || 'open'} ` : ''}classes at ${title}`;
            const said = kind === 'free' ? '' : meaning(next ?? { ...group, ...drafts[key] }, judges[whose]);
            return (
              <li key={key} className="p-3 space-y-2" style={{ borderColor: COLORS.subtle }}>
                {several && whose !== groups[i - 1]?.whose && (
                  <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.accent }}>
                    {whoseClasses(whose)}
                  </h3>
                )}
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[10rem] text-sm">
                    <span
                      className="font-semibold"
                      style={{ color: kind === 'unpriced' || kind === 'futurity' ? COLORS.warn : COLORS.text }}
                    >
                      {title}
                    </span>
                    <span style={{ color: COLORS.muted }}> · {count(n)}</span>
                  </div>
                  {kind === 'futurity' ? (
                    <SaveButton
                      label="Take this fee off"
                      saving={saving === key}
                      busy={saving !== null}
                      onClick={() =>
                        void price(
                          key,
                          group.classes.map((c) => c.id),
                          { cents: 0, unit: 'per_entry' },
                        )
                      }
                    />
                  ) : (
                    kind !== 'free' && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <PriceBoxes on={group} draft={drafts[key]} of={priced} onDraft={(draft) => type(key, draft)} />
                        {next && (
                          <SaveButton
                            label={`Set ${count(n)}`}
                            saving={saving === key}
                            busy={saving !== null}
                            onClick={() =>
                              void price(
                                key,
                                group.classes.map((c) => c.id),
                                next,
                              )
                            }
                          />
                        )}
                      </div>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen((prev) => ({ ...prev, [key]: !isOpen }))}
                    className="text-xs hover:underline"
                    style={{ color: COLORS.accent }}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? 'Hide classes' : 'Show classes'}
                  </button>
                </div>

                {said && (
                  <p className="text-xs" style={{ color: COLORS.muted }}>
                    {said}
                  </p>
                )}
                {kind === 'unpriced' && (
                  <Note>
                    These classes cost nothing to enter right now. Give them a fee, or tick Free on the ones that are
                    meant to be.
                  </Note>
                )}
                {kind === 'futurity' && (
                  <Note>
                    The futurity&rsquo;s categories price these classes already, and this is charged as well. Take it
                    off unless that is on purpose.
                  </Note>
                )}
                {kind === 'qualifying' && (
                  <p className="text-xs" style={{ color: COLORS.muted }}>
                    Nobody signs up for these: the show office enters whoever qualified. Price them only if that costs
                    them something.
                  </p>
                )}

                {isOpen && (
                  <ul className="space-y-1 pl-1">
                    {group.classes.map((cls) => (
                      <ClassLine
                        key={cls.id}
                        cls={cls}
                        draft={drafts[cls.id]}
                        next={changed(onFile(cls), drafts[cls.id])}
                        onDraft={(draft) => type(cls.id, draft)}
                        onSave={(to) => void price(cls.id, [cls.id], to)}
                        onFree={(free) => void makeFree(cls, free)}
                        saving={saving === cls.id}
                        busy={saving !== null}
                      />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {byFuturity > 0 && (
        <p className="text-xs" style={{ color: COLORS.muted }}>
          {byFuturity} futurity class{byFuturity === 1 ? ' is' : 'es are'} priced by the futurity&rsquo;s categories
          (below).
        </p>
      )}

      {fees.content}
    </FoldingSection>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs rounded px-2 py-1.5" style={{ backgroundColor: COLORS.warnSoft, color: COLORS.warn }}>
      {children}
    </p>
  );
}

function SaveButton({
  label,
  saving,
  busy,
  onClick,
}: {
  label: string;
  saving: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="text-xs px-2.5 py-1.5 rounded font-medium text-white disabled:opacity-50"
      style={{ backgroundColor: COLORS.accent }}
    >
      {saving ? 'Saving…' : label}
    </button>
  );
}

/** A price, and what it is charged per. */
function PriceBoxes({
  on,
  draft,
  of,
  disabled = false,
  onDraft,
}: {
  on: Price;
  draft: Draft | undefined;
  /** What it is the price of, for whoever cannot see where the boxes are. */
  of: string;
  disabled?: boolean;
  onDraft: (draft: Draft) => void;
}) {
  const shown = draft?.price ?? (on.cents > 0 ? (on.cents / 100).toFixed(2) : '');
  const wrong = shown.trim() !== '' && centsFrom(shown) === null;
  return (
    <>
      <span className="relative w-24">
        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs" style={{ color: COLORS.muted }}>
          $
        </span>
        <input
          inputMode="decimal"
          value={shown}
          placeholder="0.00"
          disabled={disabled}
          onChange={(e) => onDraft({ price: e.target.value })}
          aria-label={`Fee for ${of}`}
          aria-invalid={wrong}
          className="w-full border rounded pl-5 pr-2 py-1 text-sm disabled:opacity-50"
          style={{ borderColor: wrong ? 'var(--error-border)' : COLORS.border }}
        />
      </span>
      <select
        value={draft?.unit ?? on.unit}
        disabled={disabled}
        onChange={(e) => onDraft({ unit: e.target.value as ClassPriceUnit })}
        aria-label={`What ${of} ${of.startsWith('the ') ? 'are' : 'is'} charged per`}
        className="border rounded px-2 py-1 text-sm disabled:opacity-50"
        style={{ borderColor: COLORS.border, color: COLORS.text }}
      >
        {CLASS_PRICE_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {unitLabel(unit)}
          </option>
        ))}
      </select>
    </>
  );
}

function ClassLine({
  cls,
  draft,
  next,
  onDraft,
  onSave,
  onFree,
  saving,
  busy,
}: {
  cls: ClassPriceRow;
  draft: Draft | undefined;
  /** The price a press of Save would give it, where that is a different one. */
  next: Price | null;
  onDraft: (draft: Draft) => void;
  onSave: (to: Price) => void;
  onFree: (free: boolean) => void;
  saving: boolean;
  busy: boolean;
}) {
  const number = hashNumber(cls.class_number);
  // Two days may run a class of one name, and a class may have no number.
  const name = [number, cls.class_name].filter(Boolean).join(' ');
  const marks = [
    cls.team_size ? `${cls.team_size} riders` : '',
    cls.association_code ? (cls.sanctioning_codes ?? []).join(', ') : '',
    cls.entered_by_qualification ? 'must qualify' : '',
  ].filter(Boolean);
  return (
    <li className="flex items-center gap-2 text-sm flex-wrap" style={{ color: COLORS.text }}>
      <span className="flex-1 min-w-[12rem]">
        {number && (
          <span className="font-mono text-xs mr-1.5" style={{ color: COLORS.accent }}>
            {number}
          </span>
        )}
        {cls.class_name}
        {marks.length > 0 && (
          <span className="ml-1.5 text-xs" style={{ color: COLORS.muted }}>
            ({marks.join(' · ')})
          </span>
        )}
      </span>
      {/* A futurity's class cannot be priced here or made free, only relieved of the
          price it has, which its group does. */}
      {!cls.is_futurity_class && (
        <>
          {!cls.is_free && (
            <>
              <PriceBoxes
                on={{ cents: cls.entry_fee_cents, unit: unitOf(cls) }}
                draft={draft}
                of={name}
                onDraft={onDraft}
              />
              <button
                type="button"
                onClick={() => next && onSave(next)}
                disabled={!next || busy}
                title={next ? undefined : 'No change to save'}
                className="text-xs px-2 py-0.5 rounded font-medium disabled:opacity-40"
                style={{ color: COLORS.accent }}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
          <label
            className="flex items-center gap-1 text-xs"
            style={{ color: COLORS.muted }}
            title={
              busy
                ? 'Saving, please wait…'
                : 'Free to enter: no fee, and no per-class, office or club charge on it either'
            }
          >
            <input
              type="checkbox"
              checked={!!cls.is_free}
              disabled={busy}
              onChange={(e) => onFree(e.target.checked)}
              aria-label={`${name} is free to enter`}
            />
            Free
          </label>
        </>
      )}
    </li>
  );
}

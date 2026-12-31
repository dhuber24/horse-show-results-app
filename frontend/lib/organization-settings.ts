/**
 * What a show has different from its organization's settings, for its setup steps to
 * highlight (the owner, 2026-12-30: "the step by step show setup should highlight each
 * field that was overridden/different from their defaults").
 *
 * A show starts with a copy of its organization's settings, rules and lists, with the
 * word of its show bill over them, and the office changes any of them on the setup
 * steps. A step compares what its fields hold, as they are edited, with what the
 * organization has now (`GET /shows/{id}/organization-settings`,
 * `backend/routers/organization_settings.py`), one function here for each step. So a
 * mark is worked out and never kept: there is nothing to dismiss, and one goes once the
 * field is what the organization has again.
 *
 * **One the organization leaves to each show has nothing to differ from** -- a sign-up
 * deadline it asks for every time, notes it has none of -- and is not marked.
 *
 * Drawn by `components/OrganizationSetting.tsx`.
 */
import { BACK_NUMBER_LABELS, type BackNumberPer } from '@/lib/back-numbers';
import { inWords } from '@/lib/company-associations';
import { ageText } from '@/lib/division-label';
import type { ClassConflict, RuleMode, RuleName } from '@/lib/horse-rider-rules';
import {
  SELF_ENTRY_OPTIONS,
  formatDeadline,
  prefillRegistration,
  type RegistrationDefaults,
  type SelfEntryCloses,
} from '@/lib/registration-window';
import { ageCountedWords, hasAges, type AgeRule } from '@/lib/show-rules';

/** An organization's Show Settings and Show Rules, but for the rules that name its
 *  divisions and events. One that never saved any has the app's own. */
export type ShowSettings = RegistrationDefaults & {
  shavings_ban_outside: boolean;
  requires_coggins: boolean;
  requires_health_certificate: boolean;
  health_certificate_valid_days: number;
  requires_vaccination: boolean;
  vaccination_notes: string | null;
  vaccination_valid_days: number;
  requires_physical_document_check: boolean;
  requires_membership_card_check: boolean;
  requires_horse_age_check: boolean;
  requires_registration_papers_check: boolean;
  requires_class_eligibility_check: boolean;
  stall_per_horse_required: boolean;
  stall_inspection_required: boolean;
  stall_inspection_fee_cents: number | null;
  stall_groups_enabled: boolean;
  places_required: number | null;
  ties_must_be_broken: boolean;
  back_number_per: BackNumberPer;
  public_notes: string | null;
  /** The breed associations and clubs whose shows it puts on; none where it has not said. */
  association_ids: string[];
};

type Limit = { rule: RuleName; division_id: string | null; discipline_id: string | null; max_count: number };

/** The Horses & Riders answers: an organization's, in the show's own divisions and events. */
export type HorsesRiders = {
  horses_per_rider: RuleMode;
  riders_per_horse: RuleMode;
  horses_per_rider_each: boolean;
  horses_per_rider_count: number | null;
  riders_per_horse_each: boolean;
  riders_per_horse_count: number | null;
  horse_more_than_once: boolean;
  classes_per_horse_day: number | null;
  classes_per_horse_show: number | null;
  conflicts: ClassConflict[];
  limits: Limit[];
};

type Ages = { age_min: number | null; age_max: number | null };

/** What the organization's list says of a division the show has too. */
type DivisionSettings = Ages & AgeRule & { requires_relationship_to_owner: boolean; attestation_text: string | null };

/** What the show's bill said of them, by name: only what it said. */
type BillSays = Partial<ShowSettings> & {
  entry_deadline?: string;
  /** By the show's division: the ages the bill prints. */
  division_ages?: Record<string, Ages>;
};

/** `GET /shows/{id}/organization-settings`. */
export type OrganizationSettings = {
  /** The organization's name. */
  organization: string;
  settings: ShowSettings;
  horses_riders: HorsesRiders;
  /** By the show's division, of the ones on the organization's list. */
  divisions: Record<string, DivisionSettings>;
  /** The show's own, on no list of the organization's; null where it keeps no list. */
  not_listed: { divisions: string[] | null; disciplines: string[] | null };
  /** Null for a show set up by hand. */
  bill: BillSays | null;
};

/** A field that is not what the organization has set. */
export type Difference = {
  /** What it has, in words: "not required". */
  setting: string;
  /** The field holds what the show's bill said, which goes over the organization's. */
  fromBill: boolean;
};

export type Differences<K extends string> = Partial<Record<K, Difference>>;

/** How many fields differ, of a step's or of a section's (`of`). */
export function countDifferences<K extends string>(differences: Differences<K>, of?: readonly K[]): number {
  const keys = of ?? (Object.keys(differences) as K[]);
  return keys.filter((key) => differences[key]).length;
}

/** The line under a highlighted field. */
export function differenceLine({ setting, fromBill }: Difference): string {
  const whose = fromBill
    ? 'From the show bill. Your organization’s default setting: '
    : 'Different from your organization’s default settings: ';
  return `${whose}${setting}${/[.!?…]”?$/.test(setting) ? '' : '.'}`;
}

/** What a step says over its fields: how many differ, or that none does. */
export function differencesLine(organization: string, count: number): string {
  if (count === 0) return `Everything here is the same as ${organization}’s settings.`;
  return count === 1
    ? `1 setting here is different from ${organization}’s. It is highlighted, with the organization’s own under it.`
    : `${count} settings here are different from ${organization}’s. Each is highlighted, with the organization’s own under it.`;
}

/** The same of a show's divisions, or of its events: how many are `off` the organization's
 *  lists, and how many of its divisions have other `ages`. */
export function listsLine(
  organization: string,
  axis: 'division' | 'event',
  { off, ages }: { off: number; ages: number },
): string {
  const count = (n: number) => `${n} ${axis}${n === 1 ? '' : 's'}`;
  if (off === 0 && ages === 0)
    // The owner's own words (2026-12-30), for the one list on screen.
    return `The ${axis === 'division' ? 'Divisions' : 'Events'} below are defaults you set in this Organization’s settings.`;
  const said = [
    off > 0 && `${count(off)} here ${off === 1 ? 'is' : 'are'} not on ${organization}’s list`,
    ages > 0 && `the rider ages of ${count(ages)} are different from ${off > 0 ? 'its' : `${organization}’s`}`,
  ].filter((part): part is string => Boolean(part));
  const line = said.join(', and ');
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}. Each says so.`;
}

/** Marks a field that holds something other than `its`. `said` is what the bill said, if
 *  it did. */
function marked<T>(now: T, its: T, said: T | undefined, words: (its: T) => string): Difference | undefined {
  return now === its ? undefined : { setting: words(its), fromBill: said !== undefined && said === now };
}

/** A tick-box's two answers in words. */
const either = (on: string, off: string) => (value: boolean) => (value ? on : off);
const required = either('required', 'not required');
const atTheDesk = either('checked at the desk', 'not checked at the desk');
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const text = (value: string | null | undefined) => (value ?? '').trim();
/** Notes as they were written, on one line and cut short. */
function quote(value: string): string {
  const line = value.replace(/\s+/g, ' ').trim();
  return `“${line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line}”`;
}

// ── Basics & Staff, and New Show's first step ────────────────────────────────

/** What Step 1 asks that an organization may have answered. */
export type StepOneFields = {
  association_ids: string[];
  start_date: string;
  end_date: string;
  entry_deadline: string;
  self_entry_closes: SelfEntryCloses | '';
  self_entry_closes_on: string;
  public_notes?: string;
};
export type StepOneField = 'association_ids' | 'entry_deadline' | 'self_entry_closes' | 'public_notes';

/** An organization's answers to Step 1, as New Show has them before there is a show. */
type StepOneSettings = RegistrationDefaults & { association_ids?: string[]; public_notes?: string | null };

function closesWords(closes: SelfEntryCloses, on: string): string {
  if (closes === 'on_date') return on ? `until ${formatDeadline(on)}` : 'until a date';
  const label = SELF_ENTRY_OPTIONS.find((option) => option.value === closes)?.label ?? 'until the show starts';
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** The breed associations and clubs checked for a show, `now`, beside the ones its
 *  organization puts on shows for; `said` is what its bill named. `options` are the ones
 *  there are to check. */
export function associationsDifference(
  its: string[],
  now: string[],
  options: { id: string; code: string }[],
  said?: string[] | null,
): Difference | undefined {
  const inOrder = (ids: string[]) => options.filter((option) => ids.includes(option.id));
  const key = (ids: string[]) =>
    inOrder(ids)
      .map((option) => option.id)
      .join();
  // One that has not said has left it to each show.
  if (inOrder(its).length === 0) return undefined;
  return marked(key(now), key(its), said ? key(said) : undefined, () =>
    inWords(inOrder(its).map((option) => option.code)),
  );
}

/** Step 1. The days an organization counts back from are counted from the show's own
 *  first day, as it is on the form. `options` are the breed associations and clubs there
 *  are to check. */
export function stepOneDifferences(
  settings: StepOneSettings,
  now: StepOneFields,
  options: { id: string; code: string }[],
  bill: BillSays | null = null,
): Differences<StepOneField> {
  const answered = prefillRegistration(now, settings, { entry_deadline: false, self_entry: false });
  const window = (closes: string, on: string) => (closes === 'on_date' ? `${closes} ${on}` : closes);
  const notes = text(settings.public_notes);
  return {
    association_ids: associationsDifference(
      settings.association_ids ?? [],
      now.association_ids,
      options,
      bill?.association_ids,
    ),
    entry_deadline: answered.entry_deadline
      ? marked(now.entry_deadline, answered.entry_deadline, bill?.entry_deadline, (day) => {
          const before = settings.entry_deadline_days_before;
          return `${formatDeadline(day)}, ${before ? `${days(before)} before the first day` : 'the first day'}`;
        })
      : undefined,
    self_entry_closes: answered.self_entry_closes
      ? marked(
          window(now.self_entry_closes, now.self_entry_closes_on),
          window(answered.self_entry_closes, answered.self_entry_closes_on),
          undefined,
          () => closesWords(settings.self_entry_closes!, answered.self_entry_closes_on),
        )
      : undefined,
    public_notes:
      notes && now.public_notes !== undefined
        ? marked(text(now.public_notes), notes, bill?.public_notes ? text(bill.public_notes) : undefined, quote)
        : undefined,
  };
}

/** Online payments: the organization's own switch, and what the show answers. Following it
 *  is never different; `on` is a show turned on by itself (`OnlinePaymentsCard`). */
export function onlinePaymentsDifference(
  itsOn: boolean,
  choice: 'organization' | 'off' | 'on',
): Difference | undefined {
  const now = choice === 'organization' ? itsOn : choice === 'on';
  return marked(now, itsOn, undefined, either('exhibitors can pay online', 'exhibitors pay the show office'));
}

// ── Lodging & Boarding ───────────────────────────────────────────────────────

export type LodgingFields = {
  shavings_ban_outside: boolean;
  stall_per_horse_required: boolean;
  stall_inspection_required: boolean;
  /** Undefined while what is typed is no amount. */
  stall_inspection_fee_cents: number | null | undefined;
  stall_groups_enabled: boolean;
};
/** The inspection and its fee are one. */
export type LodgingField = Exclude<keyof LodgingFields, 'stall_inspection_fee_cents'>;

export function lodgingDifferences(
  { settings, bill }: OrganizationSettings,
  now: LodgingFields,
): Differences<LodgingField> {
  const inspection = (on: boolean, fee: number | null | undefined) => (on ? `on ${fee ?? 0}` : 'off');
  return {
    shavings_ban_outside: marked(
      now.shavings_ban_outside,
      settings.shavings_ban_outside,
      bill?.shavings_ban_outside,
      either('outside shavings are banned', 'outside shavings are allowed'),
    ),
    stall_per_horse_required: marked(
      now.stall_per_horse_required,
      settings.stall_per_horse_required,
      undefined,
      required,
    ),
    stall_inspection_required: marked(
      inspection(now.stall_inspection_required, now.stall_inspection_fee_cents),
      inspection(settings.stall_inspection_required, settings.stall_inspection_fee_cents),
      undefined,
      () => {
        if (!settings.stall_inspection_required) return 'not required';
        const fee = settings.stall_inspection_fee_cents;
        return `required, ${fee ? `with a ${money(fee)} fee` : 'with no fee'}`;
      },
    ),
    stall_groups_enabled: marked(
      now.stall_groups_enabled,
      settings.stall_groups_enabled,
      undefined,
      either('exhibitors can form groups', 'no groups'),
    ),
  };
}

// ── Paperwork Requirements ───────────────────────────────────────────────────

export type PaperworkFields = Pick<
  ShowSettings,
  | 'requires_coggins'
  | 'requires_health_certificate'
  | 'health_certificate_valid_days'
  | 'requires_vaccination'
  | 'vaccination_valid_days'
  | 'vaccination_notes'
  | 'requires_physical_document_check'
  | 'requires_horse_age_check'
  | 'requires_class_eligibility_check'
>;
export type PaperworkField = keyof PaperworkFields;

/** How long a paper is good for, and which shots, are asked only once the show requires
 *  it: they differ from an organization's that requires it too. */
export function paperworkDifferences(
  { settings, bill }: OrganizationSettings,
  now: PaperworkFields,
): Differences<PaperworkField> {
  const both = (name: 'requires_health_certificate' | 'requires_vaccination') => now[name] && settings[name];
  const anyRequired = now.requires_coggins || now.requires_health_certificate || now.requires_vaccination;
  const paper = (name: 'requires_coggins' | 'requires_health_certificate' | 'requires_vaccination') =>
    marked(now[name], settings[name], bill?.[name], required);
  return {
    requires_coggins: paper('requires_coggins'),
    requires_health_certificate: paper('requires_health_certificate'),
    health_certificate_valid_days: both('requires_health_certificate')
      ? marked(
          now.health_certificate_valid_days,
          settings.health_certificate_valid_days,
          bill?.health_certificate_valid_days,
          days,
        )
      : undefined,
    requires_vaccination: paper('requires_vaccination'),
    vaccination_valid_days: both('requires_vaccination')
      ? marked(now.vaccination_valid_days, settings.vaccination_valid_days, undefined, days)
      : undefined,
    vaccination_notes: both('requires_vaccination')
      ? marked(
          text(now.vaccination_notes),
          text(settings.vaccination_notes),
          bill?.vaccination_notes ? text(bill.vaccination_notes) : undefined,
          (its) => (its ? quote(its) : 'nothing said'),
        )
      : undefined,
    requires_horse_age_check: marked(
      now.requires_horse_age_check,
      settings.requires_horse_age_check,
      undefined,
      atTheDesk,
    ),
    requires_physical_document_check: anyRequired
      ? marked(
          now.requires_physical_document_check,
          settings.requires_physical_document_check,
          undefined,
          either('shown in person', 'the upload is enough'),
        )
      : undefined,
    requires_class_eligibility_check: marked(
      now.requires_class_eligibility_check,
      settings.requires_class_eligibility_check,
      undefined,
      atTheDesk,
    ),
  };
}

// ── Show Rules: Judging & Results ────────────────────────────────────────────

export type JudgingFields = {
  /** Undefined while what is typed is no number of places. */
  places_required: number | null | undefined;
  ties_must_be_broken: boolean;
};
export type JudgingField = keyof JudgingFields;

export function judgingDifferences({ settings }: OrganizationSettings, now: JudgingFields): Differences<JudgingField> {
  return {
    places_required: marked<number | null | undefined>(
      now.places_required,
      settings.places_required,
      undefined,
      (its) => (its == null ? 'no places are required' : `each judge places at least ${its}`),
    ),
    ties_must_be_broken: marked(
      now.ties_must_be_broken,
      settings.ties_must_be_broken,
      undefined,
      either('ties must be broken', 'a tie may stand'),
    ),
  };
}

// ── Show Rules: Entry Requirements ───────────────────────────────────────────

export type EntryFields = {
  requires_membership_card_check: boolean;
  requires_registration_papers_check: boolean;
  divisions: ({ id: string; requires_relationship_to_owner: boolean; attestation_text: string | null } & Ages &
    AgeRule)[];
};
/** What is asked of one division: how a rider's age is counted, the rider's relationship
 *  to the owner, and the statement to sign. */
export type DivisionAsk = 'counted' | 'relationship' | 'statement';
export type EntryField =
  | 'requires_membership_card_check'
  | 'requires_registration_papers_check'
  | `${string}|${DivisionAsk}`;

/** The key of what one division asks for, among the differences. */
export const askKey = (divisionId: string, ask: DivisionAsk): EntryField => `${divisionId}|${ask}`;

export function entryDifferences(
  { settings, divisions }: OrganizationSettings,
  now: EntryFields,
): Differences<EntryField> {
  const out: Differences<EntryField> = {
    requires_membership_card_check: marked(
      now.requires_membership_card_check,
      settings.requires_membership_card_check,
      undefined,
      atTheDesk,
    ),
    requires_registration_papers_check: marked(
      now.requires_registration_papers_check,
      settings.requires_registration_papers_check,
      undefined,
      atTheDesk,
    ),
  };
  for (const division of now.divisions) {
    const its = divisions[division.id];
    if (!its) continue;
    // Counted some way only where there are ages to count.
    if (hasAges(division) && hasAges(its))
      out[askKey(division.id, 'counted')] = marked(
        ageCountedWords(division),
        ageCountedWords(its),
        undefined,
        (words) => words,
      );
    out[askKey(division.id, 'relationship')] = marked(
      division.requires_relationship_to_owner,
      its.requires_relationship_to_owner,
      undefined,
      either('asked for', 'not asked for'),
    );
    out[askKey(division.id, 'statement')] = marked(
      text(division.attestation_text),
      text(its.attestation_text),
      undefined,
      (statement) => (statement ? quote(statement) : 'no statement'),
    );
  }
  return out;
}

// ── Show Rules: Horses & Riders ──────────────────────────────────────────────

/** The key of one number, among the differences. */
export type LimitKey = `${RuleName}|${string}|${string}`;
export type HorsesField =
  | 'back_number_per'
  | Exclude<keyof HorsesRiders, `${RuleName}_each` | `${RuleName}_count` | 'limits'>
  | LimitKey;

const RULES: RuleName[] = ['horses_per_rider', 'riders_per_horse'];

/** What one number covers: "3 per division". */
const PER: Record<Exclude<RuleMode, 'none'>, string> = {
  division: 'per division',
  discipline: 'per event',
  division_discipline: 'per division in each event',
  show: 'for the whole show',
};

/** A rule as it is answered: "no rule", "3 per division", "a number for each division". */
function ruleWords(rules: HorsesRiders, rule: RuleName): string {
  const mode = rules[rule];
  if (mode === 'none') return 'no rule';
  if (rules[`${rule}_each` as const] && mode !== 'show')
    return {
      division: 'a different number for each division',
      discipline: 'a different number for each event',
      division_discipline: 'a different number for each division in each event',
    }[mode];
  return `${rules[`${rule}_count` as const] ?? 'no number'} ${PER[mode]}`;
}

/** Whether a rule has a number for each division, event or pair, and so a list of them. */
const eachOf = (rules: HorsesRiders, rule: RuleName): Exclude<RuleMode, 'none'> | null =>
  rules[`${rule}_each` as const] && rules[rule] !== 'none' && rules[rule] !== 'show' ? rules[rule] : null;

/** The key of a rule's number for one division, event or pair. */
export const limitKey = (rule: RuleName, divisionId: string | null, disciplineId: string | null): LimitKey =>
  `${rule}|${divisionId ?? ''}|${disciplineId ?? ''}`;

/** Every number set, by its key. */
const numbersOf = (rules: HorsesRiders) =>
  new Map(rules.limits.map((l) => [limitKey(l.rule, l.division_id, l.discipline_id), l.max_count]));

/** A conflict the same way round whatever order its divisions and events were picked in. */
function conflictKey(c: ClassConflict): string {
  const side = (divisions: string[], events: string[]) => [[...divisions].sort(), [...events].sort()];
  return JSON.stringify([
    c.applies_to,
    side(c.a_division_ids, c.a_discipline_ids),
    c.b_every_other || side(c.b_division_ids, c.b_discipline_ids),
  ]);
}

/** `inPlain` says a conflict in a sentence, with the show's names for its divisions and
 *  events (`conflictLine`). `boxes` are the keys of the numbers on the screen where a
 *  rule has a number for each. */
export function horsesDifferences(
  { settings, horses_riders: its, not_listed }: OrganizationSettings,
  now: HorsesRiders & { back_number_per: BackNumberPer },
  inPlain: (conflict: ClassConflict) => string,
  boxes: (rule: RuleName, mode: Exclude<RuleMode, 'none'>) => LimitKey[],
): Differences<HorsesField> {
  const most = (n: number | null) => (n == null ? 'no limit' : `${n}`);
  const out: Differences<HorsesField> = {
    back_number_per: marked(now.back_number_per, settings.back_number_per, undefined, (per) =>
      BACK_NUMBER_LABELS[per].toLowerCase(),
    ),
    horse_more_than_once: marked(
      now.horse_more_than_once,
      its.horse_more_than_once,
      undefined,
      either('a horse may go more than once in some classes', 'one horse per class in every class'),
    ),
    classes_per_horse_day: marked(now.classes_per_horse_day, its.classes_per_horse_day, undefined, most),
    classes_per_horse_show: marked(now.classes_per_horse_show, its.classes_per_horse_show, undefined, most),
    conflicts: marked(
      now.conflicts.map(conflictKey).sort().join(),
      its.conflicts.map(conflictKey).sort().join(),
      undefined,
      () => {
        if (its.conflicts.length === 0) return 'none';
        const rules = its.conflicts.map(inPlain).join('; ');
        return its.conflicts.length === 1 ? rules : `${its.conflicts.length} rules. ${rules}`;
      },
    ),
  };
  const [here, theirs] = [numbersOf(now), numbersOf(its)];
  const off = new Set([...(not_listed.divisions ?? []), ...(not_listed.disciplines ?? [])]);
  for (const rule of RULES) {
    out[rule] = marked(ruleWords(now, rule), ruleWords(its, rule), undefined, (words) => words);
    // Both with a number for each: which of the numbers are not its.
    const mode = eachOf(now, rule);
    if (!mode || eachOf(its, rule) !== mode) continue;
    for (const key of boxes(rule, mode)) {
      const [, division, event] = key.split('|');
      // It has no number for what is not on its lists.
      if (off.has(division) || off.has(event)) continue;
      out[key] = marked(here.get(key), theirs.get(key), undefined, (n) => (n == null ? 'no number' : `${n}`));
    }
  }
  return out;
}

// ── Divisions & Events ───────────────────────────────────────────────────────

/** The ages of each of the show's divisions that differ, by its id. */
export function ageDifferences(
  { divisions, bill }: OrganizationSettings,
  now: ({ id: string } & Ages)[],
): Differences<string> {
  const key = ({ age_min, age_max }: Ages) => `${age_min ?? ''}-${age_max ?? ''}`;
  return Object.fromEntries(
    now.flatMap((division) => {
      const its = divisions[division.id];
      const said = bill?.division_ages?.[division.id];
      const difference =
        its &&
        marked(key(division), key(its), said && key(said), () => ageText(its.age_min, its.age_max) ?? 'no rider ages');
      return difference ? [[division.id, difference]] : [];
    }),
  );
}

/** What of a show's divisions and events is not the organization's: the ones on neither
 *  list, each division whose ages differ, and how many of each list that is. A division
 *  whose `ages` are null is not compared on them. */
export function listDifferences(
  organization: OrganizationSettings | null | undefined,
  lists: { divisions: { id: string; ages: Ages | null }[]; events: { id: string }[] },
): { offList: Set<string>; ages: Differences<string>; count: { division: number; event: number } } {
  if (!organization) return { offList: new Set(), ages: {}, count: { division: 0, event: 0 } };
  const { divisions, disciplines } = organization.not_listed;
  const offList = new Set([...(divisions ?? []), ...(disciplines ?? [])]);
  const ages = ageDifferences(
    organization,
    lists.divisions.flatMap(({ id, ages: its }) => (its ? [{ id, ...its }] : [])),
  );
  return {
    offList,
    ages,
    count: {
      division: lists.divisions.filter((d) => offList.has(d.id) || ages[d.id]).length,
      event: lists.events.filter((e) => offList.has(e.id)).length,
    },
  };
}

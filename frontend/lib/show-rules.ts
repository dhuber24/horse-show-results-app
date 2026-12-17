/**
 * Show Rules (migration 225): the rules GaitDesk applies at a show, each one
 * the show organizer's choice. Nothing here comes from an association's rule
 * book: a rule left off is managed outside GaitDesk, by the show office.
 *
 * An organization sets them once, on its Show Rules page (`/admin/show-rules`),
 * and every new show starts from a copy: changing the organization's rules
 * changes no show that exists. Each show's Show Rules setup step edits its own
 * copy. The per-division and per-event rules point at the organization's own
 * division and event lists, kept on a page of their own (`/admin/divisions-events`).
 *
 * Three kinds, a tab each, on both pages:
 *
 * - **Horses & Riders**: horses per rider, riders per horse, a horse more than
 *   once in a class, and who a back number belongs to (`lib/horse-rider-rules.ts`).
 * - **Entry Requirements**: what an entry in each division needs, and whether the
 *   desk checks membership cards and registration papers. These flag; they never
 *   turn an entry away -- except a division's rider ages, which refuse, counted
 *   the way each division says (`AGE_BASES`, `backend/division_ages.py`): on a
 *   date the organizer picks, which may be in the year before the show.
 * - **Judging & Results**: places required before a class is posted, and
 *   whether ties must be broken.
 */
import type { BackNumberPer } from '@/lib/back-numbers';
import type { ClassConflict, RuleMode, RuleName } from '@/lib/horse-rider-rules';
import { allowedStatuses, type RiderStatus } from '@/lib/rider-status';

/** What every rule reads when it is not set. */
export const OFF = 'Off — managed outside GaitDesk';

/** The most places a show may require (`JudgingIn.places_required`). */
export const MAX_PLACES_REQUIRED = 20;

/** The longest signed statement the backend takes (`MAX_STATEMENT`). */
export const MAX_STATEMENT_LENGTH = 4000;

/** How a division counts a rider's age against its ages (`divisions.age_as_of`,
 *  migration 225), in the order the page offers them. Named for what each does,
 *  not for any association that uses it. */
export const AGE_BASES = ['date', 'calendar_year', 'show_day'] as const;
export type AgeBasis = (typeof AGE_BASES)[number];
export const DEFAULT_AGE_BASIS: AgeBasis = 'date';

/** Each way of counting, as the page offers it. */
export const AGE_BASIS_LABELS: Record<AgeBasis, string> = {
  date: 'Age on a date you choose',
  calendar_year: "Age they turn during the show's year",
  show_day: "Age on the show's first day",
};

/** What the date picker beside `date` asks. */
export const AGE_DATE_PROMPT = "Choose the date GaitDesk uses to determine the rider's age at the time of the event";

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** How one division counts a rider's age. For `date`, the day is a month and
 *  day of the show's year -- or of the year before it, with `year_before` --
 *  so an organization's choice carries to each show in its own year. */
export type AgeRule = {
  age_as_of: AgeBasis;
  age_date_month: number;
  age_date_day: number;
  age_date_year_before: boolean;
};

/** A `date` rule's day in words: "December 1 of the year before the show". */
export function ageDateWords(rule: Omit<AgeRule, 'age_as_of'>): string {
  const day = `${MONTHS[rule.age_date_month - 1] ?? ''} ${rule.age_date_day}`;
  return rule.age_date_year_before ? `${day} of the year before the show` : day;
}

/** A rule in a few words, for a folded summary. */
export function ageCountedWords(rule: AgeRule): string {
  if (rule.age_as_of === 'calendar_year') return 'counted by the age turned that year';
  if (rule.age_as_of === 'show_day') return "counted on the show's first day";
  return `counted on ${ageDateWords(rule)}`;
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A `date` rule's day as the picker shows it for a show in `showYear`:
 *  "2026-12-01". A February 29 is the 28th in a year without one. */
export function ageDateValue(rule: Omit<AgeRule, 'age_as_of'>, showYear: number): string {
  const year = rule.age_date_year_before ? showYear - 1 : showYear;
  const day = Math.min(rule.age_date_day, daysIn(year, rule.age_date_month));
  return `${year}-${pad(rule.age_date_month)}-${pad(day)}`;
}

/** What a picked day means for a show in `showYear`, or null for no day, or
 *  one outside that year and the year before it. */
export function ageDateFromValue(
  value: string,
  showYear: number,
): Pick<AgeRule, 'age_date_month' | 'age_date_day' | 'age_date_year_before'> | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year !== showYear && year !== showYear - 1) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null;
  return { age_date_month: month, age_date_day: day, age_date_year_before: year < showYear };
}

/** A picked day said in full: "December 1, 2026". */
export function longDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/** The show year an organization's date pickers are shown for: next year from
 *  July on, when the shows being planned are next year's. Each show reads the
 *  same day in its own year. */
export function exampleShowYear(today: Date): number {
  return today.getMonth() >= 6 ? today.getFullYear() + 1 : today.getFullYear();
}

/** What an entry in one division needs. */
export type DivisionRequirement = {
  id: string;
  name: string;
  /** The name with its riders' ages, "Jr. (11-13)" (migration 212). */
  label: string;
  /** The riders' ages, set with the division's name: wherever one is set, a
   *  requirement, counted as `age_as_of` says -- on the day `age_date_*` name,
   *  for `date`. */
  age_min: number | null;
  age_max: number | null;
} & AgeRule & {
    requires_relationship_to_owner: boolean;
    /** The words an exhibitor agrees to, or null for no statement. */
    attestation_text: string | null;
    /** The competition card an entry needs, in the organizer's words, or null. */
    required_card: string | null;
    /** The rider statuses that may enter (migration 229), or null for every
     *  one: a requirement that refuses, as the ages do. Optional for a frontend
     *  deployed ahead of the backend that sends it. */
    rider_statuses?: RiderStatus[] | null;
  };

/** The Entry Requirements tab: a show's (`GET /shows/{id}/entry-requirements`)
 *  or an organization's. */
export type EntryRequirements = {
  /** A show's first day (the show's tab only): the year its age dates are read in. */
  show_start_date?: string | null;
  requires_membership_card_check: boolean;
  requires_registration_papers_check: boolean;
  divisions: DivisionRequirement[];
};

/** The Judging & Results tab. */
export type Judging = {
  /** Null: off, a class is posted with however many places the judge gave. */
  places_required: number | null;
  ties_must_be_broken: boolean;
};

export type CompanyDivision = DivisionRequirement;

export type CompanyEvent = { id: string; name: string; default_score_type: string };

export type CompanyLimit = {
  rule: RuleName;
  division_id: string | null;
  discipline_id: string | null;
  max_count: number;
};

/** An organization's Show Rules and its two lists (`GET /my-company/{id}/show-rules`),
 *  all at once — what every save of a tab or a list answers with too. */
export type CompanyShowRules = {
  divisions: CompanyDivision[];
  disciplines: CompanyEvent[];
  horses_riders: {
    /** False until the organization first saves the tab. */
    answered: boolean;
    back_number_per: BackNumberPer;
    horses_per_rider: RuleMode;
    riders_per_horse: RuleMode;
    horses_per_rider_each: boolean;
    horses_per_rider_count: number | null;
    riders_per_horse_each: boolean;
    riders_per_horse_count: number | null;
    horse_more_than_once: boolean;
    limits: CompanyLimit[];
    /** The most classes one horse goes in (migration 228); null, no limit. */
    classes_per_horse_day: number | null;
    classes_per_horse_show: number | null;
    /** Classes that conflict, keyed to the organization's own lists. */
    conflicts: ClassConflict[];
  };
  entry_requirements: {
    requires_membership_card_check: boolean;
    requires_registration_papers_check: boolean;
  };
  judging: Judging;
  updated_at: string | null;
  updated_by_name: string | null;
};

/** The Show Rules tabs, in order, as `?tab=` names them: the organization's page
 *  and a show's step alike. The lists are a page (and a step) of their own. */
export const RULE_TABS = ['horses', 'entry', 'judging'] as const;
export type RuleTab = (typeof RULE_TABS)[number];

export const RULE_TAB_LABELS: Record<RuleTab, string> = {
  horses: 'Horses & Riders',
  entry: 'Entry Requirements',
  judging: 'Judging & Results',
};

/** The Divisions & Events page's tabs, one list each (`?tab=`). Here, not
 *  in the page's client component, because the server page reads them too. */
export const LIST_TABS = ['divisions', 'events'] as const;
export type ListTab = (typeof LIST_TABS)[number];
export const LIST_TAB_LABELS: Record<ListTab, string> = { divisions: 'Divisions', events: 'Events' };

/** A `?tab=` value, or the first tab. */
export function pickTab<T extends string>(tabs: readonly T[], value: string | null | undefined): T {
  return tabs.includes(value as T) ? (value as T) : tabs[0];
}

/** Judging & Results in a line. */
export function judgingSummary(judging: Judging): string {
  const places =
    judging.places_required == null
      ? 'No places required'
      : `${judging.places_required} place${judging.places_required === 1 ? '' : 's'} required before a class is posted`;
  return `${places}; ${judging.ties_must_be_broken ? 'ties must be broken' : 'ties may stand'}.`;
}

/** Whether a division has rider ages, and so turns away a rider outside them. */
export function hasAges(d: Pick<DivisionRequirement, 'age_min' | 'age_max'>): boolean {
  return d.age_min != null || d.age_max != null;
}

/** How the divisions with ages count them, in a line. */
export function agesSummary(divisions: (Pick<DivisionRequirement, 'age_min' | 'age_max'> & AgeRule)[]): string {
  const aged = divisions.filter(hasAges);
  if (aged.length === 0) return 'No division has rider ages';
  const counted = new Set(aged.map(ageCountedWords)).size === 1 ? ageCountedWords(aged[0]) : 'counted different ways';
  const which =
    aged.length === divisions.length
      ? `${aged.length === 1 ? 'The division has' : 'Every division has'}`
      : `${aged.length} of ${divisions.length} divisions ${aged.length === 1 ? 'has' : 'have'}`;
  return `${which} rider ages, ${counted}`;
}

/** Which divisions let in only some rider statuses, in a line. */
export function statusesSummary(divisions: Pick<DivisionRequirement, 'rider_statuses'>[]): string {
  const limited = divisions.filter((d) => allowedStatuses(d.rider_statuses));
  if (limited.length === 0) return 'Every division is open to every rider status';
  if (limited.length === divisions.length)
    return `${limited.length === 1 ? 'The division lets' : 'Every division lets'} in only some rider statuses`;
  return `${limited.length} of ${divisions.length} divisions ${limited.length === 1 ? 'lets' : 'let'} in only some rider statuses`;
}

/** The parts of a division's requirements that are on, as words. */
export function requirementParts(
  d: Pick<DivisionRequirement, 'requires_relationship_to_owner' | 'attestation_text' | 'required_card'>,
): string[] {
  return [
    d.requires_relationship_to_owner && 'relationship to owner',
    d.attestation_text && 'a signed statement',
    d.required_card && `a ${d.required_card} card`,
  ].filter((part): part is string => Boolean(part));
}

/** Entry Requirements in a line. */
export function entryRequirementsSummary(req: EntryRequirements): string {
  const set = req.divisions.filter(
    (d) => requirementParts(d).length > 0 || allowedStatuses(d.rider_statuses) !== null,
  ).length;
  const checks = [
    req.requires_membership_card_check && 'membership cards',
    req.requires_registration_papers_check && 'registration papers',
  ].filter(Boolean);
  const divisions =
    set === 0 ? 'No division asks for anything' : `${set} division${set === 1 ? ' asks' : 's ask'} for something`;
  return `${divisions}; ${checks.length > 0 ? `the desk checks ${checks.join(' and ')}` : 'the desk checks no cards or papers'}.`;
}

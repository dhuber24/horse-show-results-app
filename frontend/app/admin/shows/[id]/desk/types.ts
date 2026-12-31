/**
 * Shapes for `GET /shows/{id}/desk` — see `backend/routers/show_desk.py`.
 *
 * The desk reads everything in one payload because it is worked at a counter
 * with a queue behind it: clicking down the roster must not fire five requests
 * per exhibitor.
 */
import type { StallCheck } from '@/lib/stall-periods';
import type { TeamMember } from '@/lib/teams';
import type { ClassRequirements } from '@/lib/relationship-options';
import type { DeskAgeRule } from '@/lib/division-ages';
import type { ClubPointsSetup, RiderClubs } from '@/lib/clubs';
import type { HorseTie } from '@/lib/horse-relationships';
import type { VerificationCheck } from './CheckRow';
import type { ShowLevelAnswer } from '@/lib/levels';
import type { Bill, BillFuturityLine } from '@/lib/my-shows';
import { formatMoney } from '@/lib/financials';
import { signupIsOpen } from '@/lib/show-signup';
import {
  numbersEachHorse,
  sameHorseNumber,
  type BackNumberPer,
  type HorseNumberSlot,
} from '@/lib/back-numbers';

export type HealthStatus = 'valid' | 'missing' | 'undated' | 'expired';

/** Whether anyone at this show has physically looked at the paper.
 *
 *  Separate from the health status because they answer different questions and
 *  can disagree in both directions. The documents on file say whether the date
 *  is still good; only a person at the counter says whether the paper is
 *  genuine, present, and describes *this* horse. */
export interface HealthInspection {
  status: 'unverified' | 'verified' | 'stale';
  verification_id: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  /** The expiry staff read off the paper, where one was recorded. The desk no
   *  longer asks — the inspection itself is what clears the flag. */
  attested_expiry: string | null;
  note: string | null;
}

/** One required health document: what the file says, and what the office saw.
 *  `status` is derived from the documents on file and judged against the show's
 *  last day — it clears itself when a current document is uploaded. Only the
 *  documents this show actually requires appear. */
export interface HorseHealthCheck {
  code: 'COGGINS' | 'VACCINATION' | 'HEALTH_CERTIFICATE';
  label: string;
  status: HealthStatus;
  message: string;
  expiry_date: string | null;
  /** True when this reads `valid` because the office inspected paper rather
   *  than because a document is uploaded. Never let a screen imply the app
   *  holds a scan it has never been shown. */
  attested: boolean;
  /** The show office's own words on what it requires — vaccinations only. */
  notes: string | null;
  inspection?: HealthInspection;
}

/** A class on an eligibility check: `added` since it was last signed off. */
export interface EligibilityClass {
  class_id: string;
  class_number: string;
  class_name: string;
  added: boolean;
}

/** Whether the office has confirmed that this exhibitor and this horse are
 *  eligible for the classes they entered together (migration 252). `stale` is a
 *  class entered since. */
export interface ClassEligibility {
  status: 'unverified' | 'verified' | 'stale';
  classes: EligibilityClass[];
  verification_id: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  note: string | null;
}

export interface DeskHorse {
  horse_id: string;
  horse_name: string;
  barn_name: string | null;
  /** Whether this exhibitor owns it, co-owns it or rides it (migration 246).
   *  Shown, never a check. Null where their details are not the office's. */
  tie?: HorseTie | null;
  /** The horse's own back number, at a show that numbers horses (migration
   *  161), or this exhibitor's on it at one that numbers pairs (migration
   *  178), and the one asked for. Null at a show that numbers exhibitors. */
  back_number?: number | null;
  preferred_back_number?: number | null;
  /** Null where the show does not check foaling dates (migration 160). */
  age_check: VerificationCheck | null;
  registrations: VerificationCheck[];
  health?: HorseHealthCheck[];
  /** Null where the show does not check it, and with every class scratched. */
  class_eligibility?: ClassEligibility | null;
}

/** One waiver and whether this exhibitor has signed it. Not a
 *  `VerificationCheck`: there is no value to hold a signature against, so
 *  nothing here can go stale the way a registration number can. */
export interface WaiverCheck {
  waiver_id: string;
  title: string;
  is_required: boolean;
  /** Set on a futurity's release, which the desk records with one "signed
   *  release on file" tick rather than a transcribed name. */
  futurity_id: string | null;
  status: 'signed' | 'unsigned';
  signed_name: string | null;
  signed_at: string | null;
  on_paper: boolean;
  signed_by_guardian: boolean;
  guardian_relationship: string | null;
  recorded_by_name: string | null;
}

/** Read off the exhibitor profile, never copied per show. */
export interface EmergencyContact {
  status: 'on_file' | 'missing';
  name: string | null;
  phone: string | null;
}

/** How the office reaches this exhibitor away from the counter. Read off their
 *  profile, never copied per show — the same call the emergency contact makes.
 *  Nothing here is a check and none of it counts as paperwork outstanding. */
export interface ExhibitorContact {
  /** The account's address where there is an account, otherwise the one the
   *  office wrote down (migration 140). */
  email: string | null;
  /** Which of the two `email` came from — "the address they sign in with" and
   *  "the address on their entry blank" are different promises about whether a
   *  message actually arrives. */
  email_source: 'account' | 'office' | null;
  /** Set only when the office recorded a *different* address from the
   *  account's. Either the better one or a typo, and both are worth seeing. */
  office_email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  /** A youth exhibitor is reached through their guardian — who you ring first,
   *  as against the emergency contact, who you ring if something happens. */
  guardian_name: string | null;
  guardian_phone: string | null;
  /** "2012-04-03", as this show holds it. Not a way to reach anybody, so not
   *  in `has_any`: here because the Contact form is where the office types it
   *  in, for a division's rider ages to be checked against. */
  date_of_birth?: string | null;
  has_any: boolean;
}

export interface DeskClass {
  id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  status: string;
  score_type: string;
  entry_fee_cents: number;
  /** How that is charged (migration 259); every entry pays it unless it says. */
  entry_fee_unit?: string;
  /** The office made it free (migration 166): nothing is owed on an entry. */
  is_free?: boolean;
  discipline_name: string | null;
  division_name: string | null;
  /** What the class's division asks of an entry (Show Rules, Entry
   *  Requirements, migration 225); null when it asks nothing. Optional for a
   *  frontend deployed ahead of the backend that sends it. */
  requirements?: ClassRequirements;
  /** The division's rider ages and the day they are counted on here
   *  (`lib/division-ages.ts`); null for a division without ages. */
  age_rule?: DeskAgeRule | null;
  entry_count: number;
  /** Ridden by a team of this many riders (migration 192); null for one. */
  team_size?: number | null;
  /** The show lets a horse into this class more than once, under different
   *  riders (migration 213). */
  horse_more_than_once?: boolean;
}

export interface DeskSidePot {
  id: string;
  name: string;
  /** The buy-in. Not the class fee, and must not be labelled as one. */
  entry_fee_cents: number;
  status: string;
  entry_count: number;
  /** The classes this pot bundles. Entering one of them means buying in, so
   *  the entry form reads this to ask for the buy-in on the classes that
   *  oblige it. `?? []` at every use: a frontend deployed ahead of the backend
   *  that adds the field should ask for nothing rather than break the desk. */
  class_ids?: string[];
  /** Paid on time and bought into run by run on the pot's own screen
   *  (migration 205): never a condition of entering its classes. */
  per_run?: boolean;
}

export interface DeskEntry {
  entry_id: string;
  class_id: string;
  class_number: string | null;
  class_name: string | null;
  class_date: string | null;
  horse_id: string | null;
  horse_name: string | null;
  barn_name: string | null;
  owner_name: string | null;
  sire_name: string | null;
  dam_name: string | null;
  is_disqualified: boolean;
  /** The rest of the team, in a team class (migration 192). `?? []` at every
   *  use, for a desk payload from before the field. */
  team_members?: TeamMember[];
  /** Riders still to be named on it — a flag, never a refusal. */
  team_short?: number;
  /** Riders on this team who also ride on another team in the class — only
   *  possible in a timed or pattern class, which runs one team at a time. */
  team_overlaps?: DeskTeamOverlap[];
  /** The club the entrant rides for on this team, where not their primary. */
  entrant_club_id?: string | null;
  /** The pots paid on time this run is bought into (migration 205); removing
   *  the entry takes those buy-ins with it. */
  run_side_pot_ids?: string[];
}

export interface DeskTeamOverlap {
  exhibitor_id: string;
  exhibitor_name: string;
  /** The other team's entry, and who entered it. */
  entry_id: string;
  entrant_name: string;
  /** The rider entered that other team themselves. */
  own_entry: boolean;
}

/** A team somebody else entered with this exhibitor on it (migration 192). The
 *  entry and its fee are the other rider's; this is how their row says so. */
export interface DeskTeamRide {
  entry_id: string;
  class_id: string;
  class_number: string | null;
  class_name: string | null;
  class_date: string | null;
  entrant_id: string;
  entrant_name: string;
  /** The horse this exhibitor rides on the team — null for the team's horse. */
  horse_name: string | null;
  team_horse_name: string | null;
}

export interface DeskExhibitor {
  exhibitor_id: string;
  exhibitor_name: string;
  /** NULL until they have a `show_entries` row. A back number and a side pot
   *  entry both hang off that row, which is why the desk creates one first. */
  show_entry_id: string | null;
  /** The exhibitor's number — or, at a show that numbers horses, the lowest of
   *  their horses' numbers. `back_numbers` is every one they wear. */
  back_number: number | null;
  back_numbers?: number[];
  /** What the exhibitor asked for at registration (migration 104). Shown only
   *  when it differs from `back_number` — a granted request needs no comment,
   *  an overridden one is worth staff seeing before somebody asks at the desk. */
  preferred_back_number: number | null;
  signed_up: boolean;
  /** Set when the registration was called off (migration 126) — by the
   *  exhibitor while registration was open, or by staff at any time. They
   *  stay on the roster because their payments do, and a cancelled exhibitor
   *  nobody can find on the desk is one nobody can refund. */
  cancelled_at: string | null;
  /** Checked out at the desk (migration 200): when, and by whom. A record the
   *  desk shows, never a gate. */
  checked_out_at?: string | null;
  checked_out_by_name?: string | null;
  /** What they asked for when it comes to stabling — "put me next to the Smith
   *  barn" (migration 128). Its own field rather than a sentence inside the
   *  general notes, because whoever draws the stall chart reads every one of
   *  these together and nothing else. */
  stall_request: string | null;
  /** Their stalls against the horses they show (migration 194): a horse on a
   *  day none of their horse stalls covers, a tack stall short of horses.
   *  Flags for the office; often somebody else is paying for the stall.
   *  Optional for a payload from before it. */
  stall_checks?: StallCheck[];
  arrival_date: string | null;
  departure_date: string | null;
  entries: DeskEntry[];
  /** Teams somebody else entered with this exhibitor on them (migration 192). */
  team_rides?: DeskTeamRide[];
  /** Their saddle club(s) here (migration 193); null where the show keeps no
   *  club standings. */
  clubs?: RiderClubs | null;
  side_pot_ids: string[];
  memberships: VerificationCheck[];
  /** What they and their horses reported about Levels for this show
   *  (migration 240). Reference, never a check. Optional for a frontend
   *  deployed ahead of the backend that sends it. */
  levels?: ShowLevelAnswer[];
  horses: DeskHorse[];
  waivers: WaiverCheck[];
  emergency_contact: EmergencyContact;
  /** Their email, phone and address, for reaching them away from the counter.
   *  Show-office tier by virtue of the endpoint — the desk is ADMIN /
   *  SHOW_MANAGER / SHOW_SECRETARY, and no scribe or gate steward screen
   *  reads this payload. */
  contact: ExhibitorContact;
  /** False for somebody with an account who is on this roster without having
   *  registered for this show, even if they registered for the organization's
   *  others. Everything above reads as not given, and the panel says why
   *  (`backend/exhibitor_reach.py`). Read it
   *  through `detailsHidden`, for a payload from before it. */
  details_shared?: boolean;
  paperwork_outstanding: number;
  billed_cents: number;
  net_paid_cents: number;
  /** Positive means they owe the show; negative means they have overpaid. */
  balance_cents: number;
  /** The itemised bill behind `billed_cents` — the same one Financials shows.
   *  The Classes section quotes it rather than adding up `entry_fee_cents`,
   *  which reads $0 for every futurity class. */
  bill: Bill | null;
  /** Payment rows on the account, refunds included. Any at all and the
   *  registration can be cancelled but not removed — removing it would delete
   *  the record of money that moved. */
  payment_count: number;
}

export interface DeskTotals {
  exhibitors: number;
  entries: number;
  classes: number;
  no_back_number: number;
  no_entries: number;
  paperwork_outstanding: number;
  health_alerts: number;
  waivers_outstanding: number;
  contacts_missing: number;
}

export interface Desk {
  show_id: string;
  show_name: string;
  show_status: string;
  /** Somebody not signed up yet still can, online (`self_entry.signup_open`).
   *  Read through `onlineSignup`. */
  signup_open?: boolean;
  /** The breed association the show runs under, the first of several; null at
   *  an Open show. */
  breed_association_code: string | null;
  /** Saddle-club high point setup (migration 193). */
  club_points?: ClubPointsSetup | null;
  /** Who a back number belongs to here (migrations 161, 178). Unset reads as
   *  `exhibitor`, through `numbersHorses`, for a payload from before it. */
  back_number_per?: BackNumberPer;
  /** Whether this show asks for the health originals at the counter
   *  (migration 138). The health rows are listed either way — the office may
   *  still record a paper it was handed — but when false the sign-off is
   *  optional and is not in `paperwork_outstanding`. */
  requires_physical_document_check: boolean;
  /** Which card and papers sign-offs this show's office does (migration 160).
   *  False and that check is not on the desk at all — no row, no count — so an
   *  empty list reads "not checked at this show" only when the flag says so.
   *  `?? true` at every use: a desk payload cached from before the columns
   *  should draw every check, as it did then. */
  requires_membership_card_check?: boolean;
  requires_horse_age_check?: boolean;
  requires_registration_papers_check?: boolean;
  /** The show inspects stalls before checkout, and what the checkout box
   *  charges for it — null for no fee (migration 209). */
  stall_inspection_required?: boolean;
  stall_inspection_fee_cents?: number | null;
  /** The show takes stalling groups, and every group at it (migration 216).
   *  Optional for a payload from before them. */
  stall_groups_enabled?: boolean;
  stall_groups?: DeskStallGroup[];
  classes: DeskClass[];
  side_pots: DeskSidePot[];
  futurities: DeskFuturity[];
  exhibitors: DeskExhibitor[];
  totals: DeskTotals;
}

export interface DeskFuturityPrice {
  id: string;
  name: string;
  amount_cents: number;
}

/** A futurity as the desk needs it: which classes it prices, and what enrolling
 *  a horse asks. The enrollments themselves are on each exhibitor's bill. */
export interface DeskFuturity {
  id: string;
  name: string;
  class_ids: string[];
  fee_tiers: DeskFuturityPrice[];
  membership_options: DeskFuturityPrice[];
  office_fee_member_cents: number;
  office_fee_nonmember_cents: number;
  late_fee_cents: number;
  entry_deadline: string | null;
}

/** The futurity that prices this class, if any. */
export function futurityForClass(desk: Desk, classId: string): DeskFuturity | undefined {
  // `?? []` so a frontend deployed ahead of the backend that adds the field
  // reads "no futurities" rather than taking the desk down.
  return (desk.futurities ?? []).find((f) => f.class_ids.includes(classId));
}

/** This exhibitor's enrollment of one horse in one futurity, off their bill. */
export function futurityEnrollment(
  exhibitor: DeskExhibitor | undefined,
  futurityId: string,
  horseId: string | null,
): BillFuturityLine | undefined {
  if (!exhibitor || !horseId) return undefined;
  return (exhibitor.bill?.futurity_lines ?? []).find(
    (l) => l.futurity_id === futurityId && l.horse_id === horseId,
  );
}

/**
 * What scratching this entry would also give back, as a sentence — empty when
 * nothing is released. A scratch can take the exhibitor out of a side pot or a
 * futurity, which is money changing on a press labelled "Remove", so the press
 * says so first (the panel's tooltip, the by-class confirm).
 *
 * Side pots mirror `pots_to_release`: only pots that bundle this class, only
 * where the exhibitor keeps no other entry in that pot's classes, and only pots
 * still open; a pot paid on time holds the run itself (migration 205).
 * Futurities mirror `enrollments_to_release`, keyed on the **horse**, because
 * two horses of one exhibitor in the same futurity are two futurity entries.
 * The backend is the authority; this is so the change does not arrive
 * unannounced.
 */
export function alsoReleasedIfRemoved(desk: Desk, exhibitor: DeskExhibitor, entry: DeskEntry): string {
  const remaining = exhibitor.entries.filter((e) => e.entry_id !== entry.entry_id);
  const pots = desk.side_pots.filter(
    (pot) =>
      pot.status === 'open' &&
      (pot.per_run
        ? (entry.run_side_pot_ids ?? []).includes(pot.id)
        : exhibitor.side_pot_ids.includes(pot.id) &&
          (pot.class_ids ?? []).includes(entry.class_id) &&
          !remaining.some((e) => (pot.class_ids ?? []).includes(e.class_id))),
  );
  const named = (list: typeof pots) =>
    list.map((pot) => `${pot.name} (${formatMoney(pot.entry_fee_cents)} buy-in back)`).join(' and ');
  const runPots = pots.filter((pot) => pot.per_run);
  const classPots = pots.filter((pot) => !pot.per_run);

  const sameHorse = remaining.filter((e) => e.horse_id === entry.horse_id);
  const futurities = entry.horse_id
    ? (desk.futurities ?? []).filter(
        (f) =>
          f.class_ids.includes(entry.class_id) &&
          futurityEnrollment(exhibitor, f.id, entry.horse_id) !== undefined &&
          !sameHorse.some((e) => f.class_ids.includes(e.class_id)),
      )
    : [];

  return [
    runPots.length > 0 ? `Also takes this run out of ${named(runPots)}.` : '',
    classPots.length > 0 ? `Also takes them out of ${named(classPots)} — it was their last class in it.` : '',
    futurities.length > 0
      ? `Also withdraws ${entry.horse_name ?? 'this horse'} from ${futurities
          .map((f) => f.name)
          .join(' and ')} — it was their last class in it.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Horses this exhibitor has put in a futurity's classes without enrolling them
 * in the futurity.
 *
 * A futurity class carries no fee of its own — the enrollment's category is
 * the price — so an entry like this is billed nothing, and the desk's total
 * silently reads short. One row per (futurity, horse), with how many of its
 * classes the horse is in.
 */
export function unenrolledFuturityHorses(
  desk: Desk,
  exhibitor: DeskExhibitor,
): { futurity: DeskFuturity; horseId: string; horseName: string; classCount: number }[] {
  const found = new Map<
    string,
    { futurity: DeskFuturity; horseId: string; horseName: string; classCount: number }
  >();
  for (const entry of exhibitor.entries) {
    if (!entry.horse_id) continue;
    const futurity = futurityForClass(desk, entry.class_id);
    if (!futurity || futurityEnrollment(exhibitor, futurity.id, entry.horse_id)) continue;
    const key = `${futurity.id}|${entry.horse_id}`;
    const row = found.get(key) ?? {
      futurity,
      horseId: entry.horse_id,
      horseName: entry.horse_name ?? 'This horse',
      classCount: 0,
    };
    row.classCount += 1;
    found.set(key, row);
  }
  return Array.from(found.values());
}

/** Whether each of an exhibitor's horses has its own back number here — the
 *  horse's (migration 161) or the exhibitor's on it (migration 178) — rather
 *  than the exhibitor having one. */
export function numbersHorses(desk: Desk): boolean {
  return numbersEachHorse(desk.back_number_per);
}

/** Every number an exhibitor wears: one, or one per numbered horse. */
export function exhibitorNumbers(exhibitor: DeskExhibitor): number[] {
  if (exhibitor.back_numbers) return exhibitor.back_numbers;
  return exhibitor.back_number != null ? [exhibitor.back_number] : [];
}

/** The number worn on one entry: the one beside that horse in the
 *  exhibitor's list at a show that numbers horses or pairs, the exhibitor's
 *  otherwise. */
export function entryBackNumber(
  desk: Desk,
  exhibitor: DeskExhibitor,
  horseId: string | null,
): number | null {
  if (!numbersHorses(desk)) return exhibitor.back_number;
  if (!horseId) return null;
  return exhibitor.horses.find((h) => h.horse_id === horseId)?.back_number ?? null;
}

/** Somebody the desk still has to give a number: no number of their own, or a
 *  horse without one. Mirrors `totals.no_back_number`. */
export function needsBackNumber(desk: Desk, exhibitor: DeskExhibitor): boolean {
  if (!numbersHorses(desk)) return exhibitor.back_number === null;
  return exhibitor.horses.some((h) => h.back_number == null);
}

/** The horse that already wears a number, and whose it is, if any — other
 *  than `self`, the number being edited. A horse shown by two exhibitors
 *  appears under both, so the first match is enough. */
export function horseHoldingNumber(
  desk: Desk,
  number: number,
  self: HorseNumberSlot,
): { horse_name: string; exhibitor_name: string } | undefined {
  for (const e of desk.exhibitors) {
    for (const h of e.horses) {
      if (!isSelf(desk, self, e, h) && h.back_number === number) {
        return { horse_name: h.horse_name, exhibitor_name: e.exhibitor_name };
      }
    }
  }
  return undefined;
}

/** What "Assign" hands a horse: the lowest number nobody else at the show
 *  holds or has asked for — the same courtesy the exhibitor version pays. */
export function nextFreeHorseNumber(desk: Desk, self: HorseNumberSlot): number {
  const taken = new Set<number>();
  for (const e of desk.exhibitors) {
    for (const h of e.horses) {
      if (isSelf(desk, self, e, h)) continue;
      if (h.back_number != null) taken.add(h.back_number);
      if (h.preferred_back_number != null) taken.add(h.preferred_back_number);
    }
  }
  let n = 1;
  while (taken.has(n)) n += 1;
  return n;
}

/** Whether this horse row carries the number being edited rather than
 *  somebody else's: the same horse at a show that numbers horses, the same
 *  exhibitor on it at one that numbers pairs. */
function isSelf(desk: Desk, self: HorseNumberSlot, e: DeskExhibitor, h: DeskHorse): boolean {
  return sameHorseNumber(desk.back_number_per, self, {
    exhibitorId: e.exhibitor_id,
    horseId: h.horse_id,
  });
}

/** The lowest back number nobody else at the show holds or has asked for —
 *  the same rule the backend assigns at sign-up. */
export function nextFreeBackNumber(desk: Desk, exceptExhibitorId: string): number {
  const taken = new Set<number>();
  for (const e of desk.exhibitors) {
    if (e.exhibitor_id === exceptExhibitorId) continue;
    if (e.back_number != null) taken.add(e.back_number);
    if (e.preferred_back_number != null) taken.add(e.preferred_back_number);
  }
  let n = 1;
  while (taken.has(n)) n += 1;
  return n;
}

/** A horse on the exhibitor's own profile — what the class picker offers. */
export interface ProfileHorse {
  id: string;
  name: string;
  barn_name?: string | null;
}

/** A member of a stalling group, in the group's stall order. */
export interface DeskStallGroupMember {
  exhibitor_id: string;
  name: string;
  is_leader: boolean;
  /** Signed up or added at the desk, and not cancelled. Somebody who accepted
   *  an invite before signing up is in the group but on no roster row yet. */
  at_show: boolean;
}

/** A stalling group at the show (migration 216): exhibitors whose stalls the
 *  checks count together. The office changes any of it at any time. */
export interface DeskStallGroup {
  id: string;
  name: string;
  notes: string | null;
  pays: 'each' | 'leader';
  members: DeskStallGroupMember[];
  /** Invites the leader sent that nobody has answered yet. */
  open_invites: number;
}

export const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  border: 'var(--border)',
  borderSoft: 'var(--bg-subtle)',
  surface: 'var(--surface)',
  surfaceSoft: 'var(--background)',
  dark: 'var(--foreground)',
  onDark: 'var(--bg-subtle)',
} as const;

/**
 * The open side pots that bundle this class.
 *
 * A pot is only a condition of entering while it is open: a settled pot has its
 * payouts written and refuses new entries, so requiring it would make the class
 * unenterable by anybody — see `backend/side_pot_membership.py`, which is where
 * the rule actually lives. This is the affordance.
 */
export function potsForClass(desk: Desk, classId: string): DeskSidePot[] {
  return desk.side_pots.filter(
    (pot) => pot.status === 'open' && !pot.per_run && (pot.class_ids ?? []).includes(classId),
  );
}

/**
 * The pots this exhibitor must buy into before entering this class — empty when
 * no pot covers it, or when they are already in one that does.
 *
 * "One that does", not all of them: a class two pots have bundled is a choice
 * the show meant somebody to make, and charging both buy-ins for one entry
 * would be charging twice for it.
 */
export function unmetPotsForClass(
  desk: Desk,
  exhibitor: DeskExhibitor | undefined,
  classId: string,
): DeskSidePot[] {
  const covering = potsForClass(desk, classId);
  if (covering.length === 0) return [];
  const joined = new Set(exhibitor?.side_pot_ids ?? []);
  return covering.some((pot) => joined.has(pot.id)) ? [] : covering;
}

/** One health problem, and which horse has it. The horse comes along because
 *  the panel's warning at the top is a jump link: "no Coggins on file" is not
 *  actionable until you know whose, and the row to scroll to is keyed on the
 *  horse. */
export interface HealthAlert {
  horse_id: string;
  horse_name: string;
  check: HorseHealthCheck;
}

/** The paperwork problems, not the unfinished sign-offs. A lapsed Coggins is
 *  something to chase the exhibitor about; an uninspected one is something the
 *  desk still has to do, and that is already in `paperwork_outstanding`. */
export function healthAlerts(exhibitor: DeskExhibitor): HealthAlert[] {
  return exhibitor.horses.flatMap((h) =>
    (h.health ?? [])
      .filter((c) => c.status !== 'valid')
      .map((check) => ({ horse_id: h.horse_id, horse_name: h.horse_name, check })),
  );
}

/**
 * How many rows of this exhibitor's Paperwork section are outlined red — what
 * the desk still has to sort out before they are in good standing.
 *
 * `paperwork_outstanding` plus, where the show does not ask for the health
 * originals at the counter, each health document the file does not cover:
 * that is flagged at the top of the panel and one press of *I inspected it*
 * clears it, but it owes no sign-off and so is not in the backend's count.
 * Where the show does ask, those rows are already counted as uninspected.
 * Zero is what folds the section away.
 */
export function paperworkToDo(exhibitor: DeskExhibitor, physicalCheck: boolean): number {
  return exhibitor.paperwork_outstanding + (physicalCheck ? 0 : healthAlerts(exhibitor).length);
}

/** Whether the office may not read this person's details yet. */
export function detailsHidden(exhibitor: DeskExhibitor): boolean {
  return exhibitor.details_shared === false;
}

/**
 * Whether somebody with an account can register for this show themselves, which is
 * what opens their details to its office.
 *
 * `closed` is its last day to sign up gone by, and the office can move that to any
 * day up to the show's last, the show under way or not (`backend/self_entry.py`).
 * `draft` is a show exhibitors can't see yet, and `over` a finished one.
 */
export type OnlineSignup = 'open' | 'closed' | 'draft' | 'over';

export function onlineSignup(desk: Desk): OnlineSignup {
  if (desk.show_status === 'COMPLETED') return 'over';
  if (desk.show_status === 'DRAFT') return 'draft';
  return signupIsOpen({ status: desk.show_status, signup_open: desk.signup_open }) ? 'open' : 'closed';
}

/** Required waivers this exhibitor has not signed by either route. */
export function unsignedWaivers(exhibitor: DeskExhibitor): WaiverCheck[] {
  return (exhibitor.waivers ?? []).filter((w) => w.is_required && w.status !== 'signed');
}

/** Local-midnight parse so a plain YYYY-MM-DD does not shift a day west of UTC. */
export function formatShowDate(d: string | null | undefined): string {
  if (!d) return 'Unscheduled';
  const dt = new Date(`${d}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

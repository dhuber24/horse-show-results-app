/**
 * Shape of `GET /shows/{id}/register/preview`, shared by the registration
 * screen and the entry form beside it.
 *
 * Split out of `RegisterShowForm` when the screen was rebuilt around the show
 * office's own entry form: both halves read the same class list, the same
 * horses, and the same set of entries already filed, and a second copy of those
 * types is the kind of pair that drifts.
 */

import type { HorseTie } from '@/lib/horse-relationships';
import type { TeamMember } from '@/lib/teams';
import type { Bill } from '@/lib/my-shows';
import type { Registration } from '@/components/ExhibitorRegistrations';
import type { RegistrationWindow } from '@/lib/registration-window';
import type { BackNumberPer } from '@/lib/back-numbers';
import type { StallCheck } from '@/lib/stall-periods';
import type { ClassRequirements } from '@/lib/relationship-options';
import type { ClassLevels, KnownLevelAnswer } from '@/lib/levels';

export type PreviewClass = {
  id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  score_type: string;
  /** Whether one exhibitor may show several horses in this class: an
   *  individually worked class (pattern or timed) is judged one horse at a
   *  time; everything else is once per exhibitor. `horse_limit` is the show's
   *  ceiling on how many (migration 210), null for none. Optional for a
   *  frontend deployed ahead of the backend, which falls back on the class's
   *  own description (`ridesSeveralHorses`). */
  several_horses?: boolean;
  horse_limit?: number | null;
  /** Where `horse_limit` is counted: classes sharing a scope are counted
   *  together (migration 210). Null where there is no limit. */
  horse_scope?: string | null;
  /** The price the show set, how it is charged (migration 259), and what that makes
   *  one entry here: nothing where the price is charged once over several classes.
   *  The last two are optional for a frontend deployed ahead of the backend. */
  entry_fee_cents: number;
  entry_fee_unit?: string;
  entry_cents?: number;
  /** The office made it free (migration 166): nothing at all is owed on an
   *  entry. Optional for a frontend deployed ahead of the backend. */
  is_free?: boolean;
  /** In the ring now, and finished (gate done or results posted) — see
   *  `backend/self_entry.py`. Neither is offered for entry. Optional for a
   *  frontend deployed ahead of the backend that sends them. */
  under_way?: boolean;
  completed?: boolean;
  /** Entered by placing first or second in a qualifying class, not by signing
   *  up (migration 129) -- a Grand & Reserve Champion halter class calls back
   *  the top two from each qualifying class. The picker leaves these out and
   *  says why; `POST /shows/{id}/register` refuses them either way. */
  entered_by_qualification: boolean;
  /** Ridden by a team of this many riders (migration 192), or null. Whoever
   *  enters it names the rest of the team on the class page afterwards. */
  team_size?: number | null;
  /** What the class's division asks of an entry (Show Rules, Entry
   *  Requirements, migration 225); null when it asks nothing. Optional for a
   *  frontend deployed ahead of the backend that sends it. */
  requirements?: ClassRequirements;
  /** Why this rider may not enter it: outside the division's rider ages as the
   *  division counts them, or no date of birth to count from
   *  (`backend/division_ages.py`). The list greys the class out with it; the
   *  POST refuses the same entry. Null or absent: open to them. */
  age_refusal?: string | null;
  /** Why this rider's entries rule it out under the show's class conflicts
   *  (migration 228) — those that follow the rider; one that follows a horse
   *  waits for the POST. Greyed out like `age_refusal`. */
  conflict_refusal?: string | null;
  /** What the class asks about the rider's and the horse's level (migration
   *  240, `backend/class_levels.py`), or null. A horse's question must be
   *  answered before the entry goes in; the rider's is asked. Optional for a
   *  frontend deployed ahead of the backend that sends it. */
  levels?: ClassLevels | null;
  /** Whose class it is, by code: a breed association's or a club's (migration
   *  257), and null for an open one. Optional for a frontend deployed ahead of
   *  the backend that sends it. */
  association_code?: string | null;
  sanctioning_codes: string[];
  sanction_cents: number;
  /** The show's own per-class fees one entry here would be charged — a "$5
   *  per judge, per class" fee on a $0 class — by the same rule the bill
   *  charges (`billing.per_class_charges`). Optional for a frontend deployed
   *  ahead of the backend that sends it. */
  per_class_charges?: { label: string; cents: number }[];
  /** The open side pots this class is bundled into. Entering the class means
   *  buying into one of them — `POST /shows/{id}/register` refuses it
   *  otherwise — so the form shows the buy-in and its price before the press.
   *  `joined` is true for a pot this exhibitor is already in, where the entry
   *  costs nothing extra. Optional for a frontend deployed ahead of the
   *  backend that sends it. */
  side_pots?: PreviewSidePot[];
};

export type PreviewSidePot = {
  id: string;
  name: string;
  entry_fee_cents: number;
  joined: boolean;
};

/** The pots this exhibitor must buy into before entering this class — empty
 *  when none covers it, or when they are already in one that does.
 *
 *  One of them, not all: a class two pots have bundled is a choice the show
 *  meant somebody to make, and requiring both would charge two buy-ins for one
 *  entry. Mirrors `unmet_pots` in `backend/side_pot_membership.py`, which is
 *  the enforcement — this is the affordance. */
export function unmetSidePots(cls: PreviewClass | undefined): PreviewSidePot[] {
  const pots = cls?.side_pots ?? [];
  if (pots.length === 0) return [];
  return pots.some((pot) => pot.joined) ? [] : pots;
}

/** Something the show's association would ask about this horse's papers that
 *  is not on file. A warning with a destination, never a gate — refusing the
 *  entry would not register the horse, and whether the papers describe this
 *  animal is a question only the desk can answer. */
export type HorseRegistrationFlag = {
  code: string;
  association_code: string;
  message: string;
};

export type HealthCheck = {
  code: string;
  label: string;
  status: 'valid' | 'missing' | 'undated' | 'expired';
  message: string;
  expiry_date: string | null;
  /** True when this is only `valid` because the show office inspected the paper
   *  at the desk. Nothing is uploaded, so the *next* show will ask again — but
   *  this one has seen it, and nagging about paperwork the office is holding is
   *  how people learn to ignore a warning. */
  attested?: boolean;
};

export type PreviewHorse = {
  id: string;
  name: string;
  /** Advisory, never a gate — see `healthWarnings`. */
  health?: HealthCheck[];
  /** Association codes this horse holds papers with, for display. */
  registrations?: string[];
  /** What the show's own associations would ask for and cannot find. */
  registration_flags?: HorseRegistrationFlag[];
  /** How this exhibitor is entitled to show this horse, where a division's
   *  Show Rules ask (migration 225), copied onto every entry — never picked per class. "Self" is
   *  derived from `owns_horse`; anything else was answered once on the horses
   *  step. Null means it still needs asking, which only happens for a horse
   *  somebody else owns. */
  relationship_to_owner?: string | null;
  /** The exhibitor is the horse's recorded owner, so the relationship answers
   *  itself and the screen states it instead of offering a picker. */
  owns_horse?: boolean;
  /** Who owns it, when that is not the exhibitor — names the person the
   *  relationship is being asked about. */
  owner_name?: string | null;
  /** Whether they own it, co-own it or ride it, and with whom (migration 246). */
  tie?: HorseTie;
  /** How many classes at this show it is entered in. Taking it off the
   *  registration while it is down the card would leave entries on a horse the
   *  exhibitor can no longer pick, so the control says so and the endpoint
   *  refuses. */
  entered_class_count?: number;
};

export type ExistingEntry = {
  id: string;
  class_id: string;
  horse_id: string | null;
  /** `WITHDRAWN` where the office scratched it at the desk. It still holds the
   *  horse's place in the class but does not count toward the show's ceiling
   *  on horses. Optional for a frontend deployed ahead of the backend. */
  status?: string;
  /** Why the exhibitor can no longer scratch this themselves — the class is
   *  finished or the horse has a result — or null. Only the show office takes
   *  them out then. */
  scratch_locked?: string | null;
  /** The rest of the team, in a team class (migration 192), and how many
   *  riders are still to be named on it. Absent on an ordinary entry. */
  team_members?: TeamMember[];
  team_short?: number;
  /** Why the team can no longer be changed here — the class is under way or
   *  finished — or null while it can. */
  team_locked?: string | null;
  /** The club they ride for on this team, where not their primary (193). */
  entrant_club_id?: string | null;
};

/** A team somebody else entered with this exhibitor on it (migration 192).
 *  Their entry and their fee; listed so the class page says this rider rides
 *  in the class too. */
export type TeamRide = {
  entry_id: string;
  class_id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  entrant_name: string | null;
  team_horse_name: string | null;
  /** The horse this exhibitor rides on the team — null for the team's own. */
  horse_name: string | null;
};

export type Signup = {
  show_entry_id: string;
  registered_at: string;
  back_number: number | null;
  /** What they asked for. Diverges from `back_number` once the office
   *  renumbers, which is the case the screen calls out. */
  preferred_back_number: number | null;
  arrival_date: string | null;
  departure_date: string | null;
  notes: string | null;
  /** Stabling requests — "put me next to the Smith barn". Apart from `notes`
   *  because the office reads every one of these at once while drawing the
   *  stall chart. */
  stall_request: string | null;
  reservations: { show_fee_id: string; quantity: number }[];
};

/** One line of the step-one checklist, straight from `exhibitor_profile.py`.
 *  `blocking` false is a prompt the exhibitor may ignore — currently only the
 *  association memberships, which the desk verifies against a card anyway. */
export type ProfileChecklistItem = {
  key: string;
  /** Which wizard step asks for this — `details` (the person) or `horses`.
   *  The split is the backend's, so a step cannot go green over an item the
   *  backend is still refusing on. */
  step: 'details' | 'horses';
  label: string;
  complete: boolean;
  blocking: boolean;
  hint: string;
};

/**
 * Step one of registration.
 *
 * `complete` is the backend's own answer and the same one `PUT /signup`
 * refuses on — never recomputed here, so the lock on the screen and the
 * refusal from the endpoint cannot drift apart.
 */
export type ProfileStatus = {
  complete: boolean;
  missing: string[];
  checklist: ProfileChecklistItem[];
  /** Which steps this show holds its own answer for (migration 145). False is
   *  a step still reading the profile, so a profile edit reaches this show;
   *  true is a step changed here, which no longer follows it. Optional for a
   *  frontend deployed ahead of the backend that sends it. */
  own_copy?: { details: boolean; memberships: boolean; horses: boolean };
  exhibitor: {
    id: string;
    full_name: string;
    date_of_birth: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    emergency_contact_name: string | null;
    emergency_contact_phone: string | null;
    parent_guardian_name: string | null;
    parent_guardian_phone: string | null;
  };
};

/**
 * Whether cancelling is still the exhibitor's own to do
 * (`cancellations.may_self_cancel`): while registration is open, up to the
 * cut-off the show company chose (migration 157).
 *
 * `self_service` is the only field that decides anything; the rest is so the
 * screen can say *why* without recomputing the rule.
 */
export type CancellationWindow = {
  self_service: boolean;
  days_until_show: number | null;
  /** The company's cut-off in days before the show; 0 is until it starts. */
  days_before: number;
  /** The last day the exhibitor may cancel themselves, `YYYY-MM-DD`; null when
   *  there is no cut-off (until the show starts). */
  deadline: string | null;
};

/** One of the exhibitor's entered horses and the back number they wear on it,
 *  at a show that numbers horses (migration 161) or pairs (migration 178). */
export type HorseNumber = {
  horse_id: string;
  horse_name: string;
  back_number: number | null;
  preferred_back_number: number | null;
};

export type PreviewData = {
  /** Null until the exhibitor completes show sign-up. The POST rejects class
   *  entries without it, so the form refuses to render the picker rather than
   *  letting someone fill it in and be turned away on submit. */
  signup: Signup | null;
  /** What the show would want to know about their stalls now classes are
   *  entered (migration 194): a horse showing on a day no horse stall of
   *  theirs covers, a tack stall short of horses. Flags, never refusals.
   *  Optional for a payload from before it. */
  stall_checks?: StallCheck[];
  /** Who a back number belongs to (migrations 161, 178). Where it is `horse`
   *  or `pair`, `horse_numbers` has one per horse entered and
   *  `signup.back_number` is not issued. Optional for a payload from before it. */
  back_number_per?: BackNumberPer;
  horse_numbers?: HorseNumber[];
  /** Step one. The stalls half is locked on this the same way the classes half
   *  is locked on `signup`. */
  profile: ProfileStatus;
  /** The memberships on this show's registration — the profile's until the
   *  memberships step is changed here — so that step renders without a second
   *  round trip. The same rows the `memberships` checklist item is built from. */
  registrations: Registration[];
  cancellation: CancellationWindow;
  /** Whether signing up and changing classes are still the exhibitor's to do,
   *  and until when (migration 159). Optional for a frontend deployed ahead of
   *  the backend that sends it. */
  registration?: RegistrationWindow;
  show: {
    id: string;
    name: string;
    status: string;
    start_date: string;
    end_date: string;
    /** The breed associations it runs under; none at an Open show. The one
     *  code is the first of them, all an API from before migration 256 sends. */
    breed_association_codes?: string[];
    breed_association_code: string | null;
    /** The associations every horse needs papers with, by code: each one the show
     *  runs under that gives horses a number, and none where the show does not
     *  check papers. Optional for a frontend deployed ahead of the backend that
     *  sends it. */
    papers_association_codes?: string[];
    /** Whether the show sells stalls, shavings or camping at all. False is a
     *  show whose Lodging step was skipped or left empty: registration then has
     *  no stalls step, and finishing the horses step is the sign-up. Optional
     *  for a frontend deployed ahead of the backend that sends it. */
    offers_lodging?: boolean;
  };
  exhibitor: { id: string; full_name: string };
  /** The Levels already answered for the show's year (migration 240): this
   *  show's copy, then the profiles. Optional for a frontend deployed ahead of
   *  the backend that sends it. */
  levels?: { show_year: number; answers: KnownLevelAnswer[] };
  classes: PreviewClass[];
  /** The horses on this show's registration — the profile's until the horses
   *  step is changed here. */
  horses: PreviewHorse[];
  /** On the profile but taken off this registration, so the horses step can
   *  offer them back. Optional for a frontend ahead of its backend. */
  other_profile_horses?: { id: string; name: string }[];
  existing_entries: ExistingEntry[];
  /** Teams somebody else entered with this exhibitor on them (migration 192).
   *  Optional for a payload from before it. */
  team_rides?: TeamRide[];
  /** From `billing.build_bill` — never re-derived here. See Claude.md. */
  bill: Bill;
};

export function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/**
 * What this horse still needs before the show — not before registering.
 *
 * A lapsed Coggins used to stop the entry going in at all, which helped nobody:
 * the paperwork was no more current for the horse having been turned away, and
 * the show office only found out when the trailer arrived. The entry goes
 * through, the exhibitor sees this, and the office sees the same list on its
 * own screen with time to chase it.
 */
export function healthWarnings(horse: PreviewHorse): string[] {
  return (horse.health ?? [])
    .filter((check) => check.status !== 'valid')
    .map((check) => check.message);
}

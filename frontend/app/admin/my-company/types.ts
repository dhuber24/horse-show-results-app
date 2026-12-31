import type { AssociationOption } from '@/components/AssociationSelect';
import type { ProShows } from '@/lib/plan-move';
import type { PlanKey } from '@/lib/show-companies';

/** Shared by My Organizations' tabs, and by setup Step 1's staff section. */

export type StaffMember = {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  added_at: string | null;
  /** An account a show's office made that they have not confirmed (migration 258). */
  unconfirmed?: boolean;
  is_me: boolean;
  is_owner: boolean;
};

export type StaffRequest = {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  requested_at: string | null;
  /** 'signup': they typed the company's name when signing up. 'company':
   *  somebody here asked for them before companies added people themselves. */
  source: 'signup' | 'company';
  vouched_by_name: string | null;
  vouched_at: string | null;
  vouched_by_me: boolean;
};

/** A scribe or gate steward on the company's crew (migration 169). */
export type CrewMember = {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  added_at: string | null;
  unconfirmed?: boolean;
};

/** An invite waiting (migration 169): an address and a role since 218, so no
 *  name until it is accepted. */
export type CompanyInvite = {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  role: string;
  expires_at: string;
  /** Only on the response that sent it: the link, for when the email didn't go. */
  accept_url?: string | null;
  /** Only on the response that sent it; null where the server sends no mail. */
  email_sent?: boolean | null;
};

export type MyPlan = {
  plan: PlanKey;
  plan_label: string;
  effective_plan: PlanKey;
  effective_plan_label: string;
  rate_cents: number;
  sets_up_shows: boolean;
  /** Migration 179: on a comp or trial today, and its last day (none: no end).
   *  `upgrade` (migration 188): Pro's features on the plan it pays for. */
  grant_kind?: 'comp' | 'trial' | 'upgrade' | null;
  grant_ends_on?: string | null;
  pro_plus: { starts_on: string; ends_on: string; renewal_due: boolean } | null;
  pro_plus_requested_at: string | null;
  /** Migration 175: on Pro+ and renewing it, rather than moving to `plan`. */
  renews_pro_plus?: boolean;
  /** While that renewal is unpaid: the last day of the year that ended. */
  pro_plus_ended_on?: string | null;
  /** Shows made on Pro that it can't go on with once its Pro has ended on its own. */
  pro_shows?: ProShows | null;
};

/** Whether shows of theirs are locked now, until they are on Pro or delete a draft. */
export const hasLockedShows = (plan: MyPlan | null | undefined): boolean =>
  Boolean(plan?.pro_shows && !plan.pro_shows.locked_after);

/** The company's own details (migration 217), from the Details tab. */
export type CompanyDetails = {
  contact_name: string | null;
  contact_title: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  mailing_address: string | null;
  mailing_city: string | null;
  mailing_state: string | null;
  mailing_zip: string | null;
  billing_same_as_mailing: boolean;
  billing_name: string | null;
  billing_address: string | null;
  billing_city: string | null;
  billing_state: string | null;
  billing_zip: string | null;
  billing_email: string | null;
  updated_at?: string | null;
};

/** One company the caller works for, as `GET /my-company` returns it. No
 *  notes and no add-on switches: those are GaitDesk's. */
export type MyCompany = {
  id: string;
  name: string;
  personal: boolean;
  members: StaffMember[];
  join_requests: StaffRequest[];
  features: { key: string; label: string; plan: string }[];
  /** Days before a show's first day that exhibitors stop cancelling their own
   *  registration; 0 is until the show starts (migration 157). */
  self_cancel_days_before: number;
  /** Migration 169. */
  plan?: MyPlan | null;
  crew?: CrewMember[];
  invites?: CompanyInvite[];
  /** Migration 217. */
  details?: CompanyDetails | null;
  /** The breed associations and clubs whose shows it puts on (migration 251). */
  associations?: AssociationOption[];
};

/** The company's own card on one of its people (migration 217). */
export type PersonCard = {
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  notes: string | null;
  updated_at?: string | null;
  updated_by_name?: string | null;
};

export type ShowWorked = {
  show_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
  roles: string[];
  card_photos: number;
  placings_changed: number;
};

/** `GET /my-company/{id}/people/{userId}`. */
export type Person = {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  kind: 'staff' | 'crew';
  added_at: string | null;
  added_by_name: string | null;
  on_gaitdesk_since: string | null;
  is_me: boolean;
  /** [] is none on their profile. */
  certifications: {
    association_code: string;
    association_name: string;
    secretary_id_number: string | null;
    /** When it was last completed (migration 225), or null. */
    completed_on?: string | null;
  }[];
  card: PersonCard;
  shows: ShowWorked[];
};

export type SelfEntryDefault = 'class_start' | 'office_only' | 'on_date';

/** What a new show starts with (migration 217). */
export type ShowDefaults = {
  back_number_per: 'exhibitor' | 'horse' | 'pair';
  /** Null: no default, so each show's setup answers it. */
  self_entry_closes: SelfEntryDefault | null;
  self_entry_days_before: number | null;
  entry_deadline_days_before: number | null;
  requires_coggins: boolean;
  requires_health_certificate: boolean;
  health_certificate_valid_days: number;
  requires_vaccination: boolean;
  vaccination_valid_days: number;
  vaccination_notes: string | null;
  requires_physical_document_check: boolean;
  requires_membership_card_check: boolean;
  requires_horse_age_check: boolean;
  requires_registration_papers_check: boolean;
  requires_class_eligibility_check: boolean;
  shavings_ban_outside: boolean;
  stall_per_horse_required: boolean;
  stall_inspection_required: boolean;
  stall_inspection_fee_cents: number | null;
  stall_groups_enabled: boolean;
  public_notes: string | null;
  /** False until the company first saves: these are the app's own. */
  saved?: boolean;
  updated_at?: string | null;
  updated_by_name?: string | null;
};

export const ROLE_LABELS: Record<string, string> = {
  SHOW_MANAGER: 'Show Manager',
  SHOW_SECRETARY: 'Show Secretary',
  SCRIBE: 'Scribe',
  GATE_STEWARD: 'Gate Steward',
};

export type MyCompanyTab = 'details' | 'staff' | 'settings' | 'payments' | 'subscription';
export const MY_COMPANY_TABS: MyCompanyTab[] = ['details', 'staff', 'settings', 'payments', 'subscription'];

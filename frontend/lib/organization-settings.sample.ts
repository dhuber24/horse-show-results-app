/** An organization's settings for a test: the app's own, less what the test changes. */
import type { HorsesRiders, OrganizationSettings, ShowSettings } from './organization-settings';

export const SETTINGS: ShowSettings = {
  shavings_ban_outside: false,
  requires_coggins: true,
  requires_health_certificate: false,
  health_certificate_valid_days: 30,
  requires_vaccination: false,
  vaccination_notes: null,
  vaccination_valid_days: 365,
  requires_physical_document_check: true,
  requires_membership_card_check: true,
  requires_horse_age_check: true,
  requires_registration_papers_check: true,
  requires_class_eligibility_check: false,
  stall_per_horse_required: false,
  stall_inspection_required: false,
  stall_inspection_fee_cents: null,
  stall_groups_enabled: false,
  places_required: null,
  ties_must_be_broken: false,
  back_number_per: 'exhibitor',
  self_entry_closes: null,
  self_entry_days_before: null,
  entry_deadline_days_before: null,
  public_notes: null,
  association_ids: [],
};

export const NO_RULES: HorsesRiders = {
  horses_per_rider: 'none',
  riders_per_horse: 'none',
  horses_per_rider_each: false,
  horses_per_rider_count: null,
  riders_per_horse_each: false,
  riders_per_horse_count: null,
  horse_more_than_once: false,
  classes_per_horse_day: null,
  classes_per_horse_show: null,
  conflicts: [],
  limits: [],
};

export const organization = (
  settings: Partial<ShowSettings> = {},
  more: Partial<Omit<OrganizationSettings, 'settings'>> = {},
): OrganizationSettings => ({
  organization: 'Paint & Quarter Club',
  settings: { ...SETTINGS, ...settings },
  horses_riders: NO_RULES,
  divisions: {},
  not_listed: { divisions: [], disciplines: [] },
  bill: null,
  ...more,
});

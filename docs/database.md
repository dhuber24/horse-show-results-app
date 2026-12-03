# Database

The database is PostgreSQL hosted on Neon. There is no local `db` service in `docker-compose.yml`.

## Migration Policy

Migrations live in `database/migrations/` and are tracked by the `_migrations` table. Treat migrations as append-only once applied to Neon.

Current migration files:

| File | Summary |
| --- | --- |
| `001_show_types.sql` | Initial show types |
| `002_show_admin_role.sql` | Original show admin join table |
| `003_venue_admins.sql` | Venue admin join table. **No longer mapped** since migration 163's release: nothing ever read it, and migration 215 drops the table |
| `004_user_last_login.sql` | User last login timestamp |
| `005_rename_show_admins_table.sql` | Rename show admins to show secretaries |
| `006_secretary_certifications.sql` | Show secretary certifications |
| `007_horse_attributes.sql` | Breeds, colors, horse attributes, registrations |
| `008_horse_owner_exhibitor.sql` | Horse owner exhibitor FK |
| `009_horse_documents.sql` | Horse document storage |
| `010_apha_fields.sql` | APHA show, horse, entry, exhibitor fields |
| `011_entries_horse_fk_set_null.sql` | Preserve entries when horses are deleted |
| `012_result_audit_entry_fk.sql` | Result audit entry FK support |
| `013_user_approval.sql` | User approval flag |
| `014_user_role_check_constraint.sql` | Role check constraint |
| `015_add_fk_indexes.sql` | Foreign key indexes |
| `016_add_enum_check_constraints.sql` | Status and enum check constraints |
| `017_drop_legacy_venue_column.sql` | Drop legacy show venue text |
| `018_drop_legacy_owner_name_column.sql` | Drop legacy horse owner text |
| `019_result_audit_changed_at_index.sql` | Result audit timestamp index |
| `020_class_associations.sql` | Per-association class codes |
| `021_drop_apha_class_code.sql` | Drop legacy APHA class code |
| `022_show_manager_role.sql` | Show Manager role and join table |
| `023_show_requests.sql` | Show request workflow (dropped in 052) |
| `024_apha_standard_classes.sql` | APHA reference class list |
| `024_cert_org_users.sql` | Certification lookup table |
| `024_unique_class_number.sql` | Historical class number uniqueness |
| `025_class_sort_order.sql` | Class sort order |
| `026_show_affiliations.sql` | Secondary show affiliations |
| `027_new_show_types.sql` | Added NRHA, NCHA, NRCHA |
| `028_drop_class_number_unique.sql` | Drop class number unique constraint |
| `029_remove_show_types.sql` | Remove ARHA, NRHA, NCHA, NRCHA |
| `030_horse_owner_trainer.sql` | Horse owner and trainer free-text fields |
| `031_exhibitor_registrations.sql` | Exhibitor association registrations |
| `032_exhibitor_documents.sql` | Exhibitor document storage (BYTEA) |
| `033_horse_created_by.sql` | Track horse creator exhibitor linkage |
| `034_horse_registration_unique.sql` | Unique registration number per association |
| `035_rings_divisions_setup.sql` | Ring/division `sort_order` columns; `standard_rings` + `standard_divisions` lookup tables |
| `036_class_score_type.sql` | `classes.score_type` enum (`placement` / `pattern` / `time`) and `results.raw_score` numeric column |
| `037_side_pots.sql` | Side pot tables: `side_pots`, `side_pot_classes`, `side_pot_entries`, `side_pot_payouts` |
| `038_exhibitor_document_show_type.sql` | Optional `exhibitor_documents.show_type_id` so membership/amateur/youth cards can be tagged to a specific association |
| `039_user_delete_set_null_fks.sql` | Switch `exhibitors.user_id` and `result_audit.changed_by` to `ON DELETE SET NULL` so deleting a user no longer fails on these FKs |
| `040_exhibitor_user_id_unique.sql` | Dedupe linked exhibitors and add partial unique index `exhibitors_user_id_uniq` on `exhibitors(user_id) WHERE user_id IS NOT NULL`, enforcing 1:1 between users and their exhibitor profile |
| `041_exhibitor_contact_youth.sql` | Add `phone`, `address`, `city`, `state`, `zip`, `emergency_contact_name`, `emergency_contact_phone`, `parent_guardian_name`, `parent_guardian_phone` to `exhibitors` |
| `042_trainer_registry.sql` | Add `trainers` table and `horses.trainer_id` foreign key with free-text fallback `horses.trainer_name` |
| `043_aqha_support.sql` | Add AQHA approval metadata to `shows` and create empty `aqha_standard_classes` lookup table for the official AQHA Class Code List |
| `044_aqha_workshop_tracking.sql` | Add `users.aqha_management_workshop_completed_at` for AQHA show-management workshop validation |
| `045_trainer_accounts.sql` | Add `TRAINER` role and link trainer registry rows to user accounts |
| `046_trainer_private_phone.sql` | Add private phone storage for trainer accounts |
| `047_class_templates.sql` | Original Schedule Builder seed library (templates + OPEN-style age-bracket "divisions"); superseded by 048 |
| `048_consolidate_divisions.sql` | Consolidate Divisions/Sections/Classes: add `divisions.default_score_type`, new `sections` and `standard_sections` tables, `classes.section_id`; migrate 047 brackets into sections; merge `class_templates` into `standard_divisions`; drop `class_templates` |
| `049_trainer_credentials_and_profile.sql` | Add ad-ready public profile fields (business_name, city/state/country, website, bio, socials, is_public), compliance fields (safesport_completed_at, background_check_expires_at), self-attested has_liability_insurance, plus new `trainer_registrations` table (mirrors `exhibitor_registrations` with `status` and `expires_at`) and `trainer_documents` table for headshot uploads |
| `050_first_last_name.sql` | Add required `first_name` and `last_name` columns to `users` and `trainers`, backfilled from `users.full_name` and `trainers.name`; application model events derive legacy display columns from first/last while older response fields remain available |
| `051_trainer_user_delete_cascade.sql` | Change `trainers.user_id` to `ON DELETE CASCADE` so deleting a linked trainer user removes the trainer registry row instead of orphaning it |
| `052_drop_show_requests.sql` | Drop the legacy `show_requests` table and approval flow (Show Managers now create shows directly) |
| `053_venue_creator.sql` | Add `venues.created_by_user_id` so Show Managers can delete venues they created |
| `054_class_entry_fee.sql` | Add `classes.entry_fee_cents` (default 0) to support the exhibitor self-registration fee summary; no payment is collected by the app |
| `055_show_office_charge_and_nsba.sql` | Add `shows.office_charge_cents` (one-time per horse, default 0) and seed the `NSBA` show type so per-class NSBA sanction fees (`max($3, 6% × entry_fee)`) can be auto-computed at registration time from existing `class_associations` rows |
| `056_user_email_case_insensitive.sql` | Make `users.email` case-insensitive at the unique-index level |
| `057_entries_no_duplicates.sql` | Block duplicate (class_id, horse_id) entries via a unique constraint |
| `058_relax_exhibitor_per_class.sql` | Allow the same exhibitor to enter a class on multiple horses where show policy permits |
| `059_optional_association_class_code.sql` | Make `class_associations.association_class_code` optional |
| `060_show_fees.sql` | Add `show_fees` table for non-entry fees (stall, drug, late, etc.) |
| `061_division_sections.sql` | Nest Sections under Divisions via new `division_sections` join table; tighten `classes.{division_id, section_id}` to NOT NULL with a composite FK enforcing `(division_id, section_id)` membership; mirror `standard_division_sections`. Pre-existing classes with a NULL division or section are deleted; existing valid pairs are backfilled into the join. |
| `062_horse_breeds.sql` | Multi-breed support for horses |
| `063_fix_standard_division_score_types.sql` | Backfill `default_score_type` on legacy standard_divisions rows |
| `064_seed_standard_sections.sql` | Seed generic + APHA + AQHA `standard_sections` brackets |
| `065_remove_bracket_divisions.sql` / `065_seed_standard_division_sections.sql` | Drop legacy bracket-named divisions; seed standard_division_sections pairs |
| `068_standard_classes.sql` | New `standard_classes` table — canonical per-show-type class catalog used by the Matrix setup picker. Each row pairs a class to a `(standard_division, standard_section)` cell via a composite FK to `standard_division_sections`. |
| `069_wipe_per_show_setup.sql` | **Destructive** — wipes per-show `rings`, `divisions`, `sections`, `division_sections`, `classes` and cascades (entries, results, side pots, class associations). Dev-only reset to make the Matrix setup picker's apply flow idempotent. |
| `070_seed_aqha_standard_library.sql` | Generated by `scripts/generate_aqha_standard_library_seed.py` — reseeds AQHA's `standard_divisions`, `standard_sections`, `standard_division_sections`, and `standard_classes` (~1589 classes from the 2026 AQHA Class Master Listing) via the discipline and section classifiers. Re-run the generator after `database/seeds/aqha_standard_classes.csv` changes. |
| `071_classes_division_section_cascade.sql` | Switch the composite FK `classes(division_id, section_id) → division_sections` from `ON DELETE RESTRICT` to `ON DELETE CASCADE`. The original RESTRICT broke show deletion because Postgres' non-deterministic cascade order could delete a `division_sections` row before its dependent `classes`. User-action protection (refusing to drop a membership a class still uses) still lives in `routers/sections.py` as an explicit 409. |
| `072_sanctioned_associations.sql` | Add `sanctioned_associations`, `sanctioned_association_requests`, and `show_sanctioning` tables for the show-setup wizard's Step 3. Sanctioning bodies (NSBA, WSCA, ...) are distinct from breed `show_types`; `show_sanctioning` carries a `per_class_fee_cents`. Add `shows.office_charge_basis` (`per_back_number` / `per_horse`) and `shows.shavings_ban_outside` policy bool. Seed NSBA + WSCA. |
| `073_scorekeeper_invites.sql` | Add `user_invites` table backing the Show Staff page's scorekeeper invite flow. Manager / secretary enters first/last/email; backend stores a token + 14-day expiry; invitee accepts at `/invite/{token}` and gets an auto-created SCOREKEEPER account assigned to the issuing show. Email delivery itself is a follow-up — the invite URL is returned to the issuer for manual share. |
| `074_rename_division_to_discipline.sql` | **Vocabulary rename.** `divisions` → `disciplines`, `sections` → `divisions`, `division_sections` → `discipline_divisions`, and the standard-library analogues (`standard_divisions` → `standard_disciplines`, `standard_sections` → `standard_divisions`, `standard_division_sections` → `standard_discipline_divisions`). Column renames on `classes` and `standard_classes`, plus named constraint / index renames so the schema reads consistently end-to-end. The new vocabulary: **Discipline** = riding style (Western Pleasure, Hunter Under Saddle), **Division** = age/skill bracket (Youth 14-18, Novice Amateur), **Class** = the single event (#102 Youth 14-18 Western Pleasure). |
| `075_gate_steward_role.sql` | Add `GATE_STEWARD` to the user-role check, `show_gate_stewards` assignment table (mirrors `show_scorekeepers`), and gate state on `entries`: `gate_order` (1-based order-of-go, NULL = unordered) and `gate_status` (`waiting`/`on_deck`/`in_ring`/`done`). Backs the `/gate` steward screen and the Show Staff page's gate steward assignment + invite flow. |
| `076_gate_class_progression.sql` | Gate progression moves to the class level: `classes.gate_status` (`pending`/`done`; the current and on-deck classes are derived from show order) and `entries.gate_checked_in` bool replace `entries.gate_status` from 075 (dropped, never used in production). |
| `077_gate_ready_in_progress.sql` | Widen `classes.gate_status` to `pending`/`ready`/`in_progress`/`done`. `ready` is set automatically by the check-in endpoint when every exhibitor has checked in (and reverts to `pending` on undo); `in_progress` is set explicitly by the steward when the first exhibitor enters the ring. |
| `078_default_ring_backfill.sql` | Every class gets a ring: creates a "Ring 1" for shows that have ring-less classes and no rings, then assigns every ring-less class its show's first ring. Class-creation endpoints now apply the same default; the gate enforces one in-progress class per ring. `classes.ring_id` stays nullable at the schema level. |
| `079_horse_pedigree.sql` | Add nullable free-text `horses.sire_name` and `horses.dam_name` so the class schedule and admin entry list can carry the owner/sire/dam columns a printed show program prints. |
| `080_associations_registry.sql` | **Concept split: affiliation vs show configuration.** New `associations` registry (`code`, `name`, `association_type` = `breed` or `club`, `is_active`). `show_types` had been doing two unrelated jobs — "what kind of show is this?" and "which body is this horse/person registered with?" — which forced club bodies (NSBA, WSCA) to masquerade as show types, and duplicated them again in `sanctioned_associations`. Every table storing a membership/registration number repoints from `show_types` to `associations`: `horse_registrations`, `exhibitor_registrations`, `trainer_registrations`, `exhibitor_documents`, `show_secretary_certifications` (all `show_type_id` -> `association_id`, unique constraints renamed to match). `sanctioned_associations` is folded in and dropped: `show_sanctioning.sanctioned_association_id` -> `association_id` referencing `associations`, same for `sanctioned_association_requests.approved_association_id`. NSBA/WSCA are deleted from `show_types` — they are clubs, not show types, so an NSBA-approved show is now an OPEN (or breed) show carrying NSBA club sanctioning. There is deliberately no `associations` row for OPEN: "Open" is the absence of a breed association, not a body anyone holds a membership with. |
| `129_classes_entered_by_qualification.sql` | Add `classes.entered_by_qualification`, and mark the eight Grand & Reserve classes on the existing schedule. **A Grand & Reserve Champion halter class is not entered.** The first- and second-place horses from each qualifying class are called back once those classes have been judged, so at the moment an exhibitor is filling in an entry form there is nothing to sign up for — and every one of them was sitting in the class picker, priced at $0, waiting for anybody who scrolled far enough. A column rather than a name test at the point of entry, because the name is only ever a *guess* and somebody has to be able to correct it: `rules.disciplines.entered_by_qualification` seeds the value when a class is created (the same derive-then-store shape as `score_type`), the column is the authority thereafter, and the class list screen toggles it. The backfill regex mirrors `_QUALIFYING_ONLY_RE` and is narrow on purpose — "champion" alone is not enough, since a Hi-Point champion is an award rather than a class. What this does **not** do is work out who qualified: that needs a relationship between a championship and the classes that feed it, which the app does not hold. `POST /shows/{id}/register` refuses these outright (`CLASS_BY_QUALIFICATION`) and the desk still enters them, because the office is standing there when the judge calls the horses back. |
| `130_show_fees_breed_association_only.sql` | Add `show_fees.breed_association_only`, off by default. **Whether a show's own automatic charge counts only the breed association's own classes.** Found on a real show bill: two hand-built `per_horse` rows named "APHA All Day fee" (Open/Amateur/Novice and Youth), each carrying a note reading "$45 per judge x 4 APHA judges, one horse, APHA classes only... All Breed (MNSPHC or WSCA) classes... are not included" — the secretary had worked out the scope and the arithmetic by hand because nothing on the row itself could express either. `per_judge_per_entry` (migration 125) already scopes itself unconditionally, because that unit is the breed body's own assessment (SC-125.B) by definition; this column is the same choice offered to a show's *own* invented charge, which is not always shaped that way. `backend/billing.py`'s `charge_lines` now takes the raw entry list rather than precomputed counts, so it can compute a breed-scoped horse/entry count per fee row rather than once for the whole bill. Off by default so every existing fee — including the two rows above, left untouched — keeps billing exactly as it always has until a manager ticks the box in `ShowChargesEditor`. **Superseded by 131 below** — the checkbox turned out to have no real use case and was removed. |
| `131_drop_show_fees_breed_association_only.sql` | Drop `show_fees.breed_association_only` again. There was no real case for the opt-out it offered: a show with no club sanctioning set up (most shows) has no club-sanctioned classes to exclude, so the scoping is a no-op for it either way, and every real example found (the two "APHA All Day fee" rows migration 130 was built for) wanted it on. `billing.charge_lines` now scopes every automatic charge to the breed association's own classes unconditionally — the same way `per_judge_per_entry` always has — so the column, and the checkbox in `ShowChargesEditor` that set it, had nothing left to say. Same shape as `100_drop_trainer_membership_verification.sql`: a kind or column added, tried, and reversed once the real use case turned out not to need the choice. |
| `132_office_charge_becomes_a_fee.sql` | Convert `shows.office_charge_cents` / `office_charge_basis` into an ordinary `show_fees` row, then drop both columns. The office charge was the app's only non-class charge when migration 055 added it, so it lived on the show row and was hard-coded into `build_bill`. Migration 112 then added `per_exhibitor` to `show_fees.unit` and said why in as many words: `office_charge_basis = 'per_back_number'` is "a basis for *that one* charge rather than a unit any fee can carry". This completes that generalisation -- `per_back_number` maps to `per_exhibitor`, `per_horse` to `per_horse`, and `billing.charge_lines` already billed both correctly. The point is not tidiness: a column can only be edited by its own bespoke control, so the office charge had its own box, its own state, its own save button, its own function in `billing.py` and its own line in every bill payload -- while being, to an exhibitor, one more automatic charge beside a drug fee. As a fee row it is renamable, removable and added the same way as everything else. Converted rows get `sort_order = -1` so they sort where the office charge has always rendered. **One behaviour moves with it**: every automatic charge counts only the breed association's own classes (migration 131), so the converted office charge now does too -- an exhibitor entered solely in a club's All Breed classes previously owed it and now does not. That is one rule reaching one more row rather than a new exception. |
| `133_show_sanctioning_fee_unit.sql` | Give a club's sanction fee a **unit**, and rename `show_sanctioning.per_class_fee_cents` to `fee_amount_cents` now that the name is no longer the whole story. Per class entered was the only thing a club could charge (migration 072), and it is one of several ways clubs actually charge on a real show bill — an all-day fee per horse, a per-judge assessment per horse, a card fee per exhibitor. A secretary meeting one of those had the same two options they had before migration 131 scoped the automatic charges: work the arithmetic out by hand into a flat amount, or leave the money off the app. `fee_unit` takes `per_entry` (the default, and the pre-133 behaviour), `per_exhibitor`, `per_horse`, `per_judge_per_horse` or `per_judge_per_exhibitor` — the same vocabulary as `show_fees.unit`, priced through the same `billing.charge_multiplier`, because "per judge, per horse" must not mean two things depending on whose fee it is. `per_judge_per_entry` is deliberately **not** offered: that is the breed body's own per-entry assessment (APHA SC-125.B and its kin), which belongs to the show's fee catalog where migration 125 put it, and a club billing per class entered is `per_entry`. Every unit counts only the classes that club approves (`class_sanctioning`, migration 113), which is migration 131's rule read from the other side. Billing splits accordingly: `sanction_rates` returns the `per_entry` clubs, whose money rides on each class line, and `billing.sanction_charge_lines` returns the rest as one itemised charge per exhibitor; a club can only reach one of the two, and both ends filter so it cannot be charged twice. `build_bill` gains `sanction_lines` and `class_sanction_total_cents`, with `sanction_total_cents` still the sum of both so every screen reading it keeps footing. Set in setup Step 6 beside the club and its classes; the rename is guarded on the column name so the migration re-runs cleanly. |
| `139_show_marquees.sql` | New table `show_marquees` — what the marquee along the bottom of the show's live screens carries. It had only ever carried the posted results, and a show office has other things to tell a room ("Class 22 has moved to Ring 2", "Lunch until 1:00") that meant walking over to the TV. One row per show, keyed on `show_id`: `mode` (`results` default / `message` / `both`), `message` (one line, ≤500 characters by CHECK), `updated_at`, `updated_by_user_id`. **No row is `results`**, which is what every show had before. The message is **kept when the mode goes back to `results`**, so an announcement can be taken down and put back up without retyping it. **A table rather than columns on `shows`**: it changes through the day, nothing in setup asks about it, and `routers/shows.py` builds the show payload by hand, so a column there would ride on every show read in the app for one screen. Written by `PUT /shows/{id}/marquee` (show office), which refuses a message mode with nothing typed; read by the public `GET`, which reports `effective_mode` — falling back to `results` if such a row ever exists anyway, since a marquee must never scroll a blank band. Defaults and both CHECKs are stated outside the `CREATE TABLE`, and `create_all` won the race again: the dev backend hot-reloaded the model first and the migration logged `relation "show_marquees" already exists, skipping`. Backward-compatible (`CREATE TABLE`), so it goes to production before the code. |
| `140_exhibitor_office_records.sql` | Add `exhibitors.email` and `exhibitors.created_by_user_id`. Every exhibitor record had been made one of two ways -- somebody created an account, or somebody seeded test data -- so `GET /exhibitors/names` filtered to `user_id IS NOT NULL` and the desk's add-somebody form said an exhibitor "needs an account before they can be entered". That is not a thing a secretary can do for a walk-up standing at the counter with a paper entry blank. **`created_by_user_id`** records the staff member who typed the person in, the same column `horses.created_by_user_id` already carries for the same reason, and it is what tells a real accountless person apart from the accountless seed data the pickers exclude -- so the office types somebody in once rather than once a weekend. **`email`** is the address taken at the counter and **never a login**: `phone` has always lived on `exhibitors` but an email lives on `users`, which an office record has none of; once a record is linked to an account that account's address is the authority. Its second job matters later -- when the person does create an account there are two rows for one person, and matching on name alone is a guess (a name is not proof of identity), while an address the office wrote down matching the one somebody signed up with is a good enough reason to *ask*. Staff still press the button. Both columns are nullable with no default, plus partial indexes on `created_by_user_id` and `lower(email)`, so the running release ignores them and this is safe to apply before the code. |
| `141_show_bill_imports.sql` | New table `show_bill_imports` — the record of the model reading a show's own printed show bill, shaped after `document_extractions` and for the same reason: **the model suggests and a person saves**. The upload writes a `pending` row and the read runs in the background, because a twenty-page bill takes minutes; a pending row older than the read could take is reported as failed by the reader rather than by a sweeper. `extracted` is the read, `accepted` the reviewed payload the show was created from, `show_id` the show. The file is kept so creating the show can put it on file as that show's SHOWBILL document (`showbill_source` stays `generated`). Defaults and the status CHECK are stated apart from the `CREATE TABLE`, because startup's `create_all` made the table first on dev — exactly the migration-114 case. |
| `145_show_registration_profiles.sql` | New tables `show_registration_profiles`, `show_registration_horses`, `show_registration_memberships` — **one show's copy of an exhibitor's profile**. The registration wizard's first three steps wrote the profile itself, so *Remove* on a horse at one show took it off the profile and every other show's picker, and a phone number corrected for one weekend was rewritten everywhere. Now the profile only prefills a registration and is never written by it. **Each step follows the profile until it is changed**: `details_saved_at` / `memberships_saved_at` / `horses_saved_at` NULL means the step reads the profile live, set means the rows here are the answer — including none. That is why no backfill was needed: every registration made before this follows the profile, which is what it always did. One row per `(show_id, exhibitor_id)`, keyed on the pair rather than on `show_entries` because the three steps come before sign-up creates that row. `show_registration_horses.relationship_to_owner` is copied from `exhibitor_horses` when the list is taken. Read only through `backend/registration_profile.py`. New tables only, so safe to apply before the code. |
| `151_association_point_systems.sql` | **Seeds the associations' own points charts** as GaitDesk standard systems (`company_id` NULL — every company may choose them, only an admin changes them): *APHA Points (SC-060)* (2022 text; APHA's 2023–2026 rule changes did not amend SC-060), *ApHC National Points (Rule 701)* (2026 Handbook), *FQHR Points* (2026 Rule Book), *NSBA Points (traditional)* (NSBA Rulebook rule 42, 2026 — checked cell by cell against the printed chart) and *NSBA Year-End Points* (rule 42 plus a base point per entry beaten, counting at most 11 — rule 427 confirms base points count toward year-end awards; the formula and the 11-entry cap are from NSBA's January 2024 announcement. Not modelled: rule 427's 7-point award minimum, 427.a's Longe Line top-five rule, rule 430's tie-breakers, and 427's per-class, per-horse accumulation in Open classes), *WSCA Color Points* and *WSCA Championship Show Points* (Official Rulebook 2025–2027, rules 11 and 12). Each carries its association and cites its rule and edition in `notes`. **AQHA is not seeded** — its rulebook could not be read from an American source — and MNSPHC publishes no chart. Generated by a script that checks every row against migration 150's place limit and the NSBA year-end chart against NSBA's own worked example. Fixed ids; a standard system of the same name is left alone, so re-running never overwrites an admin's correction. Data only |
| `152_point_award_ranges.sql` | Drops CHECK `ck_point_system_awards_place_within_class` — **a chart's row is a range of class sizes** and may pay as many places as the largest class in it. A row runs from its `min_entries` to one below the next row's, so a 5–9 row pays down to 9th; the open-ended last row pays at most its first size. The top of a range is another row, which a CHECK cannot see, so the rule lives in `high_point.place_limits` and the router. Every row 150 allowed is still allowed. Backward-compatible |
| `153_show_point_charts.sql` | Adds `point_systems.show_id` (FK `shows`, `ON DELETE CASCADE`) — **a show may keep a points chart of its own**, copied from a template (or built from scratch) on its High Point page. CHECK `ck_point_systems_one_owner` (`show_id IS NULL OR company_id IS NULL`), a partial unique index `point_systems_one_per_show`, and the name index widened to `point_systems_owner_name_uniq` on (company, show, name) so a show's copy may keep the template's name. `show_point_systems.point_system_id` goes from RESTRICT to NO ACTION (found by what it joins, not by name), so deleting a show removes the choice and the chart in one statement. Backward-compatible |
| `154_show_setup_skips.sql` | New table `show_setup_skips` (`show_id` FK `shows` CASCADE, `step` TEXT, `skipped_by_user_id`, `skipped_at`; PK `(show_id, step)`) — **what the show office said does not apply** in setup: the skippable steps, plus `sidepots`, declined on its own inside the Futurities & Side Pots step. Checked by the router rather than a CHECK, so a newly skippable step needs no migration. Counts only while the step is empty, decided on read. The wizard folds a skipped step away and the show dashboard greys out a declined feature's tile. Backward-compatible |
| `155_class_card_types.sql` | Adds `classes.card_type` (CHECK `placing` / `scored` / `equitation` / `timed`, nullable) — **how each class is placed, as the office names it**, set on setup Step 8, Scoring. Written with `score_type` (placing → placement, scored and equitation → pattern, timed → time); NULL, or a value `score_type` no longer agrees with, is derived by `backend/card_types.py`. Adds `judging_systems.card_type` (CHECK `scored` / `equitation`, nullable) and classifies the three sheets on file: cow work scored, the two equitation sheets equitation. Backward-compatible |
| `156_show_company_on_shows.sql` | Adds `shows.company_id` (FK `show_companies`, `ON DELETE SET NULL`, indexed `shows_company_idx`) — **a show is run by a show company, and everyone in the company works it**. Office access is a per-show `show_managers` / `show_secretaries` row **or** membership of the show's company (`backend/show_access.py`, which every access check reads), so adding somebody to the company reaches every show it runs and removing them takes them off every one; the per-show rows stay for a guest from outside the company and for a show with no company. **Not backfilled** — a guess from the creator's companies today would widen who can open an old show — so an existing show stays NULL, reached exactly as before, until its office picks a company on setup Step 1; a new show gets its creator's company. SET NULL rather than CASCADE, and deleting a company pins its staff onto its shows first (`pin_company_shows`). Backward-compatible: goes to production before the code. |
| `157_company_self_cancel_cutoff.sql` | Adds `show_companies.self_cancel_days_before` (INTEGER NOT NULL DEFAULT 0, CHECK 0–90) — **how late an exhibitor may cancel their own registration is the show company's choice**: 0 is until the show starts, N is until N days before the first day, inclusive. Read per request through `shows.company_id` (migration 156) by `cancellations.self_cancel_days_before`, never copied onto the show; a show with no company reads 0. Set on My Company (`PUT /my-company/{id}/settings`) or by an admin (`PATCH /show-companies/{id}`). Backward-compatible: goes to production before the code. |
| `159_show_self_entry_cutoffs.sql` | Adds `shows.self_entry_closes` (TEXT, nullable, CHECK `class_start` / `show_start`) and restates the COMMENT on `shows.entry_deadline` — **two registration questions every show answers**: the last day to sign up online (`entry_deadline`, which migration 123 kept as records only and which now closes new sign-ups, inclusive) and until when exhibitors enter and scratch their own classes. Neither is required by a constraint — a show is built over several sittings and the show bill import creates one before anybody is asked — but both are required to publish (`routers/shows.update_show`). NULL is not answered and reads as what the app did before: sign-up open until the show starts, class doors open until each class starts. Not backfilled. Read through `backend/self_entry.py`. Backward-compatible: goes to production before the code. |
| `158_marquee_high_point.sql` | Widens `ck_show_marquees_mode` to take **`high_point`**: the live screens' marquee can scroll the high point standings, a line per division, beside the results, the message, or both (migration 139). One value on the CHECK and nothing else — dropped and re-added, so it re-runs cleanly. `PUT /shows/{id}/marquee` refuses it at a show with no `show_point_systems` row (no chart, no standings), and the public `GET` reports `effective_mode: results` if the chart is taken away afterwards, since a marquee must never scroll a blank band; the payload also carries `high_point_available` so the Results Board page can offer the mode or say why not. Backward-compatible (a wider CHECK the running release never writes into), so it goes to production before the code. |
| `160_show_desk_inspections.sql` | Adds `shows.requires_membership_card_check`, `shows.requires_horse_age_check` and `shows.requires_registration_papers_check` (BOOLEAN NOT NULL DEFAULT true): which of the other desk sign-offs this show's office does, beside migration 138's health originals. Plenty of shows never look at registration papers, and the desk handed them a red row per horse per association that nobody there would clear. One column per check, because an Open show may check foaling dates for its two-year-old classes and no papers at all. Defaults true, which is what every show already did. **False drops the check from the desk entirely** — not built, not listed, not counted — unlike the health originals, whose sign-off clears the horse's health flag even where the show did not ask for one; a card, age or papers sign-off only records. Sign-offs already in `show_verifications` stay and come back if the check is turned on again. Asked on the Paperwork step's *Checked at the registration desk* card. Backward compatible: production database first, then the code. |
| `161_back_number_per_horse.sql` | Adds `shows.back_number_per` (TEXT NOT NULL DEFAULT `exhibitor`, CHECK `exhibitor` / `horse`) and the table `show_horse_numbers` (`show_id`, `horse_id` both `ON DELETE CASCADE`, `back_number`, `preferred_back_number`; unique on (show, horse) and on (show, back_number)). **A back number per horse**, for the shows that number horses rather than people — APHA SC-160.D. Keyed on the horse alone, so two exhibitors on one horse wear one number. A show reads `show_entries.back_number` or `show_horse_numbers` according to the column, never both, so switching keeps the other kind's numbers to come back to. Read through `backend/backnumbers.py`. Backward-compatible: production database first, then the code. |
| `162_gate_no_show.sql` | Adds `entries.gate_no_show` (BOOLEAN NOT NULL DEFAULT false). **A no-show at the gate**: the steward called for the rider and they did not come. Not a scratch — the entry stays `ENTERED` and on the bill — but the class is ready without them, the scribe screens do not list them, and neither the APHA placing-depth check nor a high-point chart's class size counts them. Never true together with `gate_checked_in`. With it, `classes.gate_status` stops storing `ready`, which is derived from the riders (`backend/gate_rules.py`). Backward-compatible: production database first, then the code. See `docs/design/gate.md`. |
| `163_venue_zip.sql` | Adds `venues.zip` (TEXT, nullable, like every zip column here — a ZIP+4 or a postal code is not a number). The pin beside a show now opens the venue in a maps app, searching for its name and its one-line address (`venue_address` on the show payload), and a fairground on a county road lands in the wrong town without a zip. The same release **stops mapping `venue_admins`** (migration 003): Edit Venue's *Show Secretaries for this Venue*, which granted nothing — a secretary works a show through `show_secretaries` or its company. The table is not dropped here, because the release still running maps it; a DROP is the contract half, and migration 215 is it. Backward-compatible: production database first, then the code. |
| `164_gaitdesk_contact_messages.sql` | Adds the table `gaitdesk_contact_messages`: **messages to GaitDesk itself** from the public `/contact` page, read by ADMINs at `/admin/contact-messages`. The app had a contact form for each show's office (091) and none for GaitDesk. Columns `topic` (a key of `TOPICS` in `routers/gaitdesk_contact.py`, no CHECK so a new topic is not a migration), `sender_name`, `sender_email`, `sender_phone`, `organization`, `subject`, `message`, `status` (CHECK `new` / `read` / `archived`, named the same in the model for the create_all race), `sender_user_id` (from the session, never the body; SET NULL), `handled_by_user_id` (SET NULL), `handled_at`, `created_at`. Stored first and then emailed to every admin best-effort, like an upgrade request (144). A new table and nothing else: production database first, then the code. |
| `165_trainer_registry_tiers.sql` | **Trainer Registry plans** — Basic (free) and Pro ($10 a month or $100 a year); see "Exhibitor and trainer records" in `docs/design/accounts.md`. Adds to `trainers`: `zip_code` (where they work, for the near-me search; never public), `disciplines` (TEXT[], from `trainer_registry.TRAINER_DISCIPLINES`, no CHECK), `video_urls` (TEXT[]) and `rate_sheet` (JSONB list of service / price / details — advertised prices, never charges), `pro_until` (DATE: Pro on through it, Basic after — derived, no tier column) and `pro_plan` (CHECK `monthly` / `annual`). Widens `trainer_documents.document_type` to `HEADSHOT` / `LOGO` / `PHOTO`, with one logo per trainer by partial unique index. New tables `trainer_pro_requests` (one per trainer, CHECK on `plan`; recording Pro deletes it) and `trainer_leads` (Contact Trainer messages, stored then emailed). The app takes no payment: an admin records `pro_until` once billed. All additive — defaulted or nullable columns, new tables, a widened CHECK — so production database first, then the code. |
| `166_class_is_free.sql` | Adds `classes.is_free` (BOOLEAN NOT NULL DEFAULT false) and the CHECK `ck_classes_free_has_no_fee` (`NOT is_free OR entry_fee_cents = 0`). **A class the show office made free**: no class fee, no club sanction fee on it, and no automatic charge counts its entries, so somebody entered only in free classes owes nothing — `billing.is_free_class`; see "Automatic charges and the classes they count" in `docs/design/billing.md`. A side pot buy-in still applies; a futurity class cannot be made free. Backward-compatible: production database first, then the code. |
| `167_class_high_point_eligible.sql` | Adds `classes.high_point_eligible` (BOOLEAN NOT NULL DEFAULT true). **A class the office leaves out of high point**: still judged and posted, but `high_point.load_cards` adds nothing from it — at the show and in every circuit. TRUE by default, so no standing moved. See "High-point standings" in `docs/design/live-boards-and-high-point.md`. Backward-compatible: production database first, then the code. |
| `168_show_company_plans.sql` | Adds `show_companies.plan` (TEXT NOT NULL, CHECK `basic` / `pro`). **GaitDesk Basic or GaitDesk Pro**, each charged per exhibitor on a show's roster; what each includes and costs is `show_companies.PLANS`, and a `show_company_features` row is now an add-on. Added with default `pro`, so **every existing company is grandfathered onto Pro**, then the default becomes `basic` for every company after. See "Plans" in `docs/design/companies.md`. Backward-compatible: production database first, then the code. |
| `169_free_plan_pro_plus_company_crew.sql` | Widens `ck_show_companies_plan` to `free` / `basic` / `pro` and makes `free` the default (existing companies keep their plan). Adds **`show_company_plan_changes`** (every change of `plan`, with who made it — what a show is priced from; seeded with one row per company dated 1970), **`show_company_subscriptions`** (a paid **Pro+** year: `starts_on`, `ends_on`, `price_cents`, payment method and reference, `renewal_reminder_sent_at`), **`show_company_crew`** (a company's scribes and gate stewards, unique per company and user) and `user_invites.company_id` (an invite from My Company). See "Plans" and "Membership" in `docs/design/companies.md`. Backward-compatible: production database first, then the code. |
| `170_retire_feature_switches.sql` | **Empties `show_company_features`.** Every paid feature is in GaitDesk Pro and Pro+, so a company has a feature through its plan and no other way; a Free or Basic company that had a switch on lost that feature, a Pro or Pro+ company nothing. The table stays because the release before still reads it — dropping it is a later contract release. Backward-compatible: production database first, then the code. |
| `171_pro_plus_payment_received.sql` | Adds `show_company_subscriptions.payment_received_on` (DATE, nullable): **the day a Pro+ year was paid for, NULL while it is owed**, so a GaitDesk admin can start a year without a payment (or give one away, at a price of 0). Existing years are backfilled as paid on the day they were recorded. See "Plans" in `docs/design/companies.md`. Backward-compatible: production database first, then the code. |
| `172_stripe_payments.sql` | **Online payments through Stripe.** `trainers.stripe_customer_id` / `stripe_subscription_id` (a Pro subscription; each paid renewal moves `pro_until`); `show_companies.stripe_account_id`, `stripe_charges_enabled` and `pass_card_fees` (the company's own Stripe account — made with Accounts v2, configured as v1's Standard — and whether credit card payers pay the fee); `show_payments.card_fee_cents` and `stripe_payment_intent_id` (unique where set — an exhibitor's online payment, with the fee kept out of `amount_cents`); new `gaitdesk_invoices` and `gaitdesk_invoice_lines` (what GaitDesk invoices a show company, net 30, priced off the usage statement; kept with `company_name` if the company is deleted); new `stripe_events` (each webhook event applied once). All backward-compatible. See `docs/design/payments.md`. |
| `173_pro_plus_purchase_and_settle_up.sql` | **Pro+ bought up front, and a show settled before the next.** `show_company_subscriptions.stripe_payment_intent_id` (unique where set — one year per payment) and `card_fee_cents`; `show_companies.pro_plus_payment_intent_id` / `pro_plus_payment_pending_at` (a bank payment for a year on its way); `show_companies.settle_shows_from` (DATE, NOT NULL, defaulted to the day it was added — the first show end date a company must pay for before setting up another). Backward-compatible. See `docs/design/payments.md`. |
| `178_back_number_per_pair.sql` | **A back number per exhibitor-and-horse pair**, the third answer to `shows.back_number_per`. Widens `ck_shows_back_number_per` to `exhibitor` / `horse` / `pair` (dropped and re-added, so it re-runs cleanly) and adds the table `show_pair_numbers` (`show_id`, `exhibitor_id`, `horse_id` all `ON DELETE CASCADE`, `back_number`, `preferred_back_number`; unique on (show, exhibitor, horse) and on (show, back_number)). An exhibitor with three horses wears three numbers, as at a horse-numbered show, but two exhibitors on one horse wear two. Its own table, like 161's, so each kind keeps its numbers when a show switches. An exhibitor merge folds these rows rather than letting the cascade take them. Read through `backend/backnumbers.py`. Backward-compatible: production database first, then the code. |
| `184_show_notes.sql` | **General show notes.** Adds `shows.public_notes` (for exhibitors: Show Details and the generated show bill) and `shows.office_notes` (the office's own: Step 1 and the office's show dashboard), both nullable TEXT. `office_notes` is never on the public show payload — it is read through `GET /shows/{id}/office-notes`, behind `show_access`. Backward-compatible. |
| `189_show_bill_checks_to_office_notes.sql` | **A show set up from its show bill no longer waits on an Accept per doubt.** Copies every `show_bill_checks` row nobody accepted onto the end of its show's `office_notes`, under *Left to check from the show bill:*, in step order, held to 20,000 characters; a show whose notes already carry the heading is skipped, so it re-runs cleanly. From this release the doubts about a read are written into the office notes when the show is created (`showbill_draft.py`). Data only: the table stays, unmapped, until migration 215 drops it. Backward-compatible: goes to production before the code. See `docs/showbill-import.md`. |
| `188_company_plan_upgrades.sql` | Widens `ck_show_company_grants_kind` to `comp` / `trial` / `upgrade`, adds `ck_show_company_grants_upgrade_plan` (an upgrade is to `pro`) and restates the COMMENT on `show_company_grants.kind` — **a free upgrade: GaitDesk Pro's features while the company still pays for its own plan**. Read through `show_companies.effective_plan`; `usage_statement` prices the show at the company's own plan. Lifts only a plan that sets up shows, and never a Pro+ freeze. CHECK only, no row changes. Backward-compatible: goes to production before the code. See "Comps, trials and free upgrades" in [design/companies.md](design/companies.md). |
| `187_show_bill_checks.sql` | Creates `show_bill_checks` — **what a show created from its show bill still has to have checked**: one row per doubt about the read, against its setup step and the record and field it is about (`target_type` / `target_id` / `field`, the value as created in `value`), with `accepted_at` / `accepted_by_user_id`. Open until accepted, or until its field changes or its row is deleted (decided on read); **a show cannot leave DRAFT while one is open** — until 189, which retired the checks into office notes. States `id` / `created_at` defaults and both CHECKs in their own statements, since startup `create_all` may build the table first. New table: backward-compatible, goes to production before the code. See `docs/showbill-import.md`. |
| `186_all_day_fee_units.sql` | Widens `show_fees_unit_check` with `all_day_per_horse` / `all_day_per_exhibitor` / `all_show_per_horse` / `all_show_per_exhibitor` and restates the COMMENT on `show_fees.unit` — **an All Day fee caps class entry fees**, a fourth billing family. Where the class entry fees it covers (its `show_fee_classes` list, club-sanctioned classes included) come to more than it, `billing.all_day_lines` charges it instead of them, per horse or per exhibitor, per show day or for the whole show. It was `flat` and billed nobody. CHECK only, no row changes unit. Backward-compatible: goes to production before the code. See "All Day fees" in `docs/design/billing.md`. |
| `185_self_entry_office_only.sql` | Widens `ck_shows_self_entry_closes` to `class_start` / `show_start` / `office_only` and restates the COMMENT on `shows.self_entry_closes` — **a third answer to how late exhibitors enter and scratch their own classes: never.** The show office makes every class entry and scratch; exhibitors still sign up online. Read through `backend/self_entry.py` (`self_entry_statuses` is empty for it). CHECK only, no data change. Backward-compatible: goes to production before the code. |
| `183_show_discussion_board.sql` | **A public discussion board for every show.** New tables `show_board_posts` and `show_boards`. A post: `show_id` CASCADE, `parent_id` (self, CASCADE; one level of replies, enforced in the router), `category` (CHECK `general` / `question` / `callout` / `update` / `lost_found`), `body` (CHECK 1–2000 characters), `is_anonymous`, `author_user_id` and `author_exhibitor_id` (SET NULL), `author_kind` (CHECK `visitor` / `member` / `exhibitor` / `trainer` / `office` / `gaitdesk`), `author_name`, `pinned_at` / `pinned_by_user_id`, `hidden_at` / `hidden_by_user_id`, `deleted_at`, `created_at`. CHECK `ck_show_board_posts_visitor_not_anonymous`. **The author is taken from the session, and on an anonymous post is kept for a GaitDesk admin only.** `author_kind` and `author_name` are snapshots of who the poster was at this show. Partial indexes for a show's threads newest first and for each thread's replies. `show_boards` is one row per show, `mode` (CHECK `open` / `signed_in` / `closed`); no row is `open`, and it is its own table for migration 139's reason. Defaults and CHECKs are stated outside the `CREATE TABLE`s. It was numbered 181 first and renumbered, since 181 and 182 were taken by work in progress alongside it, so the dev branch also has a stale `181_show_discussion_board.sql` row in `_migrations`. Backward-compatible (new tables): production first, then the code. See [design/discussion-board.md](design/discussion-board.md). |
| `190_show_fee_early_deadline_time.sql` | **An hour on an early rate's reserve-by date.** Adds `show_fees.early_deadline_time` (TIME), the venue's wall-clock printed as typed, with a CHECK that a time has a day. Display precision only, like `futurities.entry_deadline_time`: the rate still turns on the day. Backward-compatible. |
| `191_class_numbers_as_printed.sql` | **A show read off its bill keeps the bill's class numbers.** Adds `shows.class_numbers_as_printed` (BOOLEAN NOT NULL DEFAULT false), set by the show bill import when the bill printed numbers; such a show's `class_number`s are stored as printed and never renumbered. Running-order shows (the rest) now leave a class entered by qualifying unnumbered (`''`). See `backend/class_numbers.py`. Backward-compatible (additive column with a default): production first, then the code. |
| `192_team_entries.sql` | **Team classes, and the riders on a team.** Adds `classes.team_size` (SMALLINT NULL, CHECK 2–12): ridden by a team of that many riders — Tandem Bareback 2, 4-In-A-Line 4 — seeded from the class name at creation (`rules.disciplines.team_size`) and the office's to correct; existing classes are not backfilled. Creates `entry_team_members` — the riders on a team entry other than the one who entered it: `entry_id` CASCADE, `exhibitor_id` CASCADE, `horse_id` SET NULL (NULL = rides the team's horse), `position` (from 2), unique on (entry, exhibitor) and (entry, position). The entry stays the team's — its exhibitor, horse, back number and one fee are the entering rider's. States `created_at`'s default and the CHECK in their own statements, since startup `create_all` may build them first. New table and nullable column: backward-compatible, production first. See `backend/teams.py`. |
| `193_saddle_club_high_point.sql` | **Saddle clubs, and saddle-club high point.** Widens the `associations` type CHECK (renamed `ck_associations_type`) to `breed` / `club` / `saddle_club` and adds `member_of_association_id` (WSCA) and `created_by_user_id`; a saddle club is kept out of every list that means a sanctioning body. Drops NOT NULL on `exhibitor_registrations.member_number` and `show_registration_memberships.member_number` — a saddle club issues none. New: `show_club_points` (a show keeps club standings: `clubs_per_rider` 1–5, `team_rule` `each_rider`/`entrant`/`none`), `show_club_point_clubs` (the clubs competing), `show_entry_clubs` (a rider's club(s) at a show, one primary — partial unique index), `entry_rider_clubs` (a team seat riding for a rider's other declared club). Backward-compatible: production first. See `backend/club_points.py`. |
| `194_stall_periods.sql` | **Stall periods, what a stall line sells, and a stall per horse.** New `show_stall_periods` (a window a stall is sold for — full show, pleasure days, games days: `name`, `move_in_date` + optional `move_in_time`, `move_out_date` + optional `move_out_time`, optional `move_out_note` such as "1 hour after your last class", `sort_order`; CHECK move-out on or after move-in; wall-clock at the venue like `shows.stalls_open_*`). On `show_fees`, read only on a `per_stall` line: `stall_kind` (`horse` / `tack` / `add_on`, NULL = read from the line by `stabling.stall_kind_of`, so nothing is backfilled), `stall_period_id` (FK SET NULL; NULL is the whole show) and `horses_per_tack_stall` (SMALLINT 1–20, the horse stalls in the same period each tack stall needs). `shows.stall_per_horse_required` (BOOLEAN NOT NULL DEFAULT false): every horse entered needs its own stall — flagged, never refused. Defaults and CHECKs in their own statements for the `create_all` race. New table and nullable or defaulted columns: backward-compatible, production first. See `backend/stabling.py`. |
| `195_move_in_details.sql` | **When Early Move-In Pass holders move in.** (Move-in notes were drafted here on the show, `shows.move_in_notes`, and became each stall period's in 199 before either was released; production never has the show column.) `show_fees.move_in_date` (DATE NULL) / `move_in_time` (TIME NULL, CHECK `ck_show_fees_move_in_time_has_date`): the day and optional hour holders of a per-stall line may move in — the Early Move-In Pass's own move-in, venue wall-clock like `stalls_open_*`. Nullable columns and an additive CHECK: backward-compatible, production first. |
| `196_pass_per_exhibitor.sql` | **An Early Move-In Pass priced per exhibitor.** `show_fees.one_per_exhibitor` (BOOLEAN NOT NULL DEFAULT false): an add-on such as the pass booked at most once per exhibitor (sign-up refuses more with `ONE_PER_EXHIBITOR`) and priced per exhibitor rather than per stall — the show's choice for each pass. Billing is unchanged (rate × a quantity of 0 or 1). The Lodging step now offers a pass per stall period, coded `early_move_in_<period>` with the period's id; `early_move_in` stays the whole show's. A defaulted column: backward-compatible, production first. |
| `197_account_adjustments.sql` | **Office adjustments to what an exhibitor owes.** New `show_account_adjustments` (`show_entry_id` CASCADE, `amount_cents` signed and non-zero — positive a charge, negative a credit — `reason` 1–200 characters printed on the bill, `recorded_by` / `recorded_by_name`, `created_at`). On `billing.build_bill`'s `adjustment_lines` and in its `total_cents`; not a payment (a refund is a negative `show_payments` row). The office also sets an exhibitor's bookings (`PUT /shows/{id}/accounts/{exhibitor_id}/reservations`), which needs no table. Defaults and CHECKs in their own statements for the `create_all` race. A new table: backward-compatible, production first. |
| `198_stall_types.sql` | **A stall line is a box, tie or tack stall.** `show_fees.stall_kind`'s CHECK becomes `box` / `tie` / `tack` / `add_on` (NULL still read from the line by `stabling.stall_kind_of`); migration 194's `horse`, only ever on dev, becomes `tie` where the line names a tie stall and `box` otherwise. The Lodging step prices each stall period's three stall types on their own. The old CHECK is dropped before the update, since it does not allow the new values. Idempotent and backward-compatible: production first. |
| `199_period_move_in_notes.sql` | **Move-in notes by stall period.** Adds `show_stall_periods.move_in_notes` (TEXT NULL): what exhibitors should know about moving in for that period, printed with it — each period can have different instructions. (A dev database that ran the drafts of 195 and 199 had the show-level notes carried into each show's first period and that column dropped; the released files add only this column.) Idempotent and backward-compatible: production first. |
| `200_desk_checkout.sql` | **An exhibitor checking out at the desk.** `show_entries.checked_out_at` (TIMESTAMPTZ), `checked_out_by` (FK `users`, SET NULL) and `checked_out_by_name` (TEXT, kept beside the id as on a payment): when the show office marked them out at the desk's *Checkout*, after adding any charge still owed (an office charge, 197). A record, never a gate; an undo clears all three. Nullable columns: backward-compatible, production first. |
| `201_show_bill_import_documents.sql` | **A show bill read together with the show's other papers.** New table `show_bill_import_documents` (FK `show_bill_imports`, CASCADE): the supporting documents an upload carries beside the bill — a rules and information sheet, a futurity sheet, a stall form — in the order chosen (`position`, unique per import), with their bytes, type and name, as the bill keeps its own. The model reads them all in both passes, the bill first. The bill itself stays on `show_bill_imports`, unchanged; these are not put on file with the show. A new table: backward-compatible, production first. |
| `202` | **Withdrawn before release** (2026-11-19). It was `show_bill_reviews`, the show-bill reader's doubts as items to dismiss on each setup step; the reader no longer raises any (see `showbill-import.md`). The number is skipped; dev's table and `_migrations` row were removed by hand. |
| `203_pass_move_in_end.sql` | **When an Early Move-In Pass's window ends.** `show_fees.move_in_end_date` (DATE NULL) / `move_in_end_time` (TIME NULL): the day and optional hour the pass's move-in window closes — WSCA's priority pass moves trailers in "from 2 PM to 4 PM" — venue wall-clock like `move_in_*`. CHECKs: an end time needs its day (`ck_show_fees_move_in_end_time_has_date`), and an end needs a start on or before it (`ck_show_fees_move_in_end_after_start`); the hours on one day are checked by `show_fees._check_move_in`. The pass's own wording is the row's existing `notes`, which the Lodging step now edits. Nullable columns and additive CHECKs: backward-compatible, production first. |
| `204_venue_rings.sql` | **The rings and arenas at a venue, kept for the next show there.** New table `venue_rings` (`venue_id` CASCADE, `name`, `sort_order`, `created_at`), unique on `(venue_id, lower(btrim(name)))`. Adds `rings.venue_ring_id` (FK SET NULL, indexed): which venue ring a show ring is, NULL for a ring this show alone runs. A show keeps rings of its own — classes, the gate and history point at `rings` — and copies the venue's: when it is created at a venue, when a venue is picked for a show with no rings, and when its first class needs a ring (in place of the "Ring 1" default). A ring added on Step 1 at a show with a venue goes on the venue's list too. `create_all` won the race on dev: the table existed before the migration ran. New table and nullable column: backward-compatible, production first. See `backend/venue_rings.py`. |
| `205_time_side_pots.sql` | **A side pot paid on time, in D splits, bought into one run at a time** — the barrel sidepot ("$1,000 Added SIDEPOT 5D Barrels", times "taken from age division run", half-second splits, 75% payout). `side_pots.scoring_method` gains `fastest_time`; new `added_money_cents` (any pot: added to the pool on top of the buy-ins' payback, not part of what the show keeps), `d_count` (1-10), `d_split_ms` (how far apart the D lines are behind the fastest time) and `d_percents` (each D's share of the pool, fastest first, summing to 100 — NULL takes `schemas.default_d_percents`). `side_pot_entries.entry_id` (FK `entries`, **CASCADE**) is the run a time pot's buy-in is for, NULL for a per-exhibitor pot; `side_pot_payouts.entry_id` (SET NULL) and `d_number` record which run a payout paid and in which D. The one-row-per-exhibitor UNIQUEs on buy-ins and payouts become partial unique indexes (`... WHERE entry_id IS NULL` on buy-ins, `... WHERE d_number IS NULL` on payouts — not `entry_id`, which a scratched run sets NULL), with `(side_pot_id, entry_id)` unique for runs. The three new integer columns are added `NOT NULL DEFAULT` in one statement (0, 1, 500), never a later `SET NOT NULL`, which `release.ps1` refuses. Backward-compatible: production database first, then the code. The money is `side_pot_time.py`; the rules are in [design/side-pots-and-futurities.md](design/side-pots-and-futurities.md). |
| `206_self_entry_closes_on_date.sql` | Adds `shows.self_entry_closes_on` (DATE, nullable), widens `ck_shows_self_entry_closes` with `on_date`, and restates both COMMENTs — **how late exhibitors enter and scratch their own classes can be a date.** Step 1 offers *Until each class starts*, *Never — the show office does it*, and *Until a date* (a date box appears once it is picked) in place of *Until the show starts*. The class doors stay open while the show is PUBLISHED or ACTIVE and today is on or before the day (inclusive), with each class's own rules on top; `self_entry.class_entry_open`. The day is required with the answer and may be no later than the show's last day (422 on create and update); any other answer clears it. Backfills the existing `show_start` answers to `on_date` with the day before the show's first day. `show_start` stays legal and is still read, so the running build can keep writing it during the release. Backward-compatible: goes to production before the code. |
| `207_general_stalling_notes.sql` | **General stalling notes.** Adds `shows.stalling_notes` (TEXT NULL): the stall rules every exhibitor who stalls must know whichever stall period they book, typed at the top of the Lodging step and printed above the periods (Show Details, the show bill, the sign-up form). The show bill reader's shared stall rules (`stall_notes`) land here instead of the first period's `move_in_notes`. Idempotent and backward-compatible: production first. |
| `208_team_points_in_divisions.sql` | **Whether team classes count toward individual high point is the show's call.** Adds `shows.team_points_in_divisions` (BOOLEAN NOT NULL DEFAULT false). Off — the rule since migration 192 — a team class earns Team High Point only. On, every rider on a placed team also earns the placing's points in the team class's division standings, with the horse they rode (the team's own horse where they brought none). Set on the Scoring step and the High Point page; read by `high_point.load_cards`, per show, so a circuit adds each show up its own way. Idempotent and backward-compatible: production first. See "High-point standings" in `docs/design/live-boards-and-high-point.md`. |
| `209_stall_inspection_fee.sql` | **A stall inspection before checkout, and its optional fee.** Adds `shows.stall_inspection_required` (BOOLEAN NOT NULL DEFAULT false) and `shows.stall_inspection_fee_cents` (INTEGER NULL, 1 to 10,000,000; NULL is no fee), ticked and priced under *Stalls & move-in* on the Lodging step. Adds `show_account_adjustments.kind` (TEXT NULL, only `'stall_inspection'`) and a partial unique index so an exhibitor carries at most one: the desk's checkout box puts the show's fee on the bill as an office charge (`PUT /shows/{id}/desk/exhibitors/{id}/stall-inspection-fee`) and takes it off (`DELETE`). The charge keeps the fee as it stood when ticked. Never a gate. Idempotent and backward-compatible: production first. |
| `216_stall_groups.sql` | **Stalling groups.** Exhibitors who stall together -- a barn, a saddle club, friends sharing a tack stall -- and the stall checks count a group as one booking (`stall_groups.py`). `shows.stall_groups_enabled` (BOOLEAN, default false: the office offers groups; off, groups are kept and ignored) and `shows.stall_groups_close_on` (DATE NULL, inclusive: the last day exhibitors change a group; NULL until the show starts). `show_stall_groups` (name 1-80 chars, unique per show case-blind; `notes` for the stalling coordinator; `pays` `each` or `leader`). `show_stall_group_members` (keyed on show + exhibitor, not the registration, so an invite can be accepted before signing up; `uq_show_stall_group_members_exhibitor` one group per exhibitor per show; a partial unique index for one leader; `sort_order` is stall order; a composite FK `(group_id, show_id)` onto `uq_show_stall_groups_id_show` keeps a member's show its group's). `show_stall_group_invites` (an email, lowercased by CHECK; only the SHA-256 of the link's token, unique; one open invite per address per group). Constraints and indexes are separate statements because `create_all` can make the tables first -- it did on dev. Idempotent and backward-compatible: production first. |
| `215_drop_unmapped_leftovers.sql` | **The contract half of four releases: drop what no build maps.** `shows.offers_clinic` (124; the office tracks a clinic now and SC-105.C.3 is text on the APHA panel, unmapped in 30c1760), `shows.aqha_approval_status` / `_submitted_at` / `_notes` with their CHECK (043; no breed approval is tracked for any association), `venue_admins` (003; nothing ever read it) and `show_bill_checks` (187; 189 copied every unaccepted check into office notes). No foreign key or view points at any of them. Every statement is `IF EXISTS`, so it re-runs cleanly. **Backward-incompatible on paper, so applied by hand after the code that stopped mapping it was live** (release skill, Step 2b, Contract); `release.ps1` refuses it, correctly. |
| `214_horse_rider_one_number.sql` | **One number for every division or event, or a different one for each.** Under each Horses & Riders answer (per division, per event, per event within a division) the office picks one number for all of them or a number for each. `horse_rider_rules.<rule>_each` (BOOLEAN, default false: one number) and `<rule>_count` (SMALLINT NULL, 1-99; NULL no limit), for `horses_per_rider` and `riders_per_horse`. The one number is kept on the rule, not copied onto a `horse_rider_limits` row per division, so a division or event the Class Builder adds later is under it too; it is the rule's whichever way it is counted, and the rows are kept while it is used (and it while they are). `Rules.limit` reads the one number unless the rule is in `each`. A show that already had numbers one by one keeps them: `_each` is set where it has rows, once, inside a DO block that adds the column only if it is missing. Idempotent and backward-compatible: production first. |
| `213_horse_more_than_once.sql` | **A horse more than once in a class, where the show allows it** — the exception to the one horse per class rule, for a fun class two riders share a horse in. A box on the Horses & Riders step (`horse_rider_rules.horse_more_than_once`) and the classes ticked under it (`classes.horse_more_than_once`); a class allows it only while both are on, and the ticks are kept while the box is off. A unique index cannot read the class, so each entry records its class's answer when it was made (`entries.horse_more_than_once`, set by both doors from `EntryRules.allows_horse_again`), and `entries_class_horse_uniq` is rebuilt to skip those entries — every other class keeps the database's guarantee. New `entries_class_horse_rider_uniq` (`class_id, horse_id, exhibitor_id`, horse not null): one rider shows a horse once in a class, everywhere; no existing row breaks it, since the old index allowed a horse only once. Clearing a tick or the box leaves entries already made; the doors refuse a horse twice wherever the class does not allow it (`horse_once`, never overridable). Booleans defaulting false and an index old code never trips: idempotent and backward-compatible, production first. |
| `212_division_ages.sql` | **The riders' ages a division is for**, printed beside the name wherever a division is shown on its own — "Jr. (11-13)". Adds `divisions.age_min` / `age_max` (SMALLINT NULL, 1-120, `age_min <= age_max`; NULL is no bound on that side, both NULL none stated). `division_names.division_label` writes the label and leaves a name that already says its ages alone ("Jr. 17 & Under"); the name itself never changes, since imports, class names and `division_key` match on it. Served as `label` on divisions and `division_label` on class rows, high point standings and the Horses & Riders step; printed on the show bill's class rows, the schedule, the live board and high point. Read off the bill by the show bill import (a `divisions` list in the class pass, 0 for no bound) and set by the office in the Class Builder's Division ages panel (`PATCH /divisions/{id}`; null clears a side). Words on the page, not an eligibility check. Idempotent and backward-compatible: production first. |
| `211_merge_division_spellings.sql` | **One division per spelling of its name.** The show bill import matched divisions by exact name, so "Jr." and "Jr" (and "Int."/"Int", "Sr."/"Sr", "2 Yr. Old"/"2 Yr Old" on the WSCA Championship) became two divisions of one age group. The import and bulk create now match on `division_names.division_key` — periods, case and spacing ignored; "Jr" and "Jr 17 & Under" stay separate. This merges existing ones per show: the keeper has the most classes, then a spelling with a period, then the earliest sort order; the others' classes and `discipline_divisions` move to it, it takes their `horse_rider_limits` numbers where it has none, and they are deleted. Data only and idempotent; safe before or after the release (reads 210's table, so after 210). |
| `210_horse_rider_rules.sql` | **The show's Horses & Riders rules** — set on that setup step (after the Class Builder), enforced at both entry doors by `horse_rider_rules.py`. Two rules, **horses per rider** (the most different horses one rider may show) and **riders per horse** (the most different riders who may show one horse), each answered `none` (default), `division`, `discipline` or `division_discipline`: a number per division, per event, or per event within a division, counted across that scope's classes. `horse_rider_rules` (PK `show_id`) holds the two answers — no row is not answered, which is no rules. `horse_rider_limits` holds the numbers (`rule`, `division_id` and/or `discipline_id`, `max_count` 1-99; unique per show, rule and scope through a COALESCE index), kept for every answer so switching back brings them back; no number is no limit there. Team classes and the "Unassigned" placeholder division and discipline are not counted. A horse is still shown once per class (`entries_class_horse_uniq`, unchanged here; migration 213 lets a show allow it more than once in classes it ticks). **Refuses**, being the office's own rules: `HORSE_RIDER_RULE` with `rule` and `overridable` (desk only; never for a horse twice in a class); the desk sends `override_horse_rules`. Constraints are separate statements, named as in models.py (create_all can make the tables first). New tables only: idempotent and backward-compatible, production first. |
| `182_show_maps.sql` | **A show's stall map and RV / camping map.** Widens the `show_documents.document_type` CHECK to `SHOWBILL`, `STALL_MAP`, `RV_MAP`, dropping whichever name the old CHECK had (127's, or the one `create_all` generated). Backward-compatible. |
| `181_stall_move_in.sql` | **When exhibitors may move into their stalls.** Adds `shows.stalls_open_date` (DATE) and `stalls_open_time` (TIME) — the venue's wall-clock, printed as typed — with a CHECK that a time has a day. Since stall periods (194) it is not typed: the first period's move-in, written by the periods `PUT`, and NULL without periods. Backward-compatible. |
| `180_company_verification.sql` | **A show company shows who it is before it reaches people it has no link to.** Adds `show_companies.verified_at`, `verified_how` (CHECK `existing`, `admin`, `paid`), `verified_by_user_id`, `verification_removed_at` and `verification_requested_at`, and `judges.created_by_user_id`, all nullable. Marks `existing` every company with a show, a paid invoice, a paid Pro+ year, or made by an admin. Backward-compatible: production first, then the code. The rule is `backend/company_verification.py`. |
| `179_subscription_prices_and_grants.sql` | **Prices as data, and plans given for free.** `subscription_prices` (`key`, `amount_cents`, `effective_on`, `set_by_user_id`): a dated history, seeded with the prices then in the code from 1970-01-01, so a change never re-prices a show that has started. `show_company_grants` (`plan` basic or pro, `kind` comp or trial, `starts_on`, `ends_on` NULL for no end, `note`, `reminder_sent_at`). `trainers.pro_grant`, `pro_grant_note`, `pro_grant_reminder_sent_at`: `pro_until` stays the date, 9999-12-31 for no end. New tables and nullable columns: production first, then the code. See [design/companies.md](design/companies.md) |
| `177_class_card_photos.sql` | **A photo of the judge's card, attached to its class.** New table `class_card_photos` (`class_id` CASCADE, `judge_id` → `show_judges` SET NULL — whose card, as on `results.judge_id`, NULL the unattributed card — bytes in the row with `mime_type` read off them, `file_size`, uploader). One row per photo, never replaced in place. Read publicly only once the class is posted. The scribe types the total and the app ranks it; the card is photographed, not re-typed. See "Photos of the judge's card" in `docs/design/results-and-scoring.md`. A new table: production database first, then the code. |
| `176_trainer_lead_status.sql` | **A trainer's messages get an inbox.** Adds `trainer_leads.status` (TEXT NOT NULL, CHECK `new` / `read` / `archived`, as `show_contact_messages` has) with a partial index on the unread ones for the top bar's count. Rows already there become `read` — each was emailed in full when it arrived — and new ones default to `new`. The trainer is now emailed a notice linking to the message rather than the message itself. See "Exhibitor and trainer records" in `docs/design/accounts.md`. Backward-compatible: production database first, then the code. |
| `175_pro_plus_renews.sql` | **Pro+ renews as Pro+.** Adds `show_companies.renews_pro_plus` (BOOLEAN NOT NULL DEFAULT false): set when a Pro+ year starts, cleared when the company picks Basic, Pro or Free. While it is set and no year covers today, the company is frozen — no show set up, its unfinished shows locked to its office, gate and scribes — until it pays the renewal (backdated to the day after the year ended) or picks a plan. Sets it on every company with a year in force or still to come, and logs a `pro_plus` row in `show_company_plan_changes` for each, since the log now records Pro+ as a choice. See "Plans" in `docs/design/companies.md`. Backward-compatible: production database first, then the code. |
| `174_show_payment_pending.sql` | **An exhibitor's bank payment on its way is held.** `show_entries.online_payment_intent_id` / `online_payment_pending_at`: set while an exhibitor's online bank payment is processing or waiting on its microdeposit, cleared when it settles or fails, so the balance is not paid twice — the same pair `show_companies` has for Pro+. Nullable columns: backward-compatible. See `docs/design/payments.md`. |
| `150_point_award_place_limit.sql` | Adds CHECK `ck_point_system_awards_place_within_class` (`place <= min_entries`) to `point_system_awards` — **a chart's row can award no more places than its class size**, since a class of at least N horses is sure of N places and no more. The editor greys out the cells past a row's size and the router answers 422, so this is the floor under both. A flat scale becomes a row per class size up to the last place it pays. Ships with 147–149, before any production chart exists, so no row can fail it |
| `149_company_join_vouches.sql` | Adds `source` (`signup` / `company`, NOT NULL DEFAULT `signup`, CHECKed), `vouched_by_user_id` (FK `users`, SET NULL) and `vouched_at` to `show_company_join_requests` — **a company's staff vouch, a GaitDesk admin approves.** My Company Staff first let a company add members itself; membership carries the company's paid features, so an addition the company asks for is now a join request like a sign-up's, answered by an admin on the company's page. `company` rows are always vouched; a `signup` row is vouched once the company approves it on its side. New columns only — the running release does not map `source` and its inserts take the default — so backward-compatible |
| `148_point_system_companies.sql` | Adds `point_systems.company_id` (FK `show_companies`, `ON DELETE SET NULL`, indexed) — **a points system belongs to a show company**, whose managers and secretaries enter it and are the only people who see or choose it; a GaitDesk admin sees every one, and NULL is a system only admins can use (since 151, a GaitDesk standard system every company may choose). SET NULL rather than CASCADE because `show_point_systems` is RESTRICT, so a cascade would make a company that owns a system in use impossible to delete, and a show still scoring by the chart must not lose its standings to an admin tidying the company list. Swaps the global name index for `point_systems_company_name_uniq` on `(COALESCE(company_id, nil uuid), lower(btrim(name)))` — unique within an owner. Nullable column and an index swap, so backward-compatible; ships with 147 |
| `147_high_point.sql` | New tables `point_systems`, `point_system_awards`, `show_point_systems`, `circuits`, `circuit_shows` — **high-point standings**. The public Leaderboard was a placeholder that turned nothing into points. A points system is a named chart a GaitDesk admin enters from an association's rules (nothing seeded — a made-up chart would be read as the association's); `point_system_awards` is keyed on `(point_system_id, min_entries, place)`, and the largest `min_entries` band at or below a class's size applies, so a class-size chart is a band per size it names (and since 150 a flat scale is too — a band can award no more places than its size). `points` is NUMERIC(7,2) for half points. `show_point_systems` is the show's choice, keyed on `show_id` rather than a `shows` column (migration 146's reason); `point_system_id` is RESTRICT from both it and `circuits`, and the router refuses the delete with `POINT_SYSTEM_IN_USE` before the FK would. `circuits` + `circuit_shows` are a season of shows under the circuit's own system. Standings are computed on read (`backend/high_point.py`) and nothing here stores them. Defaults stated separately from the CREATE TABLEs, for `create_all`. New tables only, so it goes to production before the code. |
| `146_show_patterns.sql` | New tables `show_patterns` and `show_pattern_classes` — **the show's patterns, on file and assigned to the classes that run them.** Migration 120 declined to store a pattern because a second copy could disagree with the one posted at the in-gate; that gave way for the reason 127 gave way on the show bill — shows already e-mail and post their patterns ahead, so refusing the upload never prevented a second copy, it only made it one the office could not replace and an exhibitor could not find from their class. `show_patterns` is shaped after `show_documents` (bytes in the row, MIME sniffed from the magic bytes, uploader recorded) but many per show and **named**, unique per show on `lower(btrim(name))`; `file_uploaded_at` is when the *current* file went up and moves on a replacement, which is how a reader is told the judge changed it. `show_pattern_classes` is keyed on `class_id` — **a class runs one pattern, a pattern runs many** — with `pattern_id` CASCADE both ways. A join table rather than `classes.pattern_id` so `classes`, read on nearly every path, gains no column a running release could fail to map (the migration 133 outage shape). Same-show pairing is enforced in `routers/show_patterns.py`, since a CHECK cannot see another table. `create_all` won the race again on dev (`relation "show_patterns" already exists, skipping`), which the separately stated defaults, NOT NULL and CHECKs cover; the model names the pattern index as the migration does so neither creates a twin. New tables only, so it goes to production before the code. |
| `144_show_company_upgrade_requests.sql` | New table `show_company_upgrade_requests` — **a show company asking GaitDesk to switch a paid feature on**, written by the *Request upgrade* button on a locked paid feature. Unique on `(company_id, feature)`, because the feature is sold to the company rather than to whoever pressed the button: a colleague's second press finds the first request. `requested_by_user_id` is who pressed it (SET NULL if their account goes — the company still asked). **Stored before it is emailed**, since `mailer.py` does nothing without SMTP; switching the feature on deletes it in the same transaction, and an admin may dismiss it. `feature` has no CHECK, like `show_company_features.feature`. A new table only, so safe to apply before the code. |
| `138_show_physical_document_check.sql` | Add `shows.requires_physical_document_check` (default true). Migration 097 let a show say *which* health papers it requires; it did not let the show say whether the exhibitor has to bring the original, and the desk assumed yes for every show. The two questions are ones the desk already keeps apart: `horse_documents` answers "is the date still good", and a `show_verifications` row of kind `horse_health_document` answers "did somebody at this counter hold the paper and decide it describes this horse". A show that takes the upload as sufficient is signing off on nothing, so a row per horse per document was a check nobody working that show could clear — the same failure `show_associations` fixed on the membership side of the same panel. Defaults true because that is exactly what every existing show did. False does **not** hide the health rows: the office may still record a paper it was handed, and that still clears the flag; the inspection simply stops counting toward `outstanding` and the sweep totals. Asked on the Paperwork step only once a document is required, and stored regardless, so turning a document off and on again does not lose the answer. |
| `137_show_fee_classes.sql` | New table `show_fee_classes` — which classes an automatic `show_fees` charge applies to. **Empty means the whole schedule**, which is the ordinary case and what every existing fee at every existing show gets; rows *narrow* the charge, and an exhibitor who entered none of them owes nothing for that line. Found on a live show: the MNSPHC catalogue carries an "APHA Youth class" rate, an "All Breed WSCA" rate, an "MNSPHC All Breed" rate and two All Day fees split Open/Amateur against Youth — every one an automatic unit, so `billing.charge_lines` billed all five to every exhibitor whatever they had entered, and a single $36 amateur class came out at **$552**. Migration 131 already scopes every automatic charge to "not a club-sanctioned class", but that is one coarse rule and the only one the app had; the top half of a real catalogue is drawn on far finer lines. Deliberately the same shape as `class_sanctioning` (migration 113), which exists because a club approving a *list of classes* is not a property of the show — and a charge applying to a list of classes is not either. It **narrows and never widens**: 131's exclusion still applies on top, so naming a WSCA class in the breed body's own assessment does not make the assessment reach it. Only meaningful on an automatic unit — a reserved fee bills from a booked quantity and a price-list row bills nobody, so neither has a count for this to narrow — enforced in the router rather than by a CHECK, for the reason `min_quantity` and the early rate are: the unit families live in `billing.py`, not in the schema. Server defaults are stated outside the `CREATE TABLE` per 110's rule about `create_all` winning the race, and it won it again here. |
| `136_show_registration_drafts.sql` | New table `show_registration_drafts` — an exhibitor opened a show's registration screen and has not signed up. **Registration's first per-show write is `PUT /signup` at step four**: the details, the memberships and the horses all write `exhibitors` / `exhibitor_registrations` / `horses`, which belong to the person and not to the weekend. (Since 145 they write the show's own copy instead, but only once something on them is changed.) So somebody who opened the form, found they needed the horse's Coggins and closed the tab left no trace at all against that show, and `GET /my-shows/` — which finds a show through a `show_entries` row or a class entry — had nothing to list. One row per (show, exhibitor): `started_at`, `last_opened_at`, and nothing else. **Not a `show_entries` shell row**, which is the obvious home and the wrong one: a NULL `registered_at` row is what a secretary creates while adding a late entry by hand, and it is what the desk draws its roster from, so writing one when somebody merely opens a form would fill the office's roster with window-shoppers and inflate the "no back number" and "no entries" counts staff work down. **No progress column**: how far they got is derived on read from `profile_checklist` and their horse count — the same answers the registration screen renders and `PUT /signup` refuses on — and a stored step would go stale the first time they finished their profile from `/profile` instead; what is not derivable, and is the whole row, is that they were looking at *this show*. Disposable in both directions: signing up deletes it in the same transaction as the `show_entries` row that supersedes it, the My Shows card's *Not entering this show* deletes it, and opening the screen again writes it back — somebody returning to the form has changed their mind, and there is nothing worth keeping to argue otherwise. Reads filter to PUBLISHED shows, since that is the status self-registration is open in. Server defaults are stated outside the `CREATE TABLE` per 110's rule about `create_all` winning the race — and it did win it here, the migration logging `relation "show_registration_drafts" already exists, skipping` on the way through. |
| `134_exhibitor_competition_cards.sql` | New table `exhibitor_competition_cards` — one row per (exhibitor, association, division) for a card the exhibitor holds, plus the required-expiry rule on breed memberships that ships with it. **There is no expiry column, deliberately.** APHA gates five divisions on a card rather than on age or membership alone — Amateur, Novice Amateur, Amateur Walk-Trot, Novice Youth and Youth Walk-Trot 11-18 — and every one of them runs 1 January to 31 December and is renewed annually (apha.com/competition/amateurs: "Amateur cards run January 1–December 31 and must be renewed annually"; APHA's own entry form: "ALL APHA AMATEUR, NOVICE AMATEUR, AMATEUR WALK TROT, NOVICE YOUTH AND YOUTH WALK TROT 11-18 CARDS EXPIRE DECEMBER 31ST"). So the row stores `valid_year` and `competition_cards.card_expiry()` derives 31 December of it, the way a horse's age is derived from its foaling date — a date box would accept 2026-06-30, which is not a card APHA issues, and the desk would read the wrong expiry off a screen that looked authoritative. Renewing is raising the year, which is what an annual renewal *is*. A table rather than more columns on `exhibitors`: migration 010's `amateur_card_number` / `amateur_card_expiry` / `amateur_novice_codes` described one association and one card, which is the shape migration 117 had to unpick for membership numbers — somebody legitimately holds an Amateur card and a Novice Amateur card in the same year. Those columns are backfilled into an APHA `AMATEUR` row and **left in place**, for 117's reason. `division` reuses `entries.apha_division`'s vocabulary (migration 115) because a card is what entitles an entry to name that division; `YOUTH` and `YOUTH_WALK_TROT_5_10` are absent because APHA's notice does not name them. **Which associations issue which cards is not in the CHECK** — it is `competition_cards.CARD_DIVISIONS_BY_ASSOCIATION`, which knows only APHA, because guessing AQHA's year-end would produce a card filed here, read at a desk and found out at a gate. Server defaults and constraints are stated outside the `CREATE TABLE`, per 110's rule about `create_all` winning the race. Shipping alongside: **a breed membership may no longer be filed without an expiry date** (`POST`/`PATCH /exhibitors/{id}/registrations`), since NULL has meant *unknown* rather than current since 117 and a breed body's good standing is a condition of showing (APHA RG-030). Enforced in `routers/people.py` rather than by a CHECK, which cannot see `associations.association_type`. A club membership stays optional — several clubs sell one at the gate and plenty run to no fixed date, and refusing the number over the missing date loses the number too. `PATCH /exhibitors/{id}/registrations/{reg_id}` is added by the same change and needed by it: rows predating the rule carry no expiry, and without an edit path the only way to supply one would be to delete the membership and retype the number. |
| `128_registration_wizard.sql` | Add `show_fees.min_quantity`, `show_entries.stall_request` and `exhibitor_horses.relationship_to_owner`. Three questions the exhibitor registration wizard now asks once each, instead of never or on every class. **`min_quantity`** is the floor under a reservable line: a show that bans outside shavings is telling exhibitors to buy bedding here, and "buy some" with no number is a stall bedded with two bags where the show wanted four. It is not the whole floor -- see `backend/reservations.py`: a show that bans outside shavings has already stated the requirement, and almost every show that means it records *that* rather than a number, so a bedding line at such a show carries a floor of one bag whether or not anybody set a minimum. It lives on the fee rather than on `shows` because it is a property of the line being sold. It may only be set on a stall or bedding line: a minimum is a policy the show imposes on everybody, and nobody has to book a camping spot to be allowed to enter. It is a **requirement**, checked against the whole booking rather than line by line -- a range check on the lines that were sent cannot see the one left out, and leaving it out is the easiest way to book none of something, so "at least four bags" would have been met by sending no bags at all. Enforced in the router beside the early-rate guard, and for the same reason: the reservable unit family lives in `billing.py`, not in the schema. **`stall_request`** is kept apart from `registration_notes` because the office reads the two at different moments -- every stall request at once while the chart is being drawn, against "arriving late Friday" at the gate. **`relationship_to_owner`** is how the exhibitor is entitled to show the horse (APHA AM-300.E, YP-015); it was asked on the entry form per class from a list of twenty-five, so somebody entering eight classes on their own horse answered "Self" eight times and could answer differently on the eighth. The column only stores the case the app cannot derive: `horses.owner_exhibitor_id` already answers it for anybody showing their own horse, and `horse_eligibility.effective_relationship` returns Self there without asking. On `exhibitor_horses` rather than on `horses` because two people may show the same horse and their relationships to its owner are different answers; the endpoint upserts the link row, which asserts nothing new since the horse is already on that profile. |
| `127_show_bill_source.sql` | Add `shows.showbill_source` (`generated` default / `uploaded`) and a new `show_documents` table (`SHOWBILL` only for now, one per show). The app has always generated the show bill from the show's own classes, judges and fees, and that stays the default and the recommendation — a generated bill cannot fall out of date with the schedule it describes. What this adds is the option a club with an already-printed, designed show bill was going to use anyway; refusing it never made those shows use the generated bill, it made them e-mail a PDF this app never saw. **The choice and the file are separate facts**: `showbill_source` may only read `uploaded` while a SHOWBILL row exists, enforced in `routers/show_documents.py` because a CHECK cannot see another table, and `DELETE` of the document resets the column in the same transaction. Reads return `effective_source` beside `source` so a renderer can never be handed an empty frame. **An uploaded bill hides nothing** — the generated document is still printed under its own heading (on `/shows/[id]/showbill`, beneath the upload; Show Details did it until the bill came off that page), because that is the fee list `GET /shows/{id}/fees/public` charges from. No staleness check: it would need `updated_at` on classes, fees and judges, and none of them has one, so the upload date is stamped on the page instead. |
| `126_show_entry_cancellation.sql` | Add `show_entries.cancelled_at`, `cancelled_by_user_id` and `cancellation_reason`. An exhibitor who was not coming had no way to say so: `withdraw_entry` drops one class at a time and the desk's `remove_exhibitor_from_roster` refuses outright once `registered_at` is set, so the only exit from a completed sign-up was to drop every class by hand and leave a stall booked against a show the horse would never reach. **Marked, not deleted** — `show_entries` cascades to `show_payments`, so deleting the row to cancel a registration would take a recorded payment with it, which is the same reason a refund is a negative payment row rather than an edit to the original. The row survives; its class entries, reservations, futurity enrollments and side pot buy-ins do not, leaving a bill of nothing against whatever was paid — a credit, which is exactly the prompt the office needs to refund it. On the roster becomes `registered_at IS NOT NULL AND cancelled_at IS NULL`, written once in `cancellations.is_on_roster` because every reader that asked only about `registered_at` would go on showing a cancelled exhibitor as entered. The **window** — the exhibitor may cancel while registration is open and up to their show company's cut-off (migration 157), the office any time — lives in `cancellations.may_self_cancel` and not in a CHECK, because a constraint cannot see who the caller is. |
| `125_per_judge_per_entry_fee_unit.sql` | Add `per_judge_per_entry` to the `show_fees.unit` CHECK and restate the column COMMENT. APHA SC-125.B makes show management collect "a fee per entry per show (Judge)" and forward it before results are processed, and no existing unit bills it: the automatic units multiply by distinct horses or by the exhibitor, and **one horse in six classes is one horse and six entries**, so `per_judge_per_horse` charges a sixth of what is owed. `per_entry` exists and had to stay where it is — that unit is the class-fee vocabulary and bills nobody, because `classes.entry_fee_cents` is what charges per entry; this is a levy on top of the class fee. Named for both halves of the multiplication for the reason migration 112 split `per_judge` in two: `build_bill` multiplies rate × quantity and never reads the unit, so a unit that was wrong where it was chosen is not recoverable downstream. Not association-specific — every breed body levies a version, and `show_fees` priced by the show is how this app already handles that. |
| `124_show_categories.sql` | New `show_categories` lookup plus `shows.show_category_id` and `shows.offers_clinic`. APHA SC-100 and SC-105 name four kinds of approved show — Single-Judge, Two-Judge, Paint-O-Rama, Zone Show — and each carries its own judge limit. A table rather than a CHECK or a dict in Python, keyed on `show_types` the way `judging_systems` is: which categories exist is the breed body's taxonomy, another association's would be different values of the same idea, and it has to render as a picker in show setup anyway. **`judge_limit_basis` is the load-bearing column.** SC-100.A and SC-105.C.1 limit judges *"in the arena at any given time"* — concurrency, which the app does not model at all — while SC-105.D.2 and SC-105.E.2 bound the **total**. Storing which kind of limit a category carries is what lets a finding say which claim it is making instead of asserting a rule the data cannot support. `offers_clinic` is one boolean because it changes a check: SC-105.C.3 exempts a two-judge show offered with a clinic from the SC-095 minimums (unmapped 2026-12-02 and dropped by migration 215 — the office tracks the clinic and the exemption is panel text; see `docs/apha.md`). Deliberately absent: the per-year caps, the Regional Club sponsorship requirement, and SC-105.B's ten-judge combination ceiling — all facts about APHA's calendar or club registry, reported as text instead. |
| `123_show_entry_deadline.sql` | Add nullable `shows.entry_deadline`. APHA SC-090.C measures the approval-application deadline against "the show or contest entry deadline or show date, **whichever comes first**", and the app held only the show date — so the only deadline it could compute was the *later* of the two, telling a manager they had 95 days to apply when entries closed in 60 and the true answer was "a late penalty fee applies". That is the unsafe direction on a deadline, which is why one nullable column beats a caveat. **Records only.** It does not close self-registration and it does not fire the `post_entry` fee; both are decisions about money and access that belong to whoever makes them deliberately, and wiring either to a column added for a date calculation would silently change what a show charges. The column carries a `COMMENT` saying so. |
| `120_class_pattern_posting.sql` | Add `classes.pattern_posted_at` and `classes.pattern_notes`. Every pattern class in the rule book opens the same way — "it is mandatory that the judge post the pattern at least one hour prior to the commencement of the class" (AM-115.B.2, YP-120.B.2, the hunt-seat equitation procedure) — one of the few show-management duties stated as mandatory with a deadline, and the app had nowhere to record it happening. **Neither column is the pattern.** It is posted physically on a board by the gate, and storing an image here would create a second copy that can silently disagree with the one exhibitors actually walked — worse than no copy, because somebody would ride this one. Same reasoning that keeps the show bill generated rather than uploaded. `pattern_notes` is free text because it is usually a reference to a numbered pattern in the rule book and the app has no business supplying a vocabulary for something a judge designs. Nothing is enforced: the app cannot check the hour either, since `classes` carries a date and no start time. |
| `119_show_apha_zone.sql` | Add `shows.apha_zone` (SMALLINT, CHECK 1-14, nullable). Zones surfaced in five separate rules while reading the 2026 rule book and the app had no representation of them at all: class procedure (Zones 12-14 work equitation and horsemanship individually from the gate with no rail work), Green class point thresholds, the `(Zone 12-14)` text sitting inside class names in the loaded catalog because there was nowhere else for it, Zone Shows, and zone year-end awards. Only the first is actionable with the data the app holds, and it is the one a gate steward needs at the rail; the rest need points, show categories or award tracking, and this is the column they will all read. On `shows` rather than on a regional club, because `associations` holds national bodies and there is no regional club table. NULL means *not stated* — nothing derives a default from the venue's state, since a guessed zone is wrong at exactly the shows that sit near a border. |
| `118_entry_attestations.sql` | New `entry_attestations(entry_id, kind, statement, attested_by_user_id, attested_by_name, attested_at)`, unique on `(entry_id, kind)`. **What the entrant declared, recorded rather than verified.** APHA's Novice divisions are gated on points and prize money the app does not hold and never will — AM-205 decides Novice Amateur per category at the time status is applied for, YP-255.A.1 caps Novice Youth fence-work earnings at $750 — and the rule book puts the responsibility on the exhibitor with the burden of proof on whoever protests. `statement` is a stored copy of the exact words rather than a pointer, for the same reason a signed waiver keeps its own text: the wording changes when APHA revises its limits, and a pointer would silently restate what somebody agreed to two seasons ago. It is written by the backend from `rules/apha.py` and never taken from the client, which is the paperwork-verification rule applied to a fact with nothing on file to derive it from. `attested_by_name` is a denormalized snapshot like `coggins_override_audit`'s, so the row survives the user record. `Entry.attestations` is `lazy="selectin"` and the rows are assigned before flush, so the rules engine sees a declaration on an entry that has not been written — a check that queried the database would reject every new Novice entry. Defaults and the CHECK are stated separately from `CREATE TABLE`, as in 114 and 116. |
| `117_exhibitor_registration_expiry.sql` | Add `exhibitor_registrations.expires_at`. The registry every affiliation has read from since 080 held the membership number and never when it runs out, so the desk could show a secretary an APHA number and nothing about whether it was still good — and APHA membership in good standing is a condition of showing (RG-030). Read **beside** the verification status and never folded into it: `status` answers "has anybody here inspected the card?" and `lapsed` answers "is the card good?", the same split health paperwork already makes between a derived standing and an attested one. Judged against `shows.end_date`, never today, for the same reason health is — a card lapsing on the Saturday of a three-day show is precisely what the office needs to chase. NULL means *unknown*, not current, and the desk says so rather than showing green. Backfills from the pre-080 `exhibitors.apha_member_expiry` and creates registry rows outright where a number was only ever recorded the old way; both legacy columns are **left in place**, because dropping the sole home of somebody's membership number is data loss rather than a migration. |
| `116_horse_coat_patterns.sql` | New `horse_patterns` lookup and `horses.pattern_id` — **a coat pattern is not a coat colour.** Tobiano, Overo, Tovero and Sabino had sat in `horse_colors` beside Bay and Buckskin since migration 007, along with six Appaloosa patterns. They are two independent axes and APHA says so outright: the rule book describes the spotting patterns (tobiano, frame overo, sabino, splashed white, dominant white, tovero) in one place and lists its recognized *colours* in another, and a registration certificate reads "Bay Tobiano". One column forced whoever entered the horse to drop half of what the papers said, and the dropped half could not be reported back to the association. The Appaloosa rows move too — they are ApHC patterns, not colours, and leaving them would keep exactly the confusion this removes. Everything is moved **by name** so nothing is invented: the Appaloosa pattern rows are copied out of `horse_colors` with whatever names are actually stored (they contain an en dash), the backfill joins on name, and only then are those rows deleted from the colour list. `horses.color_id` is `ON DELETE SET NULL`, so a row the backfill somehow missed nulls out rather than failing. Defaults are stated separately from `CREATE TABLE` for the reason 114 learned: `create_all` may already have made the table from the model, leaving `id` with no SQL default. |
| `115_apha_walk_trot_divisions.sql` | Add `AMATEUR_WALK_TROT`, `YOUTH_WALK_TROT_11_18` and `YOUTH_WALK_TROT_5_10` to the `entries.apha_division` CHECK. Those are full APHA divisions (AM-300, YP-109, YP-110) with their own class lists, eligibility and year-end awards, most shows run them, and the column had permitted only six values since migration 010 — so a show running Walk-Trot could not record those entries at all. Youth Walk-Trot stays **split by age** because APHA runs 11-18 and 5-10 as separate divisions; collapsing them would have to be undone the moment either is reported on. Two constraints have to go, not one: 010 created the column with an inline CHECK that Postgres auto-named, and 016 then added a second, explicitly-named one saying almost the same thing, so restating only the named one would leave the 010 constraint quietly rejecting every new value. The `DO` block finds them by what they check rather than by a name that was never written down. |
| `114_association_standard_classes.sql` | **One versioned home for every association's class-code catalog.** `apha_standard_classes` and `aqha_standard_classes` were the same table twice, differing only in two columns, with no table at all for ApHC or FQHR — a shape that cannot answer "let an admin upload the new file for association X". New `association_standard_class_versions` keyed on `show_type_id` (a class *code* is the breed body's catalog identifier, the question `class_associations` and `standard_classes` already answer against `show_types` — not an `associations` affiliation), plus `association_class_imports` for the upload audit and the `association_standard_classes` view over the open rows. Type 2 rather than a plain table because the associations reissue their list every year and a show run under a since-retired code still has to render its own program. Both old tables' rows are carried in as the currently-open version (they have been hand-tidied since their original load, so they are preserved rather than re-derived) and the tables are dropped. The migration states its server defaults and its CHECK in separate statements and supplies its own ids on insert, because `create_all` may already have created both tables from the models — leaving an `id` with no `DEFAULT`, since the model's `default=uuid.uuid4` is applied in Python.

| `081_horse_barn_name.sql` | Add nullable `horses.barn_name` (stable/call name) and split it from `horses.name`, which is documented via `COMMENT` as the **registered (association) name** and stays required — it is what the horse is entered and published under. Deliberately *not* a rename of `horses.name` to `registered_name`: that column is referenced across entries, results, the public schedule, search and exports, and the rename would buy nothing beyond the label the UI already shows. |

| `082_coggins_override_audit.sql` | **Historical — nothing writes this table any more.** Health paperwork no longer blocks an entry (see [show-workflow.md](show-workflow.md#health-records--a-flag-not-a-gate)), so there is no gate left to bypass; the table and `GET /shows/{id}/coggins-overrides` are kept read-only because shows that ran under the old rule keep their audit trail. New `coggins_override_audit` table recording each show-staff bypass of the Coggins entry gate (`skip_coggins_check`). Only *effective* overrides were written — passing the flag for a horse that already holds a valid Coggins overrides nothing and records nothing, so the table counts real bypasses rather than flag usage. FK behaviour is mixed on purpose: `show_id` CASCADEs (the audit answers a question about a show, so it goes when the show does, keeping the table bounded), while `entry_id` / `class_id` / `horse_id` / `overridden_by` SET NULL with `horse_name` and `overridden_by_name` denormalized alongside — an audit that goes anonymous when a user is deleted is not much of an audit. |

| `083_document_extractions.sql` | New `document_extractions` table recording each AI read of an uploaded horse document. A row is written *before* the document is saved and linked to it on save, in the same transaction — so a stored `expiry_date` can always be traced to whether a human typed it, accepted the model's reading, or corrected it. `document_id` is nullable because an uploader can abandon a read; those rows are kept rather than cleaned up. `extracted` is JSONB holding the model's output whole, so the extraction schema can widen without a migration and old rows stay readable against the schema of their day. |

| `084_document_extractions_horse_optional.sql` | Drop NOT NULL from `document_extractions.horse_id`. The add-a-horse wizard stages health documents in the browser and saves them only after the horse is created, so a read taken while the user is still filling in the wizard has no horse to point at — and that is exactly where an exhibitor first files a Coggins. A NULL `horse_id` means the read predated its horse; it is filled in when the queued document is saved. |

| `093_scribe_role.sql` | Rename the `SCOREKEEPER` role to `SCRIBE` — the term the horse show world actually uses for the person who records the scores a judge calls. Moves the `users.role` value (and the role check constraint), the role on any pending `user_invites`, and renames `show_scorekeepers` → `show_scribes`. The table step is guarded both ways because startup `create_all` may have already created an empty `show_scribes` from the renamed ORM model. Note that a *ring steward* is a different job — arena floor, closer to `GATE_STEWARD` — which is why this is `SCRIBE`. Earlier rows in this table describe `SCOREKEEPER`/`show_scorekeepers` as they were at the time; those descriptions are left as historical record. |

| `094_class_results_publish_gate.sql` | Add `classes.results_published_at` (NULL = staff-only draft, timestamp = posted to the public screens), backing autosave on the scribe screens. **Backfilled**: every class that already had results is set to `now()`, because those results are already public — without that step the migration would silently un-publish every result in every show that has ever run. Partial index on the published case, since the public read paths filter on it. Related rule enforced in `backend/routers/results.py`, not in SQL: `result_audit` rows are only written once a class is published. |

| `095_results_per_judge.sql` | Add `results.judge_id` (FK → `show_judges`, `ON DELETE RESTRICT`, nullable), giving placings the per-judge dimension they lacked — before this, a class could hold exactly one set of placings, so on a panel show the second judge's card overwrote the first. **Drops `UNIQUE (class_id, place, entry_id)`**, which is not merely superseded: two judges awarding the same horse the same place produce the identical triple, so leaving it would reject the second card. Replaced by two *partial* unique indexes — `(class_id, judge_id, entry_id)` where judge_id is not null, and `(class_id, entry_id)` where it is — because NULLs compare as distinct in a plain unique index, which would let an unattributed row be inserted twice. The constraint is located by column set rather than by name so it drops on databases built from `schema.sql` as well as migrated ones. **Backfilled** only where a show has exactly one judge assigned: there the single card on file is unambiguously that judge's. Shows with two or more judges are left NULL rather than guessed at. NULL `judge_id` means unattributed and renders as one "Placing" column. |

| `096_show_payments.sql` | Add `show_payments` — what the office recorded **collecting** against an exhibitor's account at one show, which is the half the app never had. `billing.build_bill` could say what was owed and nothing said what came in, so an outstanding balance would have read as the full bill for every exhibitor forever. Scoped to `show_entries` (CASCADE) rather than to an individual charge: a show office takes one check for the whole bill, and per-line allocation would be an accounts-receivable ledger nobody at the desk keeps. `amount_cents` is deliberately **signed** — a refund is a negative row rather than an edit to the original payment, so the day's takings still reconcile against what actually moved — with a CHECK excluding only zero. `recorded_by_name` is denormalized beside the FK so the row stays readable after a seasonal staff account is removed. **Recording, not processing**: no card is handled and no processor is called. |
| `097_show_health_requirements.sql` | Add per-show health policy to `shows`: `requires_coggins` (default true), `requires_health_certificate` + `health_certificate_valid_days` (30), `requires_vaccination` + `vaccination_valid_days` (365) + `vaccination_notes`. The app had accepted COGGINS, VACCINATION and HEALTH_CERTIFICATE uploads since `horse_documents` existed but only ever looked at Coggins again, so the office's sweep saw a third of what staff physically check. The other two need a policy first because Coggins is universal and they are not — a CVI follows from crossing a state line, vaccination rules come from the venue — and a flat "no CVI on file" flag would light up every in-state horse at every show until staff stopped reading the panel. Validity is expressed in days from `issue_date` because that is how the papers are written ("issued within 30 days", not "expires on"); a printed expiry on the document still wins. Coggins has no window on purpose: how long a test stays good is a state rule the app cannot know. |
| `098_verify_health_documents_and_trainers.sql` | Widen `show_verifications` with two kinds and the columns they need (`document_type`, `trainer_id`), restating both CHECKs in full so every branch pins the new columns. `horse_health_document` is the office attesting it inspected a Coggins, CVI, or vaccination record; it is keyed on `(horse_id, document_type)` rather than on a `horse_documents` row because the paper is frequently **not** in the app — an exhibitor hands one across the counter and there is nothing to point at, which is the exact case the sign-off exists for. `trainer_membership` covers a trainer's card per association; `trainer_registrations` had held those numbers since the registry landed with nothing checking them. `verified_value` snapshots the derived standing (`valid:2027-05-03`, or `missing:none`), so uploading, replacing, or letting a document lapse moves the snapshot and the check reads back stale. Migration 090 had argued health needed no sign-off on the grounds that a document is either current or not; that collapses "is the date good" (the file answers) with "does this paper describe this horse" (only a person does). |
| `108_consolidate_camping_fee.sql` | Fold the `hookup` fee code back into `camping`, so the Lodging & Boarding setup step offers **one** camping line priced either `per_night` or `per_show` instead of two slots. Migration 106 added the `per_show` unit and the setup screen grew a second slot beside Camping to go with it, which cut the problem in the wrong place: a venue sells one camping spot and the only real question is how it charges for it. Two slots asked the manager which *product* they were selling, and a manager who answered both put two camping charges on the same bill with nothing to say so. Rows are renamed, never merged — no show currently holds both codes, and where one somehow does the `hookup` row is left alone with its own price and possibly its own reservations, because a visible duplicate for staff to resolve beats silently discarding either. Labels are untouched: `code` is the app's key, `label` is what the exhibitor and the printed show bill read. The unit is now guarded rather than free: `PATCH /shows/{id}/fees/{fee_id}` returns **409** when the unit changes on a fee somebody has already reserved, because `build_bill` multiplies rate × quantity and never reads the unit, so flipping camping from per night to per show turns "3 nights" into "3 spots" and reprices every booking with nothing in the data to record it. `ShowFeeOut.reserved_count` (staff list endpoint only — the public price list has no business reporting how many people entered) is what lets both fee editors lock the control instead of offering it and then refusing. |
| `109_futurity_entry_form.sql` | The half of a futurity migration 107 did not model: the entry form. 107 covered what a futurity *charges* — tiered per-class rates, a deadline with a late fee, a membership-dependent office fee, Hi-Point divisions — which is the half the app does arithmetic on and the right half first. What it left with nowhere to live is what a futurity is actually published as. The North Star form states its deadline to the minute, names the awards, tells entrants that breed-association crossover rules do not apply to futurity classes, explains the three categories before asking them to pick one, sells an optional club membership beside the office fee, states a refund policy, and ends in a release. A show setting a futurity up in this app therefore produced a programme that priced correctly and said nothing. Adds to `futurities`: `entry_deadline_time` + `entry_deadline_timezone` (**display precision only** — lateness is still decided by `entered_at` against the deadline *date*, and a CHECK stops a cutoff hour existing without a day to qualify it), `entry_instructions`, `award_notice`, `rules_notice`, `refund_policy`, and `requires_horse_pedigree`. Adds `award_name` / `reserve_award_name` to `futurity_divisions` — the ranking is the computation, the saddle is the reason anybody entered. New table `futurity_membership_options`: the club membership sold at entry, priced by the futurity and billed on its line. **Not a `show_fees` row** — that would be reservable by anyone at the show, would bill through `show_entry_reservations`, and would leave "did this entrant join?" answerable in two places that could disagree with `futurity_entries.is_member`, which is a different question (the card they already hold, not the one they are buying). `futurity_entries` gains `membership_option_id` (RESTRICT, same reasoning as `fee_tier_id`) and `shown_by_name` — "exhibitor if different than owner", free text and named `shown_by_name` because every payload carrying it also carries the account holder's name off `show_entries`. Finally `show_waivers.futurity_id`: the release is a waiver in every sense migration 099 already models one, so it is **scoped rather than duplicated** — NULL keeps the original meaning (everyone at the show), set means only that futurity's entrants are asked, counted, and chased. |
| `110_futurity_membership_amount_check.sql` | Add `ck_futurity_membership_options_amount` (`amount_cents >= 0`), which migration 109 declared inline and the database did not get. `create_all` runs at backend startup and creates whole tables from `models.py`; where it won the race, 109's `CREATE TABLE IF NOT EXISTS` correctly did nothing and the CHECK — which the ORM model did not declare — was silently absent. The general rule for a new table in this repo: anything a migration puts *inside* a `CREATE TABLE` has to be re-assertable on its own, because whichever of the two runs first decides what the table looks like and the migration cannot tell. The constraint is now on the model as well, so a fresh database gets it either way. |
| `112_show_charge_fee_units.sql` | Add `per_exhibitor` to the `show_fees.unit` CHECK and split `per_judge` into `per_judge_per_horse` / `per_judge_per_exhibitor`, with existing rows migrated to the former. A charge priced `per_horse` or `per_judge` had been storable since migration 060 and had never reached an account: `build_bill` itemises class entries, reservations and futurities, and the only non-class charge it applied was `shows.office_charge_cents` — exactly one, hard-coded on the show row — so a drug fee typed into the fee editor printed on the price list and billed nobody. `per_exhibitor` exists because `office_charge_basis = 'per_back_number'` is a basis for *that one* charge rather than a unit any fee can carry; it is deliberately not `flat`, whose *occurrence* is not derivable (a stall cleanout penalty applies to whoever left a mess). The `per_judge` split is the `per_night` / `per_day` problem again — "per judge" does not say what it multiplies, and the two readings differ by however many horses somebody brought — settled the same way, because `build_bill` reads rate × quantity and never the unit. `per_entry`, `per_class_per_horse` and `percent_of_entry` are left alone and stay unbilled: they are the class-fee vocabulary and `classes.entry_fee_cents` already charges per entry, so billing Step 5's `standard_class` row on top of it would double every class. The new billing half is `billing.charge_lines` / `AUTOMATIC_FEE_UNITS`, rolled up in Financials **apart from** the reservations so the Fees Reserved report's rows keep agreeing with its own total. The whole CHECK is restated rather than amended, as in 106 and 111, and the column gets a `COMMENT` naming the three families. |
| `113_class_sanctioning.sql` | New join table `class_sanctioning(class_id, association_id)` — which classes each sanctioning club actually approves. A club sanction is not a property of the show: NSBA approves a list of classes, and an NSBA-sanctioned show runs plenty of classes NSBA has nothing to do with. The app had nowhere to say that, and both halves of the money were wrong in opposite directions. **NSBA billed every class** — `build_bill` read one show-wide boolean (`show_is_nsba_sanctioned`) and added 6% of the entry fee, $3 minimum, to every line, so an exhibitor who entered eight classes paid eight sanction fees whether or not NSBA approved any of them. **WSCA and MNSPHC billed nothing** — `show_sanctioning.per_class_fee_cents` is set in setup and printed on the public show bill as "$2.00 per class", and no code path had ever read it, so the show published a price and charged nobody. One table fixes both, because both are the same missing fact. Points at `associations` and not `show_types` (clubs are deliberately not show types, migration 080); `class_associations` is a different table answering a different question — the breed association's *class code* for catalog imports. The hard-coded NSBA 6%/$3-min rule is **removed**: every club now bills the flat `per_class_fee_cents` its show row carries, so there is one rule and one place to read it. Backfill designates every class for every club the show already sanctions — for NSBA that is exactly what was being billed, so no open show's bill moves and staff untick what their approval does not cover; for WSCA and MNSPHC it starts billing a fee the show bill had been publishing all along. Written to converge the schema rather than create it, because the backend's startup `create_all` races ahead of it and leaves `id` with no SQL-level default. Bill fields renamed `nsba_sanction_*` -> `sanction_*` throughout, and the class list payload gained `sanctioning_codes` so the show bill can mark which classes carry a fee. |
| `111_per_day_fee_unit.sql` | Add `per_day` to the `show_fees.unit` CHECK and to `RESERVABLE_FEE_UNITS`. Migration 106 added `per_show` for a hook-up sold as one charge for the whole event and 108 folded camping and the hook-up into one line item priced two ways; two ways is one short. Some venues sell the hook-up **by the day**, and a day is not a night — a Friday-to-Sunday show is three days and two nights, so a per-day rate charged against a count of nights under-bills every camper by a day and the reverse over-bills them by one. Settled the same way `per_show` was: a separate unit, so the number the exhibitor types has a noun against it. `build_bill` reads rate × quantity and never the unit, which is exactly why the unit has to be right where the quantity is entered — nothing downstream can recover the difference. Reservable like the other three, so it carries an early-bird rate and appears on the sign-up screen. The whole CHECK is restated rather than amended because Postgres has no "add a value to a CHECK". |
| `107_futurities.sql` | New tables `futurities`, `futurity_fee_tiers`, `futurity_classes`, `futurity_divisions`, `futurity_division_classes`, `futurity_entries`. A futurity had been a single `show_fees` row with code `futurity` — one flat per-entry amount sitting next to the jackpot fee in setup Step 5 — which cannot describe one. A real futurity prices the same class three ways depending on how the horse got there ($75 / $100 / $150 on the North Star form), closes entries on a stated date after which every class carries a late fee, charges an office fee per horse that depends on club membership, and hands out Hi-Point awards over a named subset of its classes. None of that fits in an `amount_cents`. Shaped after `side_pots` — a named programme spanning several classes that exhibitors opt into, with standings — with two deliberate differences. **An entry is an enrollment of a horse, not a bet on classes:** the lettered futurity classes are ordinary `classes` entered through ordinary `entries`, and `futurity_entries` records that a horse is in the programme at a given tier, with the money derived in `billing.futurity_charge_cents` (tier × classes entered + office fee + late fee × classes). **The futurity supplies the class price,** so a futurity class carries `entry_fee_cents = 0` — anything that prices one double-charges, which the UI warns about rather than silently correcting. `futurity_entries.entered_at` is a stored date and never `now()`, the same rule as `show_entry_reservations.reserved_at`: comparing against today would drop a late fee on every existing enrollment the moment the deadline passed. `futurity_division_classes.scoring` is `counts` or `best_of_group`; classes sharing a `group_name` contribute exactly one result between them, which is how "all three pleasure classes may be entered, but only the best counts" is expressed. Scoring reuses the side pot vocabulary (`sum_placings` / `sum_scores`) because the app has no points table — do not invent a third scale without first deciding what a point is. |
| `106_per_show_fee_unit.sql` | Add `per_show` to the `show_fees.unit` CHECK and to `RESERVABLE_FEE_UNITS`. The reservable units were per stall / per bag / per night, which between them cannot price the commonest camping arrangement at a weekend show: an electrical hook-up sold as one flat charge per spot for the whole event. MNSPHC sells exactly that ("$60 for the weekend"), and the closest reservable unit was `per_night`, which bills a two-day show twice. `flat` is wrong for a different reason — a flat fee is charged once however many you have, so it cannot express "two hook-ups"; `per_show` is charged once **per thing reserved**, however long the show runs. Also repairs drift the rewrite exposed: `per_judge` had been in the application's `FeeUnit` enum since 060 but never in the database CHECK, so a fee priced per judge — how every rate on an APHA show bill is quoted — passed Pydantic and then failed on INSERT. |
| `105_mnsphc_association.sql` | Seed the Minnesota North Star Paint Horse Club into `associations` as a `club` row. MNSPHC hosts the Splash of Color / Paint-O-Rama shows, and its own "All Breed" classes sit on an APHA show bill beside the WSCA ones on their own price scale ($8 per judge against WSCA's $5) — so a show has to be able to say it is MNSPHC-sanctioned through `show_sanctioning`, and an exhibitor needs somewhere to hold the membership the club's futurity office fee is priced against ($10 member, $20 non-member). A **club, not a breed** and emphatically not a new `show_type`: nobody registers a horse with MNSPHC, and an MNSPHC-sanctioned show is an APHA (or OPEN) show carrying the club overlay, exactly as with NSBA and WSCA. Idempotent on the unique `code`, so it survives the create_all race. |
| `104_preferred_back_number.sql` | Add `show_entries.preferred_back_number` — the back number the exhibitor asked for, as against `back_number`, which is what the show issued. "Can I have 42 again?" is one of the commonest questions a show office fields before a show; it was answered by email and keyed in by hand, which is the workflow this app exists to remove. Kept as a second column rather than folded into `back_number` because the two answer different questions and diverge the moment the office renumbers — and that divergence ("asked for 42, has 87") is exactly what the desk wants to see. Deliberately **not** unique: several people may want the same number, and only one can have it, which is what the existing `UNIQUE (show_id, back_number)` already decides. `PUT /shows/{id}/register/back-number` grants the request outright when nothing else at that show holds the number — a number nobody else wants is not a decision anyone needs to make, and a "preference" that still leaves the exhibitor waiting on a secretary is the old workflow with an extra table. |
| `103_contact_message_sender_identity.sql` | Add `show_contact_messages.sender_user_id` / `sender_exhibitor_id` (both nullable, `ON DELETE SET NULL`). The table was built for visitors with no account, so every sender field is self-reported text joined to nothing — right for a stranger asking about stall availability, wrong for the exhibitor entered in nine classes asking whether their Coggins arrived. The secretary reading a name in a free-text field cannot tell that person from someone who has never been to the show, and answering usually depends on knowing. Asking the sender to type their back number would be a self-reported answer to an identity question, so the stamp is written by the backend from the session and never from the body; NULL still means exactly what it meant before. SET NULL rather than CASCADE on both, because a message is a record of a conversation the office had and closing an account should not delete the question or its answer. |
| `102_user_security_question.sql` | Add `users.security_question` / `security_answer_hash` (a pair, enforced by CHECK) plus `security_answer_failed_attempts` / `security_answer_locked_until`, backing self-serve password reset at `/forgot-password`. See the Forgot Password section in [auth.md](auth.md) for why a self-written question rather than a mailed token, and why the lockout closes the *reset route* and never the login. |
| `101_attested_health_expiry.sql` | Add `show_verifications.attested_expiry` — the expiry printed on the paper the office was handed. Migration 098 let the desk sign off that it had inspected a Coggins the app had never been shown, but the sign-off recorded only that somebody looked: the horse kept reading "No Coggins on file" and stayed on the office's own chase list, so a secretary who had just held a valid negative test was still being told to go and find it. Clearing the flag on the click alone was the tempting fix and the wrong one — "I looked at this" and "this is valid" are different claims, and collapsing them would let one click clear a flag on a test that expired years ago. Optional, so an illegible or genuinely lapsed document is still recordable as inspected with the horse left flagged. A staff-entered value, like `show_waiver_signatures.signed_name` and unlike everything else in this table, because the app cannot derive a date off a document it has never seen. CHECK-constrained to `horse_health_document`. **Superseded in October 2026, with no schema change**: at the show office's request the inspection itself now clears the flag for that show and the desk no longer asks for the date — see "Health paperwork" in [design/desk.md](design/desk.md). |
| `100_drop_trainer_membership_verification.sql` | Reverse the `trainer_membership` kind added by 098 and drop the `trainer_id` column, index, and CHECK branch it needed. The reasoning for adding it was sound as a rule — a professional's card is what makes an amateur class an amateur class — but wrong about who does the checking: the trainer is not standing at the counter, has no entry and no back number, and their card is the association's business rather than this show's. The check was permanently unverified and quietly inflated every outstanding count. Reversed rather than left dormant, because a kind nothing writes and a column nothing populates is the `entries.back_number` trap. `horse_health_document` and `document_type` stay. |
| `099_show_waivers.sql` | Add `show_waivers` and `show_waiver_signatures` — the signed entry blank and liability release, which pointed at nothing at all before this. Free text on the way in because the wording comes from the venue's insurer or the fair board. Signatures land in one table from two routes: the exhibitor types their name at sign-up, or staff record a paper blank with `on_paper` set, so a show running entirely on clipboards still gets a working outstanding count. `signed_by_guardian` + `guardian_relationship` because a release signed by a minor is not a release and youth classes are a third of a schedule. Emergency contacts deliberately get no table — `exhibitors` has carried them since migration 041 and a per-show copy would be a second, staler answer to "who do we call". |

There are duplicate `024_*` migration numbers. Preserve the existing filenames and ordering behavior; do not rename already-applied migrations casually.

## Running Migrations

Preferred local command on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File database/migrate.ps1
```

Fallback for direct SQL through Docker:

```bash
PSQL_URL="${DATABASE_URL/postgresql+asyncpg/postgresql}"
docker run --rm postgres:16-alpine psql "$PSQL_URL" -v ON_ERROR_STOP=1 -c "<SQL statement>"
```

If a manual migration file is applied outside the runner, also insert its filename into `_migrations`.

## Recent Schema Updates

### New table: `show_documents` + `shows.showbill_source` (migration 127)

Which show bill the Show Bill button opens: the one the app generates from this
show's own classes, judges, fees and policies, or a file the show uploaded.

`shows.showbill_source` is `generated` (the default, and every show before this)
or `uploaded`. `show_documents` holds the file, shaped after `horse_documents`
and `trainer_documents`: `id`, `show_id` (CASCADE), `document_type`
(`SHOWBILL` only for now), `original_filename`, `file_data` BYTEA, `mime_type`,
`file_size`, `uploaded_by_user_id` (SET NULL), `created_at`. Unique on
`(show_id, document_type)` — the upload endpoint replaces rather than appends,
because a show bill has no history worth keeping here and two rows would leave
every reader picking one.

**The generated bill is still the default and still the recommendation.** It
cannot fall out of date with the schedule it describes: a secretary who adds a
class or moves a fee has already updated it. The upload exists because refusing
it never made a club with a designed, already-printed show bill use the
generated one — it made them e-mail a PDF this app never saw.

**The choice and the file are two separate facts.** `showbill_source` may only
read `uploaded` while a SHOWBILL row exists. That is enforced in
`routers/show_documents.py`, not in a CHECK, because a constraint cannot see
another table: `PUT /shows/{id}/showbill-source` 422s the mismatch and
`DELETE /shows/{id}/showbill-document` resets the column in the same
transaction. Every read returns `effective_source` beside `source` and every
renderer reads the former, because the one thing a show bill must never be is
blank.

**Uploading is not publishing.** `POST` puts the file on record and leaves the
source alone, so a manager can compare their club's PDF against the generated
bill without every exhibitor's Show Bill button changing underneath them.

**An uploaded bill hides nothing.** `/shows/[id]/showbill` prints the generated
document beneath the upload, under its own heading, because that is the fee
list `GET /shows/{id}/fees/public` charges from.

**No staleness check, deliberately.** Telling a reader "this PDF predates the
schedule" would mean comparing the upload date against the last change to
`classes`, `show_fees` and `show_judges`, and none of the three carries an
`updated_at`. The upload date is stamped on the page instead, beside a line
saying classes and fees may have changed since.

There is **no relationship from `Show` to `ShowDocument`**. `_serialize` builds
the show payload by hand for every row of the show list; a `lazy="selectin"`
relationship would pull a multi-megabyte BYTEA into memory per show, and a lazy
one would be `MissingGreenlet` inside an async request. Metadata reads select
the columns they want by name; the download endpoint is the only reader that
asks for `file_data`.

### New table: `show_payments` (migration 096)

The other half of the money. `billing.build_bill` has always itemized what an
exhibitor *owes*; nothing recorded the check handed over at the desk. Without
this table an "outstanding balance" is arithmetically the full bill for every
exhibitor, forever, which is why the Financials screen could not exist before it.

Columns: `id`, `show_entry_id` (CASCADE), `amount_cents`, `method`
(`cash` / `check` / `card` / `transfer` / `other`), `reference`, `received_on`,
`note`, `recorded_by` (SET NULL), `recorded_by_name` snapshot, `created_at`.
Indexed on `show_entry_id` (every read is "all payments for this show") and on
`received_on` (reconciling a day).

**This records a payment; it does not process one.** No card is handled, no
processor is called, nothing is charged. The office takes cash or a check and
writes down that it happened — the same shape as `show_verifications`, which
records a document a human physically inspected.

**Scoped to the account, not the charge.** `show_entry_id` is the exhibitor's
account at that show. A show office takes one check for the whole bill;
allocating tenders against specific line items would be a full
accounts-receivable ledger and nobody at the desk works that way. Balance is
therefore `bill total − payments`, per exhibitor per show.

**`amount_cents` is signed.** A refund is a negative row, never an edit to or
deletion of the original payment — the original is a fact about money that
moved, and erasing it balances the account while losing the audit trail. The
CHECK excludes only zero. `DELETE` is for a row typed in error.

`recorded_by_name` is denormalized beside the FK for the same reason
`show_verifications.verified_by_name` is: "who took this $600" is exactly the
question asked when the drawer does not balance, and seasonal staff accounts get
removed.

### New tables: the judge's card (migration 122)

`results.raw_score` held a total — the number somebody worked out on paper and
keyed in. Five tables hold the paper:

| Table | Holds |
| --- | --- |
| `judging_systems` | How a card is marked: base, per-maneuver range and step, what a row is called, any ceiling. |
| `judging_penalties` | That system's named penalties — a fixed `value`, or a `min_value`/`max_value` range the judge picks within. |
| `judge_cards` | One worksheet: this entry, this class, this judge. |
| `card_maneuvers` | The per-maneuver or per-fence scores on it. |
| `card_penalties` | The penalties applied to it. |

Plus `classes.judging_system_id` (which card a class is marked on, NULL meaning
the scribe types a total) and `result_audit.old_score` / `new_score`.

**`judge_cards` is keyed on `(class_id, entry_id, judge_id)`, not on a `results`
row.** Two partial unique indexes, because NULLs are distinct in a plain unique
index and the unattributed card would otherwise accept duplicates — the same
shape migration 095 used. The reason it is not a foreign key to `results.id` is
load-bearing: `bulk_save_results` is a delete-all-then-insert-all within one
judge's card, and the scribe screens autosave on a 1.5 second settle. Anything
hanging off `results.id` with `ON DELETE CASCADE` would be destroyed every time
somebody typed a digit.

`computed_score` is `base + Σ maneuvers − Σ penalties`, clamped to the system's
`score_max` and never below zero, in `backend/judging.py`. `override_score` is a
human disagreeing with the arithmetic and writes a `result_audit` row. The card
does **not** write `results.raw_score` — the scribe screen carries the effective
score into the ordinary save, so that column keeps exactly one writer.

The seed carries three APHA systems with the scales and penalty tiers the rule
text states. The base score of 70 is a default, not a citation, and each row's
`notes` says so. Ids are supplied explicitly for the same reason migration 114's
are: a table `create_all` reached first has no `DEFAULT` on `id`.

### Five outcomes and a broken tie (migration 121)

`results.place` was NOT NULL. Every row on a card therefore claimed a placing,
and a disqualification, an elimination, a declared zero and a no score all had
to be entered as a blank — indistinguishable from a horse the scribe has not
reached yet.

```sql
ALTER TABLE results ALTER COLUMN place DROP NOT NULL;
ALTER TABLE results
    ADD COLUMN outcome TEXT NOT NULL DEFAULT 'placed',
    ADD COLUMN outcome_note TEXT,
    ADD COLUMN tiebreak_rank INTEGER;
```

`outcome` is one of `placed`, `zero_score`, `no_score`, `disqualified`,
`eliminated`, with `ck_results_placed_has_place` requiring a place only on
`placed`. **Only `placed` and `zero_score` rank** — a declared zero is a number
the sheet compares (SC-265.E.4-6 separates it from a No Score for exactly that
reason) and belongs below everyone who scored, not off the card. A row that does
not rank keeps whatever place the scribe gave it rather than having it cleared,
because AM-111.D leaves a rider eliminated during an Over Fences ride-off in the
placings and the app cannot see that a ride-off happened.

`tiebreak_rank` is how the judge separated two equal scores, lowest first, kept
apart from `raw_score` so recording the decision never edits the number the
judge called. `rank_card` sorts on `(score, tiebreak_rank)`.

**The nullable `place` is the migration's real cost.** Six read paths compared
or sorted on it and every one raises the first time a judge throws a horse out;
they all go through `backend/placings.py` now. The `UPDATE` backfills all
existing rows to `placed`, so no published result or settled standing moved.

### Placings are per judge (migration 095)

A ranch or breed show routinely runs a **panel**: four APHA judges and two WSCA
judges on the same day, each placing the same class independently off their own
card. `results` had no way to say whose card a placing came from, so a class
could hold exactly one set of placings and the second judge's entry overwrote
the first.

`results` gains `judge_id`, a nullable FK to **`show_judges`** — the assignment,
not the registry `judges` row. Who placed a class is a fact about this show; the
same judge working two shows files two independent sets of cards.

`NULL` means **unattributed**, and is a real state rather than missing data:

- results entered before any judge was assigned to the show, and
- pre-migration results on a show that has more than one judge, which the
  backfill deliberately refuses to attribute.

The backfill only fills in shows with **exactly one** judge assigned, where the
single card on file can only have been that judge's. Guessing on a panel show
would put a name against placings that judge may never have given.

Uniqueness moved and the old constraint had to go outright:

| Before | After |
| --- | --- |
| `UNIQUE (class_id, place, entry_id)` | `UNIQUE (class_id, judge_id, entry_id) WHERE judge_id IS NOT NULL` |
| — | `UNIQUE (class_id, entry_id) WHERE judge_id IS NULL` |

The old triple is not just superseded — every judge on a panel awards a 1st, so
two judges placing the same horse first produce the identical
`(class_id, place, entry_id)` and the constraint would reject the second card.
Two *partial* indexes rather than one plain one because NULLs compare as
distinct in a unique index, which would let an unattributed row be stored twice.

`ON DELETE RESTRICT` on the FK: unassigning a judge who has already handed in
placings must not delete them. `DELETE /shows/{id}/judges/{assignment_id}`
checks first and returns 409 naming the count, so the office clears the card
deliberately instead of by side effect.

Consequences elsewhere in the schema and code:

- `Entry.results` is a **list** (it was `uselist=False`); an entry now holds one
  row per judge who placed its class.
- Place derivation for `pattern`/`time` classes ranks **within each judge's
  card**. Pooling them would make a 71.5 from one judge tie a 71.5 from another,
  and would make each judge's placings depend on how many other judges had
  filed.
- The results bulk save replaces **one judge's card**, not the whole class —
  see [frontend.md](frontend.md#per-judge-placings) for why that matters with
  autosave.
- Anything counting result rows must count distinct entries instead
  (`classes.list_classes` did not, and reported 24 placed in an eight-horse
  class with three judges).

### Early-bird rate on a show fee (migration 092)

Show bills price stalls, shavings and camping two ways — one number if you
reserve by a date, a higher one after — because the office has to know how much
of the barn to hold before it can plan the grounds. `show_fees` could store only
one number.

`show_fees` gains a **pair**:

- `early_amount_cents INTEGER NULL` — the discounted per-unit price
- `early_deadline DATE NULL` — last day it is available, inclusive
- `early_deadline_time TIME NULL` — the hour printed beside it (migration 190), local wall-clock, no zone; display only — the rate still turns on the day. A CHECK refuses an hour with no day, and clearing the day clears it.

A discount is live only when *both* are set. One without the other is a
half-finished edit in the fee editor, not a price, so it is ignored by
[backend/billing.py](../backend/billing.py) and rejected outright by
`POST`/`PATCH /shows/{id}/fees` — a secretary who filled in an amount and no
deadline believes the discount is live, and the exhibitor screen would say
otherwise. `amount_cents` remains the standard (post-deadline) rate, so every
existing fee bills exactly as it did before.

The columns sit on `show_fees` generally, but only **reservations** consume
them, so the router also rejects an early rate on a unit outside
`RESERVABLE_FEE_UNITS`. Class entry fees live on `classes.entry_fee_cents` and
are never reserved — an early rate on a `per_entry` row would have nothing to
apply to.

`show_entry_reservations` gains `reserved_at DATE NOT NULL DEFAULT
CURRENT_DATE` (backfilled from `created_at`, so existing rows are dated when
they were actually booked). **That date, never "today", decides the rate.**
Pricing off the current date would silently reprice a booking the moment a
deadline passed, which is the one thing an early rate promises not to do.

`reserved_at` is set once when a line is first created and **preserved** when
the exhibitor amends their sign-up — which is why `PUT /shows/{id}/register/signup`
updates existing reservation lines in place instead of replacing them wholesale.
Recreating the rows would re-date them, so an exhibitor who reserved stalls in
April would lose the early rate the moment they came back in July to change
their arrival date. The deliberate consequence: raising the quantity on a line
booked before the deadline keeps the early rate on the whole line, which is how
a show office behaves anyway. Removing a line and re-adding it later does not —
that is a new booking, dated today.

Both the date the reservation is stamped with and the deadline it is compared
against are plain dates in the server's timezone (UTC in the containers), like
every other date gate in this app. Secretaries should set deadlines with a day
of slack rather than expecting a to-the-hour cutoff.

### New table: `show_contact_messages` (migration 091)

An inbox for the public contact form, so a visitor with no account can reach a
show. Deliberately **stored, not forwarded**: `mailer.py` is best-effort and
returns None with no SMTP configured, so an email-only contact form would
accept a message, tell the sender it was sent, and lose it.

Columns: `id`, `show_id` (CASCADE), `sender_name`, `sender_email`,
`sender_phone`, `subject`, `message`, `status` (`new` / `read` / `archived`),
`handled_by_user_id` (SET NULL), `handled_at`, `created_at`. Indexed on
`(show_id, created_at DESC)` for the inbox and a partial index on
`show_id WHERE status = 'new'` for the unread badge.

**Everything about the sender is self-reported and unverified** — the feature
exists for people without accounts, so no column here is joined back to
`users`. Never treat `sender_email` as an identity.

Numbered 091 because the repo already had a `090_show_paperwork_verification.sql`;
"migration 090" elsewhere in the docs means `show_verifications`.

### New table: `show_verifications` + `horses.created_by_user_id` (migration 090)

The show office's record of paperwork it has **physically inspected**. Three
kinds share one table because the actor, the question, and the staleness rule
are identical for all of them:

| `kind` | Subject columns | What staff read | Value snapshotted |
| --- | --- | --- | --- |
| `horse_age` | `horse_id` | The foaling date on the registration papers | `horses.foaling_date` (ISO) |
| `horse_registration` | `horse_id` + `association_id` | The registration number on the papers | `horse_registrations.registration_number` |
| `exhibitor_membership` | `exhibitor_id` + `association_id` | The rider's membership card | `exhibitor_registrations.member_number` |

`ck_show_verifications_subject` enforces which subject columns each kind
populates, so a row cannot describe a shape nobody handles.

Columns: `id`, `show_id` (CASCADE), `kind`, `horse_id` / `exhibitor_id` /
`association_id` (all CASCADE, all nullable per kind), `verified_value`, `note`,
`verified_by` (SET NULL), `verified_by_name` snapshot, `created_at`.

**Scope is per show.** A verification is a show attesting that *its own* office
saw the document, not a permanent property of the horse or the person — the next
show runs its own gate, and one bad sign-off cannot propagate forward. Same
reasoning as `coggins_override_audit`.

**`verified_value` is what makes the record honest.** Staff verify a *value*, not
a row, so the on-file value is snapshotted at sign-off. Edit the number
afterwards and the check reads back as `stale` instead of staying green. The
backend derives this column itself and never accepts it from the request —
a caller able to name the value it "verified" could attest to anything.

Uniqueness is **three partial indexes**, not one composite UNIQUE: the subject
columns are deliberately nullable per kind and Postgres treats NULLs as
distinct, so a plain UNIQUE would not stop the same horse's age being signed off
twice.

- `uq_show_verifications_horse_age` on `(show_id, horse_id) WHERE kind = 'horse_age'`
- `uq_show_verifications_horse_registration` on `(show_id, horse_id, association_id) WHERE kind = 'horse_registration'`
- `uq_show_verifications_exhibitor_membership` on `(show_id, exhibitor_id, association_id) WHERE kind = 'exhibitor_membership'`

`horses.created_by_user_id` (SET NULL) is added in the same migration because
090 also lets show staff create a horse for an exhibitor at the desk.
`created_by_exhibitor_id` cannot attribute that — staff have no exhibitor record
— and it stays NULL for staff-created horses, which is also how the profile's
horse list distinguishes them (that list reads `created_by_exhibitor_id` **or**
an `exhibitor_horses` link, so the staff path writes the link).

This table was created by `create_all` before the migration ran on the
development database, and the constraints and partial indexes survived only
because they are declared in `backend/models.py` as well — see the next section.

### CHECK constraints lost to the create_all race (migration 089)

Backend startup runs `Base.metadata.create_all`, which races the migration
runner. On a database where the app booted first, migrations 087 and 088 found
their tables already present and their `CREATE TABLE IF NOT EXISTS` was skipped
**in full** — including the CHECK constraints, which existed only in the SQL.
Indexes and comments still applied, because those are separate statements, so
the shortfall was precisely the checks and nothing else. This is the failure
mode idempotent DDL does *not* protect against: the table exists, so it looks
applied, but it is not the table the migration describes.

**Writing a new migration: declare constraints in `backend/models.py` too**,
with the same explicit name the SQL uses. A constraint that lives only in the
migration is silently absent on every create_all-first database. Migration 089
is the catch-up for databases already past that point:
`ck_horse_access_requests_kind`, `ck_horse_access_requests_status`,
`ck_show_entry_reservations_quantity`.

### New table: `horse_access_requests` (migration 087)

Consent, pending, for a horse changing hands. Two flows share one table because
they are the same shape — a request that only takes effect when a specific
person says yes:

| `kind` | Requester | Approver | On approval |
| --- | --- | --- | --- |
| `link` | An exhibitor who wants the horse on their profile | The horse's current owner | Writes the `exhibitor_horses` row |
| `transfer` | The current owner | The person receiving the horse | Moves `horses.owner_exhibitor_id`, then writes `exhibitor_horses` for them |

`approver_exhibitor_id` is always "whoever must press the button", which is why
approve/decline is one code path (`_apply_decision` in
[backend/routers/horse_access.py](../backend/routers/horse_access.py)).

Columns: `id`, `token` (UNIQUE), `kind`, `horse_id` (CASCADE), `horse_name`
snapshot, `requester_exhibitor_id` / `approver_exhibitor_id` (both SET NULL),
`requested_by_name` / `approver_name` / `approver_email`, `status`
(`pending` / `approved` / `declined` / `cancelled` / `expired`), `message`,
`email_sent` (NULL = never attempted, FALSE = attempted and failed),
`expires_at`, `responded_at`, `created_at`.

A partial UNIQUE index on `(horse_id, requester_exhibitor_id, kind) WHERE
status = 'pending'` allows one outstanding ask at a time without blocking a
fresh request after a decline. Horses CASCADE; the exhibitors SET NULL so a
closed account doesn't erase a horse's history.

The token is the authorization for the decision page, matching `user_invites` —
single-use, 30-day TTL. It is emailed *and* shown to the requester for copy and
paste, because SMTP is optional here and an undelivered email must not be the
reason a sale can't be recorded.

### Show sign-up: `show_entries` columns + `show_entry_reservations` (migration 088)

`show_entries` gains `registered_at TIMESTAMPTZ`, `arrival_date DATE`,
`departure_date DATE`, and `registration_notes TEXT`. `registered_at` is the
sign-up gate: set means the exhibitor completed sign-up, NULL means the row is
a shell a secretary created while adding a late entry by hand. The migration
backfills `registered_at` from `created_at` on every existing row, so anybody
already registered stays registered.

`show_entry_reservations` records how many of each show fee an exhibitor booked:

- `id`, `show_entry_id` (CASCADE), `show_fee_id` (CASCADE), `quantity` (>= 0),
  `created_at`
- UNIQUE `(show_entry_id, show_fee_id)`

It points at `show_fees` rather than restating stalls/shavings/camping as
columns. The secretary already configures those rows with prices and units, and
which ones an exhibitor may reserve is derived from the **unit** —
`per_stall`, `per_bag`, `per_night`, `per_day`, `per_show` (`RESERVABLE_FEE_UNITS` in
[backend/billing.py](../backend/billing.py)) — so a show that adds its own
per-stall fee is offered without a schema change.

`quantity` has no meaning apart from the unit it was booked under, and nothing
downstream re-reads that unit: `build_bill` multiplies rate × quantity and
prints the unit as a label. So a fee's **price** may change freely — the
`reserved_at` early-rate rule already decides who pays which — but its **unit**
may not once anybody holds a reservation. `PATCH /shows/{id}/fees/{fee_id}`
returns 409 in that case (migration 108); changing how a line is charged means
removing it and adding it again, which drops the reservations openly instead of
re-pricing them in silence.

### Preferred back number: `show_entries.preferred_back_number` (migration 104)

One nullable `INTEGER`, and no constraint of its own. It is what the exhibitor
asked for during class registration; `back_number` stays what the show issued.

`PUT /shows/{id}/register/back-number` grants the request when nothing else at
the show holds that number, so in the ordinary case the two columns agree and
the exhibitor walks away with the number they wanted. They diverge when the
office renumbers, and the desk renders "asked for 42" under the field so staff
see it before the exhibitor asks at the counter.

Three deliberate limits:

- **Only while the show is `PUBLISHED`.** `_load_published_show_or_403` closes
  the endpoint when the show goes `ACTIVE` — by then numbers are printed,
  hanging on backs, and written on judges' cards.
- **Clearing drops the wish, not the number.** Handing a number back is not
  something anyone asks for at a horse show, and an empty text box releasing an
  assignment the office may have made independently would be a surprise.
- **Auto-assign honours it.** `POST /shows/{id}/back-numbers/auto-assign` claims
  requested numbers first and fills the rest from the lowest free number, rather
  than numbering straight through 1..N and undoing every request in one click.
  It also nulls the target set before refilling it, because Postgres checks
  `UNIQUE (show_id, back_number)` per statement and reassigning in place can
  swap two numbers through an invalid halfway state.

### New tables: `judges`, `judge_associations` (migration 085)

A judge used to exist only as a row on `show_judges`, so their name, contact
details, and affiliations were retyped into every show that hired them. The
judge is now the record; the show assignment only points at it.

`judges`:

- `id` UUID primary key
- `first_name`, `last_name` TEXT NOT NULL
- `email`, `phone` TEXT nullable
- `is_active` BOOLEAN NOT NULL default TRUE
- UNIQUE index on `(lower(first_name), lower(last_name), lower(coalesce(email,'')))` — name + email is the identity rule, the same one the old "known judges" dropdown applied in Python

`judge_associations`: `(judge_id, association_id)` — what the judge is carded
with, referencing `associations`, **not** `show_types`. The migration carried
the old `show_judge_affiliations` rows across by matching codes and dropped
that table; OPEN affiliations were discarded because OPEN has no `associations`
row (migration 080) and never meant an affiliation.

`show_judges` changed shape in the same migration: `judge_id` UUID NOT NULL FK
-> `judges.id` (`ON DELETE RESTRICT`), UNIQUE `(show_id, judge_id)`, and the
`first_name` / `last_name` / `email` / `phone` columns were dropped. Existing
rows were deduplicated into the registry by that identity rule before the drop.

### New table: `trainers`

- `id` UUID primary key
- `user_id` UUID nullable FK -> `users.id` (`ON DELETE CASCADE`), unique when present
- `name` TEXT NOT NULL
- `first_name` TEXT NOT NULL (migration 050; editable source of truth)
- `last_name` TEXT NOT NULL (migration 050; editable source of truth)
- `name` TEXT NOT NULL derived display field retained for existing trainer list/profile responses
- `private_phone` TEXT nullable, required by trainer self-service once a trainer account is linked
- `phone` TEXT nullable public phone
- `email` TEXT nullable public email
- Public profile (migration 049): `business_name`, `city`, `state`, `country` (NOT NULL default `'US'`), `website`, `bio`, `social_facebook`, `social_instagram`, `social_tiktok`
- `is_public` BOOLEAN NOT NULL default FALSE — gate for ad-facing exposure
- Compliance (migration 049): `safesport_completed_at` DATE (valid 1 year), `background_check_expires_at` DATE
- `has_liability_insurance` BOOLEAN NOT NULL default FALSE — self-attested
- `created_at` TIMESTAMP WITH TIME ZONE

### New table: `trainer_registrations` (migration 049)

Mirrors `exhibitor_registrations` with extra credential fields:

- `id` UUID primary key
- `trainer_id` UUID NOT NULL FK -> `trainers.id` (`ON DELETE CASCADE`)
- `association_id` UUID NOT NULL FK -> `associations.id` (`ON DELETE CASCADE`) — was `show_type_id` -> `show_types.id` before migration 080
- `member_number` TEXT NOT NULL
- `status` TEXT NOT NULL default `'general'`, CHECK `('professional','non_pro','general')` — captures AQHA Professional Horseman / NRHA Pro / Non Pro distinction
- `expires_at` DATE nullable
- UNIQUE `(trainer_id, association_id)`

### New table: `trainer_documents` (migration 049)

BYTEA storage parallel to `exhibitor_documents`, currently restricted to one `HEADSHOT` per trainer (partial unique index). The CHECK can be extended in a follow-up migration to accept COI, W-9 indicator, etc.

- `id` UUID primary key
- `trainer_id` UUID NOT NULL FK -> `trainers.id` (`ON DELETE CASCADE`)
- `document_type` TEXT NOT NULL CHECK `('HEADSHOT')`
- `original_filename`, `file_data` BYTEA, `mime_type`, `file_size`
- `uploaded_by_user_id` UUID nullable FK -> `users.id` (`ON DELETE SET NULL`)
- `created_at` TIMESTAMPTZ
- Partial unique index `idx_trainer_documents_one_headshot` on `(trainer_id)` where `document_type = 'HEADSHOT'`

### Updated table: `horses`

- `trainer_id` UUID nullable FK -> `trainers.id` (`ON DELETE SET NULL`)
- `trainer_name` TEXT free-text fallback when no trainer registry entry is linked

### Updated table: `shows` (migration 043)

- `aqha_show_number` TEXT nullable
- `aqha_approval_status` TEXT default `NOT_SUBMITTED`, `aqha_approval_submitted_at` DATE, `aqha_approval_notes` TEXT — **unused since 2026-11-15** (every show is taken as already approved). No longer mapped by the ORM; to be dropped in a contract release once the code that stopped mapping them is live.

### New table: `aqha_standard_classes`

> **Superseded by migration 114.** This table was dropped and its rows carried into
> `association_standard_class_versions`. The section below records what migration 043
> created; refreshing the list is now an admin upload at `/admin/standard-classes`.

- `code` TEXT primary key
- `name` TEXT NOT NULL
- `division` TEXT NOT NULL
- `sort_order` INTEGER NOT NULL default `0`
- `source_year` INTEGER nullable
- `notes` TEXT nullable

The 2026 AQHA Class Master Listing is stored as `database/seeds/aqha_standard_classes.csv` after extraction from the official PDF. The loader that filled this table (`scripts/import_aqha_standard_classes.py`) was removed with migration 114 — refreshing the list is now an admin upload at `/admin/standard-classes`, which versions each change rather than overwriting in place.

### Updated table: `users` (migration 044)

- `aqha_management_workshop_completed_at` DATE nullable
- `first_name` TEXT NOT NULL (migration 050; editable source of truth)
- `last_name` TEXT NOT NULL (migration 050; editable source of truth)
- `full_name` TEXT NOT NULL derived display field retained for existing user/session responses

AQHA validation checks assigned show managers and show secretaries for a workshop date within 3 years of the show start date.

### Updated table: `exhibitors` (migration 041)

- `phone` TEXT nullable
- `address` TEXT nullable
- `city` TEXT nullable
- `state` TEXT nullable
- `zip` TEXT nullable
- `emergency_contact_name` TEXT nullable
- `emergency_contact_phone` TEXT nullable
- `parent_guardian_name` TEXT nullable
- `parent_guardian_phone` TEXT nullable

## Core Entities

```mermaid
erDiagram
    users ||--o| exhibitors : "may link to"
    users ||--o{ show_managers : manages
    users ||--o{ show_secretaries : secretaries
    users ||--o{ show_scribes : scores

    venues ||--o{ shows : hosts
    show_types ||--o{ shows : primary_type
    shows ||--o{ show_judges : hires
    judges ||--o{ show_judges : officiates
    judges ||--o{ judge_associations : carded_with
    associations ||--o{ judge_associations : cards
    shows ||--o{ show_affiliations : has
    shows ||--o{ classes : schedules
    shows ||--o{ show_entries : assigns_back_numbers

    classes ||--o{ class_associations : has_codes
    classes ||--o{ entries : contains
    entries ||--o{ entry_team_members : rest_of_team
    exhibitors ||--o{ entry_team_members : rides_on
    classes ||--o{ side_pot_classes : bundled_in
    entries ||--o{ results : placed_as
    results ||--o{ result_audit : records_changes

    shows ||--o{ side_pots : runs
    side_pots ||--o{ side_pot_classes : bundles
    side_pots ||--o{ side_pot_entries : opt_ins
    side_pots ||--o{ side_pot_payouts : settles_to
    show_entries ||--o{ side_pot_entries : opts_into
    show_entries ||--o{ side_pot_payouts : receives

    exhibitors ||--o{ entries : enters
    exhibitors ||--o{ show_entries : receives_back_number
    exhibitors ||--o{ exhibitor_horses : linked_to
    exhibitors ||--o{ exhibitor_registrations : has
    exhibitors ||--o{ exhibitor_competition_cards : holds
    exhibitors ||--o{ exhibitor_documents : uploads
    exhibitors ||--o{ horses : owner_or_creator

    horses ||--o{ entries : competes_in
    horses ||--o{ horse_registrations : has
    horses ||--o{ horse_documents : uploads
    horses ||--o{ exhibitor_horses : extra_riders
```

This diagram is intentionally a domain map, not a full schema dump. Use it to choose the right feature path, then verify exact columns and constraints in `backend/models.py` and `database/migrations/`.

| Entity | Notes |
| --- | --- |
| `associations` | **Affiliation registry** (migration 080) — bodies a horse or person is registered/enrolled with, typed `breed` (AQHA, APHA, ApHC, FQHR) or `club` (NSBA, WSCA, MNSPHC). Everything storing a membership/registration number points here, and it is also the source for per-show club sanctioning. No OPEN row: Open means no breed association. |
| `show_types` | **Show configuration** — what kind of show is being put on, which drives eligibility and the standard class catalogs. Currently AQHA, APHA, ApHC, FQHR, OPEN. Distinct from `associations`: an AQHA *show* and an AQHA *registration* are different facts, so the same code legitimately appears in both lists. Clubs are not show types. |
| `venues` | Show locations: name, `address`, `city`, `state` and `zip` (migration 163). `created_by_user_id` (added in migration 053) tracks the creator so Show Managers can delete venues they created. A venue carries no staff. |
| `shows` | Event shell with primary show type, venue, dates, status |
| `show_affiliations` | Secondary associations available for selected classes |
| `rings` | Per-show arenas, each with `sort_order`; `venue_ring_id` is the venue ring it is (migration 204) |
| `venue_rings` | The rings and arenas at a venue, offered to every show held there (migration 204) |
| `judges` | **Judge registry** (migration 085) — the judge as a person: name, email, phone, `is_active`. Identity is name + email, enforced by a unique index, so the same judge is one row no matter how many shows hire them |
| `judge_associations` | Which associations a judge is carded with. Points at `associations` (affiliation registry), not `show_types` |
| `show_judges` | Assignment of a registry judge to a show, with `sort_order`. Carries no judge details of its own — `judge_id` is RESTRICT, so a judge who has officiated cannot be deleted out from under the history. Unique on `(show_id, judge_id)` |
| `divisions` | Per-show **disciplines** (Halter, Western Pleasure, Trail, Barrels). Each carries `default_score_type` (`placement` / `pattern` / `time`) that newly-created classes inherit when score_type is omitted. Legacy rows from before migration 048 are not auto-classified; secretaries may need to clean up names that are really sections. |
| `sections` | Per-show **age/skill brackets** (10 & Under, 11-13, Walk-Trot, Amateur). Each section is linked to one or more divisions via `division_sections` (M2M, migration 061). A section with no division memberships can't be used on classes. |
| `division_sections` | Join table on `(division_id, section_id)`. A composite FK on `classes(division_id, section_id)` references this table — pairing a class with an unregistered (div, sec) returns 422. Removing a section from a division that still has classes pairing them returns 409. |
| `standard_rings`, `standard_divisions`, `standard_sections`, `standard_division_sections` | Curated lookup lists used by the setup picker. `show_type_id NULL` is the generic fallback set. `standard_divisions` carries `default_score_type` for each discipline; `standard_division_sections` mirrors the per-show membership join. |
| `standard_classes` | Canonical per-show-type class catalog used by the Matrix setup picker (migration 068). Each row carries `class_code`, `class_name`, `default_score_type`, `default_entry_fee_cents`, and `sort_order`, anchored to a `(standard_division, standard_section)` cell via composite FK to `standard_division_sections`. AQHA seed comes from `scripts/generate_aqha_standard_library_seed.py` reading the 2026 Class Master Listing CSV. |
| `classes` | Competition classes; ordered by `sort_order`. `division_id` (discipline) and `section_id` (bracket) are **both required** (migration 061). The `(division_id, section_id)` pair must be a registered membership in `division_sections` — enforced by a composite FK. `score_type` is `placement` (judges rank), `pattern` (judges score numerically), or `time` (clocked event); set from `division.default_score_type` at create time when omitted. Bulk imports and section-less schedule-builder picks use the per-show "Unassigned" placeholder pair. |
| `class_associations` | Per-class association codes |
| `association_standard_class_versions` | **Every version of every class code an association has published** (migration 114). Type 2: `effective_date` / `inactive_date`, never updated in place, never deleted. A partial unique index on `(show_type_id, code) WHERE inactive_date IS NULL` allows one open version per code. Replaces `apha_standard_classes` and `aqha_standard_classes`, both dropped. |
| `association_standard_classes` | **View** — the open versions only (`inactive_date IS NULL`). This is the read surface for the class pickers and AQHA validation; read it through `backend/standard_classes.py` rather than querying the versions table, so a retired code cannot reach a picker. Mapped read-only in `models.py` and deliberately removed from `Base.metadata` so `create_all` never tries to make a table over it. |
| `association_class_imports` | One row per applied class-code upload: which association, the filename, who uploaded it, and the added / changed / retired / unchanged counts. `association_standard_class_versions.import_id` points back, so any catalog row can name where it came from. |
| `entries` | Exhibitor + horse in a class |
| `show_entries` | Show-level back number assignment, plus show sign-up (`registered_at`) and the number the exhibitor requested (`preferred_back_number`, migration 104) |
| `results` | Manual placings; `raw_score` carries the numeric input for `pattern` (judge score) and `time` (seconds) classes — `place` is derived from `raw_score` for those types |
| `result_audit` | Immutable placing change history |
| `coggins_override_audit` | One row per effective show-staff bypass of the Coggins entry gate: horse, which failure was bypassed (`missing` / `undated` / `expired`), who did it, and when |
| `document_extractions` | **Unused.** One row per AI read of an uploaded horse document (migrations 083, 084), from the reader removed in November 2026. Nothing maps, reads or writes it; it stays until a later migration drops it |
| `show_bill_imports` | One AI read of an uploaded show bill, and the show a person created from it after review (migration 141): the bill itself (`file_data`), `status` (`pending` while the background read runs), what the model read (`extracted`), the reviewed payload the show was made from (`accepted`), and `show_id`. A `pending` row older than twenty minutes is reported as failed by the reader. See [showbill-import.md](showbill-import.md) |
| `show_bill_import_documents` | **Supporting documents read with a show bill** (migration 201): a rules and information sheet, a futurity or stall form, in the order chosen. The bill stays on `show_bill_imports`. See [showbill-import.md](showbill-import.md) |
| `show_companies` | **The business that runs shows** — a club or management firm — and the unit a paid feature is sold to (migration 142). A name and `notes`, which only a GaitDesk admin reads and which hold the billing arrangement while the app takes no payment. Since migration 143 **`owner_user_id`** marks a company that *is* one independent person — named after them, made with their account, following their name until somebody renames it, and deleted with them (`ON DELETE CASCADE`). Names are unique on `lower(btrim(name))` **among organizations only**: two independent people can both be called Sarah Johnson |
| `show_company_members` | The accounts that work for a company, unique on `(company_id, user_id)`. Many to many: a freelance secretary may work for several clubs and gets every feature any of them has |
| `show_company_join_requests` | **Somebody waiting to be added to a company** (migration 143) — they typed an existing organization's name at sign-up (`source` `signup`), or somebody in the company asked for them from My Company Staff (`company`, migration 149), unique on `(company_id, user_id)`. `vouched_by_user_id` / `vouched_at` name the company member standing behind it. Not a membership — membership carries the company's paid features, so only a GaitDesk admin approves it, by adding the member, which deletes the request. The company's own staff may vouch for it or decline it (`routers/my_company.py`) |
| `show_registration_profiles` | **One show's copy of an exhibitor's profile** (migration 145), unique on `(show_id, exhibitor_id)`. The details columns mirror `exhibitors`; the three `*_saved_at` columns say which steps stopped following the profile. Children `show_registration_horses` (the horses on that registration, with the owner relationship for each) and `show_registration_memberships` (same shape as `exhibitor_registrations`). Nothing here is ever copied back to the profile |
| `point_systems` | **A high-point chart** (migration 147): `company_id` — the show company that owns it, whose people alone see and choose it; NULL is a GaitDesk standard system — every company may choose it, only an admin may change it (migrations 148, 151); deleting a company deletes its systems, and is refused while one is in use — `name` (unique case-insensitively within its owner), optional `association_id` saying whose rules it follows (for the picker only), `notes` printed under every leaderboard that uses it. Entered at `/admin/point-systems` (ADMIN) |
| `point_system_awards` | The chart's cells: `(point_system_id, min_entries, place) → points`. The largest band at or below the class size applies; a class smaller than the first band earns nothing. **a row is a range** (migration 152): it runs to one below the next row's `min_entries` and may pay as many places as the top of that range; the last row pays at most its own `min_entries`. Enforced by the router (`high_point.place_limits`) — migration 150's stricter `place <= min_entries` CHECK was dropped |
| `show_point_systems` | The system a show's leaderboard uses, one row per show; no row means no high point at that show |
| `circuits` | **A season circuit** (migration 147): `name`, `season`, `point_system_id` (nullable until chosen), `notes`, `created_by_user_id` — the account that manages it, beside any ADMIN |
| `circuit_shows` | Which shows count toward a circuit, `(circuit_id, show_id)`, both CASCADE. Added by the circuit's owner working that show; removable by the owner or the show's office |
| `show_patterns` | **Patterns a show put on file for exhibitors** (migration 146): `name` (unique per show, case-insensitively), optional `notes`, the file (`file_data` deferred in the model — read only by the download endpoint), `created_at`, and `file_uploaded_at`, which moves when the file is replaced. The pattern posted at the in-gate stays the official copy; `classes.pattern_posted_at` records that |
| `show_pattern_classes` | Which pattern a class runs (migration 146). Primary key `class_id` — one pattern per class — and `pattern_id`, indexed; both CASCADE. Written only through `PUT /shows/{id}/patterns/assignments`, which points the listed classes at one pattern (or at none), moving each off whichever pattern ran it and leaving a class already on that pattern untouched. Optional: a pattern with no rows is still on the exhibitor's list |
| `show_company_upgrade_requests` | **A company asking GaitDesk for a paid feature** (migration 144), unique on `(company_id, feature)` — one request per company, whoever pressed the button. Written by `POST /users/me/upgrade-requests`; listed on the feature's row at `/admin/companies` and counted on the admin home. **Switching the feature on deletes it** — the way adding a member answers a join request — and an admin may dismiss it without doing so |
| `show_company_features` | **Retired** (migration 170): a paid feature switched on for one company, from when features were sold one at a time (142) and then as add-ons to a plan (168). Emptied by 170 and read by nothing; a later release drops it. |
| `side_pots` | Optional money pool spanning multiple classes; carries `entry_fee_cents`, `payback_percent`, `scoring_method` (`sum_placings` / `sum_scores`), `eligibility_rule`, `payout_schedule` (JSONB keyed by entry-count band), and `status` (`open` / `closed` / `settled`) |
| `side_pot_classes` | Many-to-many: which classes feed each pot |
| `side_pot_entries` | Side pot entries, one per exhibitor (`show_entry_id`); pool size = `entry_fee_cents × paid count`, and `paid` defaults to true since buy-ins settle with the show bill rather than being collected per entry |
| `side_pot_payouts` | Frozen ranking + cents-per-place written on settle; tied entries split their combined share |
| `futurities` | A futurity programme within a show (migration 107) — `entry_deadline`, `late_fee_cents`, and `office_fee_member_cents` / `office_fee_nonmember_cents`. Not a `show_fees` row: a futurity prices one class several ways, by entrant category. Since 109 it also carries the words on its entry form — `entry_deadline_time` / `entry_deadline_timezone` (display only), `entry_instructions`, `award_notice`, `rules_notice`, `refund_policy` — and `requires_horse_pedigree` |
| `futurity_fee_tiers` | What one class costs per entrant category ("Category #1/#2/#3"). `futurity_entries.fee_tier_id` is `ON DELETE RESTRICT` — a tier with enrollments against it is a price somebody was quoted |
| `futurity_membership_options` | Optional club memberships the futurity sells at entry (migration 109). Charged once per enrollment on the futurity line. Distinct from `futurity_entries.is_member`, which decides the office fee: that is a card the entrant already holds, this is one they are buying |
| `futurity_classes` | Many-to-many: which classes belong to the futurity. Each carries `entry_fee_cents = 0`, because the tier supplies the price |
| `futurity_divisions` | Hi-Point award brackets (Yearling, 2 Year Old), each with a `scoring_method` reusing the side pot vocabulary, plus `award_name` / `reserve_award_name` — what the champion and reserve actually receive |
| `futurity_division_classes` | Which classes count toward a division, and how — `counts`, or `best_of_group` where classes sharing a `group_name` contribute one result between them |
| `futurity_entries` | One horse enrolled in one futurity, at one tier, with `is_member`, an optional `membership_option_id`, a free-text `shown_by_name` for when the owner is not showing, and a stored `entered_at` that decides the late fee |
| `users` | Login accounts and roles |
| `exhibitors` | Exhibitor profile/person records. Since migration 140 a row may also say **who wrote it**: `created_by_user_id` is the staff member who typed this person in at a registration desk (NULL means the row came from an account signing up, or predates 140), and `email` is the contact address the office was given -- a contact detail, never a login. |
| `exhibitor_horses` | Horses an exhibitor may ride beyond ownership |
| `entry_attestations` | What the entrant declared about an entry — kind, the exact words, who and when. Recorded, never verified (migration 118) |
| `exhibitor_registrations` | Exhibitor membership numbers per association, with `expires_at` — NULL means unknown, not current. **Required on a breed association** since migration 134; still optional on a club |
| `exhibitor_competition_cards` | A card the exhibitor holds for one division with one association, for one competition year (migration 134). Stores `valid_year`; the expiry is derived — 31 December of that year — and renewing means raising the year |
| `exhibitor_documents` | Exhibitor-uploaded documents (membership cards, amateur cards, youth cards, medical, ID, other). Card-type rows may carry a nullable `show_type_id` so the right card can be matched to the right association. |
| `horses` | Horse profile, owner link, optional trainer registry link with free-text fallback, breed/colour/pattern/registration/document links |
| `horse_patterns` | Coat spotting patterns — the second axis of a coat, independent of `horse_colors`. A Paint is a colour AND a pattern (migration 116) |
| `trainers` | Trainer registry used by horse profiles (`trainer_id`) |
| `horse_registrations` | Horse registration numbers per association |
| `horse_documents` | Uploaded documents stored as BYTEA for now. Served inline (`?inline=true`) for the desk's side-by-side viewer as well as as a download. |
| `show_waivers` | What a show asks exhibitors to sign: entry blank terms, liability release, venue rules. `futurity_id` (migration 109) narrows *who is asked* — set, only that futurity's entrants are counted and chased; NULL, everyone at the show, which is what every pre-109 row is |
| `show_waiver_signatures` | One exhibitor's signature on one waiver — typed at sign-up, or recorded from paper at the desk |
| `cert_org_users` | Association certification lookup data |

## Integrity Rules

- Shows cascade to rings, divisions, sections, classes, show staff links, show entries, and side pots.
- Classes cascade to entries, results, and side pot bundle rows. Deleting a section returns 409 from `routers/sections.py` if any class still references it (the per-section FK is RESTRICT). The composite FK `classes(division_id, section_id) → division_sections` is `ON DELETE CASCADE` (migration 071) so that show deletion can cascade cleanly; user-driven membership removal is still 409-guarded at the API layer.
- Horse deletion sets `entries.horse_id` to `NULL` to preserve history.
- Results changes should write audit rows for `placement` classes; pattern/time classes recompute `place` from `raw_score` on every save and skip the audit (the score is the editorial decision, not the derived placing).
- For `pattern` and `time` classes, `raw_score` is required on insert and update; the backend recomputes every result's `place` and `is_tie` flags after each change so equal scores share a place.
- A side pot with `scoring_method = 'sum_scores'` requires every bundled class to have `score_type IN ('pattern','time')`; the backend rejects the create/update otherwise.
- Settling a side pot is one-way: status moves to `settled`, payouts are written, and further edits are blocked.
- Horse age is derived from foaling year and current year; it is not stored.
- A competition card's expiry is derived from `exhibitor_competition_cards.valid_year` — 31 December of it, in `backend/competition_cards.py` — and is not stored. Every APHA card runs 1 January to 31 December, so the year is the fact and the date is the rule.
- Health standing is derived on read from `horse_documents` against the show's **last day**, never stored, and only for the documents that show requires. A `horse_health_document` sign-off in `show_verifications` for that show overlays it, so paperwork the office has physically inspected stops being chased (its `attested_expiry`, where one was recorded, is only quoted) — the overlay never feeds back into `verified_value`, which stays a snapshot of the file alone. The office's physical inspection of the same paper is a separate, stored fact in `show_verifications`; neither implies the other.
- Deleting a waiver cascades to its signatures: they were agreement to that text and mean nothing without it. Editing the text leaves them alone.
- Horse registration numbers are unique per association across all horses.
- AQHA entry validation requires an official AQHA class code, an AQHA horse registration, an AQHA exhibitor membership number, and enough DOB/foaling-date data to verify supported youth/select/horse-age rules.

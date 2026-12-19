# Show Rules

Read before changing what GaitDesk enforces or flags at entry time, how classes are posted, an organization's Show Rules page, or the show's Show Rules setup step.

GaitDesk applies no association's rule book (the owner's decision, 2026-12-14). **Every rule it enforces is one the show organizer turned on; everything else is managed outside GaitDesk**, by the show office. Until then `backend/rules/apha.py` and `rules/aqha.py` checked entries against two breed associations' rules; migration 225's release deleted them. One claim per bullet, the claim first.

## Key Files

| Area | File |
| --- | --- |
| How an organization's rules reach its shows | `backend/company_show_rules.py` |
| The organization's Show Rules endpoints | `backend/routers/company_show_rules.py` |
| A show's Entry Requirements endpoints | `backend/routers/show_entry_requirements.py` |
| What an entry in a division needs, at entry time | `backend/division_requirements.py` |
| A division's rider ages, as a requirement | `backend/division_ages.py` |
| A rider's status, and the divisions that let in only some | `backend/rider_status.py`, `frontend/lib/rider-status.ts` |
| Horses & Riders, enforced at both entry doors | `backend/horse_rider_rules.py`, `backend/routers/horse_rider_rules.py` |
| Places required and ties, when a class is posted | `backend/routers/results.py` (`required_places`, `ties_must_be_broken`, `placing_shortfall`) |
| The organization's two pages | `frontend/app/admin/divisions-events/`, `frontend/app/admin/show-rules/`, and what they share in `frontend/app/admin/_lib/` |
| A list from a CSV file, and the templates | `frontend/lib/list-csv.ts`, `frontend/components/show-rules/ListCsvUpload.tsx` |
| The show's step | `frontend/app/admin/shows/[id]/setup/show-rules/` |
| Classes per Horse and Classes That Conflict, in the editor | `frontend/components/show-rules/HorseLimitsSections.tsx` |
| The editors both share | `frontend/components/show-rules/`, `ListsEditor` in `setup/divisions-events/DivisionsEventsClient.tsx`, `HorseRiderRulesEditor` in `setup/show-rules/HorseRiderRulesClient.tsx` |
| Types and lines | `frontend/lib/show-rules.ts` |

## The rules

| Tab | Rule | Where it lives | What it does |
| --- | --- | --- | --- |
| Horses & Riders | Horses per rider, riders per horse — by division, event, both, or for the whole show (228) — and a horse more than once in some classes | `horse_rider_rules`, `horse_rider_limits` (migrations 210, 213–214, 228) | **Refuses** an online entry; the desk may enter anyway (`HORSE_RIDER_RULE`, `overridable`) |
| Horses & Riders | Classes per horse, a day and for the show | `horse_rider_rules.classes_per_horse_day`, `classes_per_horse_show` (migration 228) | **Refuses**, as above |
| Horses & Riders | Classes that conflict | `class_conflict_rules`, `class_conflict_members` (migration 228) | **Refuses**, as above. Online a class the rider's entries rule out is greyed out beforehand |
| Horses & Riders | Who a back number belongs to | `shows.back_number_per` | Numbers the show's exhibitors, horses or pairs |
| Entry Requirements | Membership cards, registration papers | `shows.requires_membership_card_check`, `requires_registration_papers_check` | The desk checks them in person, and GaitDesk flags a missing membership number or horse registration for the bodies the show runs under (`horse_eligibility.py`) |
| Entry Requirements | Rider ages, per division, and how a rider's age is counted | `divisions.age_min`/`age_max` (typed on Divisions & Events), `divisions.age_as_of` and, for a chosen date, `age_date_month`/`age_date_day`/`age_date_year_before` | **Refuses** a rider outside the ages, or with no date of birth, as Horses & Riders does; the desk may enter anyway. Both class lists grey such a class out beforehand |
| Entry Requirements | Rider status, per division: which of Youth, Amateur/Non-Pro and Open may enter | `divisions.rider_statuses` (migration 229; NULL is every status), checked against the rider's `exhibitors.rider_status` as the show reads it | **Refuses** a rider whose status is not let in, or with none on file, as the ages do; the desk may enter anyway. Both class lists grey such a class out beforehand |
| Entry Requirements | Relationship to the horse's owner, per division | `divisions.requires_relationship_to_owner` | Asked at entry; **flagged** when missing |
| Entry Requirements | A signed statement, per division | `divisions.attestation_text` (the organizer's own words) | Ticked at entry and recorded (`entry_attestations`, kind `division_statement`); **flagged** when not signed; never verified |
| Entry Requirements | A card of a named kind, per division — **retired for now** (2026-12-17) | `divisions.required_card` ("Amateur"), kept as typed | Nothing: offered nowhere, checked nowhere, never flagged |
| Judging & Results | Places required before a class is posted | `shows.places_required` (1–20, NULL off) | Refuses posting a class short of that depth, capped per card by what the card could place |
| Judging & Results | Ties must be broken | `shows.ties_must_be_broken` | Refuses posting a pattern or timed class with an unbroken tie for a place |

- **Every rule is off until set, and reads "Off — managed outside GaitDesk".** The one exception is the membership and papers checks, on by default as they were before (migration 160), and Horses & Riders, whose off answer keeps the user's own wording, *No Rules (default) - Nothing will be enforced by GaitDesk*. Places Required reads *Off — a class is posted with however many places the judge gives.*, and Ties *Off — a tie may stand when the class is posted.*
- **Entry Requirements flag; they never refuse** ("fill in, don't gate"). The issues ride back on the entry as `association_warnings`, which both entry screens already show. Horses & Riders and Judging & Results are the rules that refuse, as they did before — and a division's rider ages and rider statuses, below.
- **A division's required card is retired for now** (2026-12-17, the owner's call). It read the Competition Cards box, which migration 230 folded into the card each membership carries, and those cards count toward no division until the owner brings them into Show Rules, for organizers to choose what to enforce. Until then Entry Requirements has no card column, an entry is never flagged for a card, and neither entry screen mentions one (`division_requirements`). **What organizers typed is kept**: `divisions.required_card` and `company_divisions.required_card` stay as they were, still copied to a new show's divisions, and both save endpoints have stopped taking the field, so saving the page now leaves it alone.
- **A statement is one kind, whatever its words**: `division_statement`. An entry in a class whose division asks for one ticks one box per distinct statement. `novice_eligibility` stays valid for the rows signed before.

## Whole-show limits, classes per horse, and classes that conflict

**Gaps 1 to 3 of the rules review, built 2026-12-16 on the owner's answers** (migration 228). All three are on the Horses & Riders tab, the organization's and each show's, and refuse as the other Horses & Riders rules do (`backend/horse_rider_rules.py`).

- **Horses per rider and riders per horse take a fifth answer, for the whole show** (`show`): one number counted across every class, "3 horses for the week". It has no "a different number for each".
- **Classes per horse are two numbers, blank for no limit**: the most classes one horse goes in on one day (each class's `class_date`) and at the show. Whoever rides counts, and every go counts: a horse two riders share in one class goes twice.
- **A class conflict is "not both group A and group B"**, for the same rider, the same horse, or the same rider on the same horse (`applies_to`). **It works both ways** (the owner's choice): whichever class is entered first rules out the other.
- **A conflict reads as one sentence, the same in the editor and the refusal** (`conflict_sentence`, the editor's `conflictLine`; the owner's wording, 2026-12-17): *The same rider cannot enter both a W/T class and a Western Pleasure class.* A group is a kind of class (`group_words`: *an Amateur, Youth or Trail class*, divisions first, "a" or "an" by the first letters), and the editor asks in that order: *For* whom, then the first group, then the second.
- **A group is divisions and events** (the owner's choice, so the organization's page, which has no classes, can set one): a class is in it when its division or its event is listed. "Western Pleasure *in* Youth only" cannot be said.
- **Group B may be every other class** (`b_every_other`): "walk-trot riders in no other class" is one rule, with no list of the rest.
- **A division or event cannot be in both groups, and each group needs one** (`conflict_problem`, the same refusals in the editor's `conflictsProblem`). A group emptied later — its divisions and events deleted — leaves the rule doing nothing.
- **Team classes are not counted** by either rule, as by the other Horses & Riders rules.
- **Online, a class the rider's own entries rule out is greyed out with the reason** (`conflict_refusal` on the registration preview), as an age is. Only conflicts that follow the rider: one that follows a horse waits for the horse, at the entry.
- **The check reads every live entry at the show** where one of these rules is on (`Rules.reads_whole_show`), not only the class's division and event.
- **An organization's conflicts are copied onto a new show with its answers** (Step 1 or a bill), each member whose name matches. One left with an empty group is not copied. A division added to a show later joins no conflict: which group it belongs in is the office's to say.

## Rider ages

**A division's ages are a requirement wherever one is typed** (the owner's call, 2026-12-15: there is no point posting ages a rider need not meet). Until then they were a label, "Jr. (11-13)" (migration 212).

- **The ages are typed beside the division** on Divisions & Events, the organization's page or the show's step. Both boxes blank is open to every age. A name that only says its ages ("Youth 14-18") checks nothing until they are typed.
- **How a rider's age is counted is the organizer's, per division** (`divisions.age_as_of`; on the Entry Requirements tab under *Rider Ages*, which lists only the divisions with ages). The three ways are named for what they do, never for an association that uses them:

  | `age_as_of` | The page says | Counted on, for a show starting March 5, 2027 |
  | --- | --- | --- |
  | `date` (default) | Age on a date you choose | The day picked: January 1, 2027 until one is chosen. The rider's age that day is their age for all of 2027 |
  | `calendar_year` | Age they turn during the show's year | The show's year less the birth year, whatever the birthday |
  | `show_day` | Age on the show's first day | March 5, 2027 — the first day, not each class's, so a rider is one age all show |

- **A chosen date is one date picker**, captioned in the owner's words, *Choose the date GaitDesk uses to determine the rider's age at the time of the event* (2026-12-15). It replaced two fixed choices, January 1 and December 1, so an organizer can count on any day.
- **The day may fall in the year before the show**, to set a rider's age for the show's year (`age_date_year_before`): a show that picks December 1, 2026 counts each rider's age that day for all of 2027. The show's picker runs from January 1 of the year before the show to December 31 of its year, and under it the page says what the pick means: *A rider's age on December 1, 2026 is their age for all of 2027.*
- **The day is stored as a month, a day and which year** (`age_date_month`, `age_date_day`, `age_date_year_before`), never as a date, so an organization's choice carries to each of its shows in that show's own year: December 1 of the year before is December 1, 2026 for a 2027 show and December 1, 2027 for a 2028 one. The organization's page has no show to date it by, so its picker shows the choice against an example year (`exampleShowYear`: next year from July on), says *For a show in 2027, …*, and adds that each show counts on the same day of its own year, or of the year before.
- **A chosen February 29 is the 28th in a year without one** (`counting_date`).
- **A division counting on a chosen date cannot save without one in range**: the tab stays, opens *Rider Ages*, and names the division and the two years it may fall in. The month and day are checked again on the server, both or neither (`DivisionRequirementsIn`).
- **It refuses at both entry doors, like Horses & Riders**, in the same refusal (`HORSE_RIDER_RULE`, `rule` `rider_age`). Online the exhibitor is told the division, its ages, the day they are counted on and the age they are then. The desk is told the rider's name and may *Enter anyway* (`override_horse_rules`, one exception for every rule of the show's own).
- **Both class lists grey out a class the rider is outside the ages of, before anything is pressed** (2026-12-15), with the reason under it in the words the refusal would use: *The Youth (14-18) division is for riders aged 14 to 18 on December 1, 2026, which sets a rider's age for all of 2027. You are 13 then.*
  - **Online the class cannot be ticked.** The registration preview sends the reason with each class (`age_refusal`, from `age_reason`), and a class ticked before it closed is left out of the entry.
  - **At the desk it stays tickable**, the reason ending *The office may still enter them.*, because the desk may enter anyway. Each class carries its ages and the day they are counted on (`age_rule`, from `age_limits`), and the browser works the age out from the date of birth the desk already holds (`lib/division-ages.ts`). Picking a rider in by-class mode shows the same note.
- **A rider with no date of birth is refused too**: online they are told to add it to their registration (the details step requires one, so it should not happen); the desk is told none is on file at this show, and can type one in.
- **The desk takes a date of birth over the counter** (2026-12-15), so a rider without one on file need not be entered against a refusal. *New exhibitor* has a *Date of birth (optional)* box, kept on the office's own exhibitor record. The exhibitor's *Contact* form has one too, written to this show's copy of their details, never their profile, as the rest of that form is; a blank clears it. The Contact panel shows it as *Born*. A date in the future or before 1900 is refused.
- **The date of birth is the one this show reads**: the registration's copy where it has one, else the profile (`ShowExhibitorView`). For an account the office may not read (`exhibitor_reach.hidden_at_show`) the desk reads none, so a refusal never tells it an age it could not see.
- **Only the entry's own rider is checked.** A team class's other riders are named later (`teams.py`) and are not.
- **Entries already made are not re-checked**, when ages are typed or changed later.
- **The organization's counting comes with its rules**: `age_as_of` and the chosen day are copied with the other per-division requirements, even onto a show whose ages came from its bill.

## Rider status

**Every rider is Youth, Amateur/Non-Pro or Open, and each division may say which of them may enter** (the owner's request, 2026-12-17; migration 229). The owner's example: an Open rider cannot enter an Amateur class.

- **One status per rider, never two**, picked as three radio buttons on the profile's Account tab (*Rider Status*) and on a registration's details step: `youth`, `amateur` (said *Amateur/Non-Pro*, one status under both names shows use) and `open`, or NULL for not given.
- **A show reads its own copy first.** `rider_status` is one of the details step's fields (`registration_profile.DETAIL_FIELDS`), so a show's registration holds its own answer once that step is changed there, as it does a date of birth: a rider who turns professional changes it for the shows ahead without rewriting the past. The desk reads and writes the show's copy too.
- **Which statuses may enter is the organizer's, per division**, on the Entry Requirements tab under *Rider Status*: a row for every division, a box for each status. All three ticked, the default, is every rider and saves as NULL; untick Open on the Amateur division to keep Open riders out. A division with none ticked cannot save (the page and `normalize_statuses` both refuse it, and so does the CHECK).
- **GaitDesk never guesses it from a division's name.** The names are each organization's own: an "Amateur" division with all three boxes ticked checks nothing.
- **It refuses at both entry doors, as rider ages do**, in the same refusal (`HORSE_RIDER_RULE`, `rule` `rider_status`): *Class 12 (Amateur Trail) is in the Amateur division, for Amateur/Non-Pro riders. Your rider status is Open.* The desk is told the rider's name (*Sam Reed's rider status is Open.*) and may *Enter anyway* (`override_horse_rules`).
- **Both class lists grey such a class out beforehand**, with the same reason: online it cannot be ticked (`status_refusal` on the registration preview); at the desk it stays tickable, the reason ending *The office may still enter them.* (`status_rule` on each desk class, checked in the browser by `statusMismatch`).
- **A rider with no status on file is refused a division that limits it.** The registration's details step asks for one wherever a division at the show lets in only some statuses (the checklist's `rider_status` row is blocking there, `show_limits_status`), so an exhibitor cannot sign up without one; elsewhere it is asked and may be left. The desk takes one on *New exhibitor* and the *Contact* form, and the Contact panel shows it as *Status*.
- **The office reads none for an account it may not read** (`exhibitor_reach.hidden_at_show`), so a refusal never tells it a status it could not see.
- **Only the entry's own rider is checked**, and **entries already made are not re-checked**, as with ages.
- **An organization's answer is copied onto its new shows** with the other per-division requirements (`REQUIREMENT_COLUMNS`), and matched by name onto a show whose divisions came from its bill.
- **A form from before migration 229 leaves the answers alone**: a details save without `rider_status` keeps the show's, and an Entry Requirements save without `rider_statuses` keeps each division's.

## Rider Card Rules — planned, not built

**The plan for what replaces rider status** (the owner's design and answers, 2026-12-18). A rule reads *[card] cannot enter [these divisions / events / classes]*: *An APHA Amateur card holder cannot enter the Open or Green Horse division.* An organization sets its rules once, as defaults on its Show Rules page. Each show gets a copy and changes it on its own Show Rules step. Built in five steps, below; step 0 comes first.

### The owner's decisions (2026-12-18)

- **Refused online; the desk may enter anyway**, as a division's rider ages are. Online, the class is greyed out with the reason and cannot be ticked. At the desk it stays tickable, the reason ending *The office may still enter them.*, and *Enter anyway* sends `override_horse_rules`.
- **One rule per card per kind.** A card may have a Divisions rule, an Events rule and, on a show, a Classes rule — never two of one kind. A card leaves the Card drop-down once each of its kinds has a rule, and *Add a rule* goes once every card has.
- **A card counts whatever its dates.** The rule reads only which card a membership carries. An expired membership, or a card for a past year (step 0), still matches. **A rider with no card is never stopped**: these rules keep a card holder out and never ask for a card, so a card stays optional.
- **Classes are a show's own.** The organization's page has no classes, so its kind drop-down offers Divisions and Events only, with no Classes option at all. A show's step offers all three.
- **GaitDesk never verifies a card.** An exhibitor who gives a false card answers to their association, which may fine or penalize them. A show office that wants to check cards before a show exports every exhibitor's memberships: Reports → Data Export, the *Memberships* columns (each association's member number, expiry and card, read from the show's copy). That export exists; nothing is built for it.

### Step 0: when a card runs out

**Built 2026-12-18 (migration 232), not released yet.** How it works is in [associations.md](associations.md#memberships-and-their-cards); what follows is the plan and its research.

**Each association's cards were researched against GaitDesk's one date per membership** (2026-12-18). A membership keeps one `expires_at`, required for a breed body and optional for a club, judged against the show's last day; its card has no date of its own.

| Association | The membership runs | Its cards run | Fits one date? |
| --- | --- | --- | --- |
| AQHA | 12 or 36 months from purchase (GEN104.2), or life (GEN117) | General, Amateur and Youth: the membership's own date. Amateur is a converted membership, *"the expiration date … will coincide with the membership being converted"* (GEN116.1). Youth ends December 31 of the year the rider turns 19 (SHW118.4) | Yes |
| AQHA | — | Level 1 Amateur and Level 1 Youth: assigned per show year, *"eligible to compete in that level for the entire year"* (SHW245.3), applied for each year | **No** |
| APHA | 12 months | Individual: the membership itself | Yes |
| APHA | — | Amateur, Novice Amateur, Amateur Walk-Trot, Youth, Novice Youth, Youth Walk-Trot: *"Amateur cards run January 1–December 31 and must be renewed annually … Show cards are separate from the APHA membership."* Each needs an active individual membership | **No** |
| PtHA | January 1 to December 31 (2026 form) | All seven end December 31; amateur and novice are renewed yearly | Yes |
| ApHC | The calendar year, ending December 31 | Non-Pro is an enrollment on the membership; novice is earned by points. December 31 | Yes |
| NRHA | The calendar year, ending December 31 | Non Pro carries over while the membership does; Youth ends December 31 | Yes, though as a club its date is optional |

Three mismatches follow from the table:

- **A calendar-year card has no year.** APHA's six show cards and AQHA's two Level 1 cards run January 1 to December 31, apart from the membership, and migration 230 dropped the year the Competition Cards box kept (`valid_year`). A 2026 APHA Amateur card reads as current in 2027, and the profile shows the membership's date beside it — *expires June 14, 2027* beside a card that ended December 31, 2026.
- **A life membership has no date**, and a breed membership must have one (`_require_expiry_for_breed`). An AQHA life member has to type a made-up date.
- **NRHA's date is optional** though every NRHA membership ends December 31. Nothing is wrong; it could simply start out filled in.

The fix is **display only**: nothing flags or refuses on it, and the card rules ignore it.

- **Each listed card says how long it runs** (`association_cards.runs`): `membership`, until the membership's own date, or `calendar_year`, January 1 to December 31 of the card's year. `calendar_year` for APHA's six show cards and AQHA's Level 1 Amateur and Level 1 Youth; `membership` for every other card.
- **A calendar-year card asks for its year** (`card_year`, on `exhibitor_registrations` and `show_registration_memberships`), starting at this year, beside the card on the profile and the show's details step; the desk shows it. It reads *Amateur — 2026 card, through Dec 31, 2026*, with the membership's own date on its own line. A past year reads muted, *2025 card — ended Dec 31, 2025*. `copy_card` carries it, a merge asks when two records name different years, and the Data Export adds a *[code] card year* column beside each card.
- **The year a card came in with is recovered** from the old Competition Cards table, which migration 230 kept: each calendar-year card's `valid_year`, matched as 230 matched the card. Taking a card off clears its year.
- **A membership may be for life** (`is_life`, on both tables). A *Life* tick takes the place of the date. `_require_expiry_for_breed` accepts it, and a life membership reads as current wherever a date is judged. Offered for every association but a saddle club: AQHA's is verified (GEN117); the others' are not.
- **An association says how its memberships run** (`associations.membership_term`): `calendar_year` for PtHA, ApHC and NRHA, whose add form starts the date at December 31 of this year; `from_purchase` for AQHA and APHA, which start blank; NULL for any other body.
- **Migration 232**, adding only, released on its own ahead of the rules.

### The editor (steps 1 and 2)

- **A folding section, *Rider Card Rules*, on the Entry Requirements tab**, after *Rider Ages*: one editor for the organization's page and a show's step, as the other Show Rules editors are. Folded, it reads *None*, the one rule's sentence, or *3 rules*.
- **A rule starts with its card**: an *Association* drop-down, then a *Card* drop-down of that association's cards, grouped Open, Amateur/Non-Pro and Youth (`groupCards`, as the profile's picker). Only the associations with a list of cards are offered — AQHA, APHA, PtHA, ApHC and NRHA. A typed card (NSBA, WSCA) cannot be matched, so it is not offered.
- ***cannot enter any*** comes next: a drop-down of Divisions, Events and, on a show, Classes. The kind picked lists its rows to tick: the organization's divisions or events, or the show's own; a show's classes by number, grouped by division. Changing the kind clears what was ticked.
- **A rule folds to its sentence once it is done**: *APHA Amateur cannot enter the Open or Green Horse division*, *AQHA Youth cannot enter Classes 12, 14 and 30*, with *Edit* and *Remove*. A new rule opens unfolded. *Done* is refused until a card, a kind and at least one row are chosen, and so is the tab's save.
- **The tab saves its rules with the rest of it**, when it is left, as every Show Rules tab does.

### Data (migration 233)

Built as the class conflicts of migration 228 are:

- **An organization's**: `company_card_rules` (`company_id`, `card_id` to `association_cards`, `target` `division` or `discipline`, `sort_order`) and `company_card_rule_members` (`company_division_id` or `company_discipline_id`).
- **A show's**: `card_rules` (`show_id`, `card_id`, `target` `division`, `discipline` or `class`, `sort_order`) and `card_rule_members` (`division_id`, `discipline_id` or `class_id`, exactly one).
- **One rule per owner, card and target**: UNIQUE (`company_id` or `show_id`, `card_id`, `target`).
- **Members cascade**: a deleted division, event or class leaves its rules, and a rule left empty does nothing.
- **Adding only**, so it releases in one step.

### How an organization's rules reach a show

Copied, never read live, as the other rules are:

- **A show made on Step 1** gets them through the same id map as its lists (`copy_lists_to_new_show`).
- **A show made from a show bill** gets each member whose name matches (`adopt_company_rules`). A rule with no member matched is not copied.
- **A division or event added later** joins no rule: whether it belongs in one is the office's to say, as with conflicts.

### At entry (step 3)

- **A rider holds a card when any of their memberships carries it**, as the show reads them (`ShowExhibitorView.registrations`: the show's copy first, else the profile), whatever its dates.
- **A class is ruled out** when its division, its event, or the class itself is in a rule for a card the rider holds.
- **The refusal is Horses & Riders'**, as rider ages' is (`HORSE_RIDER_RULE`, rule `rider_card`): *Class 12 (Open Western Pleasure) is in the Open division, which APHA Amateur card holders cannot enter.* The desk is told the rider's name and may *Enter anyway*.
- **Both class lists grey such a class out beforehand**: online `card_refusal` on the registration preview; at the desk each class carries what it needs to check in the browser (`card_limits`).
- **Only the entry's own rider is checked, and entries already made are not re-checked**, as with ages.
- In `backend/card_rules.py`, beside `division_ages.py`.

### Build order

0. **Step 0** (migration 232): when a card runs out, and life memberships; released on its own. **Built 2026-12-18, not released.**
1. **The organization's rules** (migration 233): models, schemas, endpoints, and the editor on `/admin/show-rules`, with tests.
2. **A show's rules**: endpoints, the editor on the show's step with Classes, and copying from Step 1, a bill and a division added later, with tests.
3. **At entry**: both doors, and greying in both class lists. Tests for a rider with no card, with two cards, the show's copy against the profile, an expired card, and the desk's override.
4. **Docs**: this section rewritten as built and the rules table, `database.md`, the "no rule reads a card yet" notes in `membership_cards.py` and `lib/membership-cards.ts`, a FAQ, and `divisions.required_card` retired for good.

### Research not verified

- **AQHA's 2026 rulebook could not be read** (its site refuses automated downloads); the rule numbers above are the 2025 rulebook's, from BCQHA's copy.
- **APHA's youth (AjPHA) membership term** was not found.
- **NRHA's youth age-out** comes from a search summary, not its show rules.
- **Whether APHA, PtHA, ApHC and NRHA sell life memberships** was not checked.

## Where the rules are set

- **An organization sets its lists and rules once, on two pages of its own** (2026-12-15), in the sidebar and the admin hub right under Venues: **Divisions & Events** (`/admin/divisions-events?company=`), then **Show Rules** (`/admin/show-rules?company=&tab=`). A secretary, who has no Venues, has them after My Shows. Show Settings links to Show Rules.
- **Divisions & Events shows one list at a time, on a tab of its own**: *Divisions* and *Events* (`?tab=divisions|events`, 2026-12-15). The editor stays mounted across the tabs, and leaving a tab saves what was left typed on it — ages, or an open rename — as leaving a Show Rules tab does.
- **Show Rules has three tabs**: **Horses & Riders**, **Entry Requirements** and **Judging & Results**. Each saves on its own and answers with the whole page, which the other tabs open on.
- **Until 2026-12-15 both were one Show Rules page in My Organizations**, with the lists as its first tab and a *Show Rules →* link beside the My Organizations tabs. Its address, `/admin/my-company/show-rules`, still works: `tab=lists` goes to Divisions & Events, anything else to Show Rules.
- **The pages are a show manager's and a secretary's.** An admin is sent to Companies, as before. Someone in more than one organization picks it above the page (`OrganizationPicker`).
- **GaitDesk offers no ready-made division or event names** (the owner's decision, 2026-12-15). An organization types the ones its shows run, or uploads them from a CSV file, one file per list.
- **Each list has a template to download beside it**, under *Or bulk upload a CSV file of divisions* (or events). The divisions template has the columns *Division*, *Rider Age From* and *Rider Age To*; the events template has one column, *Event*. Each holds a few example rows to replace and a line starting with `#` that says how to fill it in and to delete that line before uploading; one left in is skipped anyway.
- **A file is read forgivingly** (`lib/list-csv.ts`), since it is usually a spreadsheet saved as CSV. Its heading row finds the columns; with no heading, or a heading over the names alone, names are the first column and ages the next two. Blank rows and rows starting with `#` are skipped, and Excel's byte-order mark and quoted cells are allowed for.
- **Choosing a file adds nothing.** The page shows the new names, those already on the list, and each line it cannot use, with why. *Add* sends the new rows in one save.
- **A name already on the list is left alone**, matched as the list's save dedupes it (`division_key`: case, periods and spaces folded).
- **A file headed for the other list is refused whole**, by its heading: an *Event* file chosen under Divisions says to upload it under Events.
- **The upload is on the organization's page only.** A show's Divisions & Events step types a name or picks one of its organization's.
- **A show's Divisions & Events step offers its organization's names** as chips, headed *Select from your organization's divisions* (or events), from `GET /shows/{id}/organization-lists`. It offered the show type's standard list until 2026-12-15. A show with no organization, or one whose organization has no lists yet, types its own.
- **An organization keeps its own division and event lists** (`company_divisions`, `company_disciplines`), so its per-division and per-event rules have something to point at. Its Horses & Riders numbers key to them (`company_horse_rider_limits`); its Entry Requirements are columns on `company_divisions`; back numbers, the two desk checks and Judging & Results are on `show_company_show_defaults`.
- **The lists save whole** (`PUT /my-company/{id}/show-rules/lists`): a row keeps its id, so a renamed division keeps its rules, and a row left out is removed with them. The page runs these saves one at a time, each built from the lists as last saved; the division and event lists add in queues of their own, and two whole-list saves at once would each drop what the other added.
- **A new organization event takes a score type** the way a show's does: the standard list's for that name, else a guess from the name (`_infer_score_type`).
- **An organization's numbers per division per event may be left blank, for no limit**: its lists do not say which events run in which divisions, so the page offers every division under every event and asks for at least one number. A show's step asks for every pair its classes run.
- **The box for a horse more than once in some classes is only the box** on the organization's page: which classes it covers is each show's own.
- **Each show changes its own copy on its Show Rules setup step** (`setup/show-rules`, the Horses & Riders step until migration 225, which keeps the wizard key `horses`): three tabs, Horses & Riders, Entry Requirements and Judging & Results. Its lists are the Divisions & Events step. The old `setup/horses-riders` address redirects to the first tab.
- **Leaving a tab saves it**, the way leaving a setup step does (`StepAutosave`): `RulesTabs` waits for the registered saves before it switches, stays on a refusal, and asks about work that cannot save itself.
- **The membership and papers checks moved off the Paperwork step and Show Settings** to Entry Requirements, beside the other rules about what an entry needs. Paperwork keeps the horse's age and the health originals, and links there.

## How the organization's rules reach a show

**Copied, never read live** — as the show defaults of migration 217 are. Changing an organization's rules changes no show that exists.

- **A show made on Step 1** gets the organization's divisions and events (`copy_lists_to_new_show`), with every rule that points at them: per-division requirements, the Horses & Riders rules and their numbers (through an id map), classes per horse and the class conflicts (migration 228), back numbers, the desk checks and Judging & Results.
- **A show made from a show bill** keeps the bill's divisions and events. The organization's rules attach wherever a name matches (`adopt_company_rules`), case and punctuation folded as `division_names.division_key` folds them.
- **A division or event added later** on the show's Divisions & Events step picks up the organization's rules for it when its name matches (`adopt_for_show_id`). Only rows just made are touched: an option the office cleared on an existing division is never put back.

## What went, and what replaced it

| Removed | Now |
| --- | --- |
| `rules/apha.py`, `rules/aqha.py`, `rules.get_rules` and the `validate_entry` calls at both entry doors | Nothing checks an association's rules, and no entry is refused for one: the `ASSOCIATION_VALIDATION_FAILED` refusal and its `issues` list are gone |
| APHA divisions picked per entry (`entries.apha_division`, `divisions_for_bracket`) | An entry's division is its class's |
| APHA placing depth (7) and broken ties | `places_required`, `ties_must_be_broken`; migration 225 set 7 and on for shows of type APHA |
| APHA Novice declaration, relationship divisions, card divisions | Per-division statement and relationship, the organizer's own; the per-division card is retired for now (2026-12-17) |
| Horse caps (5 working horses, 2 Longe Line) | Horses & Riders |
| Youth and horse age checks, walk-trot horse sharing | A division's rider ages, as a requirement (2026-12-15); classes that conflict (2026-12-16) for walk-trot and the like. Horse ages are follow-up work |
| Readiness panels (`/apha-validation`, `/aqha-validation`), show minimums, show categories and judge counts, zone notes, the symbol-system guidance, the results-due calendar | Nothing. Results filing is the office's |
| `/apha-export` | `GET /shows/{id}/association-export?association=CODE`, for any body the show runs under, behind `ASSOCIATION_EXPORT` |
| `apha_show_number`, `aqha_show_number`, `apha_zone` | `shows.show_number`, `shows.region` |
| `horses.is_solid_paint_bred` | `horse_registrations.registration_type` |
| `users.aqha_management_workshop_completed_at` | `show_secretary_certifications.completed_on` |

- **Two releases, because renames are not one-step safe.** Migration 225 only adds and copies; the code stops reading the old columns. Migration 226 follows once that release is live (741b5b2c, 2026-12-16): it runs 225's copies again for whatever the old code wrote while 225's release deployed, then drops the old columns and `show_categories`. (The `aqha_approval_*` columns went earlier, with migration 215.)
- **The standard class library and the class-name classifiers stay.** They are catalog data, not rules; the classifiers moved from `backend/rules/` to `backend/class_names/` unchanged.
- **No screen offers the standard division and event lists any more** (2026-12-15). Their tables and `/standard-setup/*` endpoints stay: the backend still reads them for a new event's score type, and the Classes page's importers use the standard classes.

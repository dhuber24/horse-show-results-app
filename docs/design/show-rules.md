# Show Rules

Read before changing what GaitDesk enforces or flags at entry time, how classes are posted, an organization's Show Rules page, or the show's Show Rules setup step.

GaitDesk applies no association's rule book (the owner's decision, 2026-12-14). **Every rule it enforces is one the show organizer turned on; everything else is managed outside GaitDesk**, by the show office. Until then `backend/rules/apha.py` and `rules/aqha.py` checked entries against two breed associations' rules; migration 225's release deleted them. One claim per bullet, the claim first.

## Key Files

| Area | File |
| --- | --- |
| How an organization's rules reach its shows | `backend/company_show_rules.py` |
| The organization's Show Rules endpoints | `backend/routers/company_show_rules.py` |
| The organization's standard classes, and how they reach a new show | `backend/company_classes.py`, `frontend/app/admin/divisions-events/CompanyClassesEditor.tsx`, `AssociationClassesPicker.tsx`, `frontend/lib/company-classes.ts` |
| A show's Entry Requirements endpoints | `backend/routers/show_entry_requirements.py` |
| What an entry in a division needs, at entry time | `backend/division_requirements.py` |
| A division's rider ages, as a requirement | `backend/division_ages.py` |
| Horses & Riders, enforced at both entry doors | `backend/horse_rider_rules.py`, `backend/routers/horse_rider_rules.py` |
| Places required and ties, when a class is posted | `backend/routers/results.py` (`required_places`, `ties_must_be_broken`, `placing_shortfall`) |
| The organization's two pages | `frontend/app/admin/divisions-events/`, `frontend/app/admin/show-rules/`, and what they share in `frontend/app/admin/_lib/` |
| A list from a CSV file, and the templates | `frontend/lib/list-csv.ts`, `frontend/components/show-rules/ListCsvUpload.tsx` |
| A list saved as an Excel file | `frontend/components/show-rules/ExportButton.tsx`, `frontend/lib/xlsx.ts` |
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
| Entry Requirements | Membership cards, registration papers | `shows.requires_membership_card_check`, `requires_registration_papers_check` | The desk checks them in person, and GaitDesk flags a missing membership, or a horse's missing registration number, for the bodies the show runs under — a horse's only with a body that numbers anything, so never WSCA's or MNSPHC's (`exhibitor_profile.py`, `horse_eligibility.py`) |
| Entry Requirements | Rider ages, per division, and how a rider's age is counted | `divisions.age_min`/`age_max` (typed on Divisions & Events), `divisions.age_as_of` and, for a chosen date, `age_date_month`/`age_date_day`/`age_date_year_before` | **Refuses** a rider outside the ages, or with no date of birth, as Horses & Riders does; the desk may enter anyway. Both class lists grey such a class out beforehand |
| Entry Requirements | Relationship to the horse's owner, per division | `divisions.requires_relationship_to_owner` | Asked at entry; **flagged** when missing |
| Entry Requirements | A signed statement, per division | `divisions.attestation_text` (the organizer's own words) | Ticked at entry and recorded (`entry_attestations`, kind `division_statement`); **flagged** when not signed; never verified |
| Entry Requirements | A card of a named kind, per division — **retired for now** (2026-12-17) | `divisions.required_card` ("Amateur"), kept as typed | Nothing: offered nowhere, checked nowhere, never flagged |
| Judging & Results | Places required before a class is posted | `shows.places_required` (1–20, NULL off) | Refuses posting a class short of that depth, capped per card by what the card could place |
| Judging & Results | Ties must be broken | `shows.ties_must_be_broken` | Refuses posting a pattern or timed class with an unbroken tie for a place |

- **Every rule is off until set, and reads "Off — managed outside GaitDesk".** The one exception is the membership and papers checks, on by default as they were before (migration 160), and Horses & Riders, whose off answer keeps the user's own wording, *No Rules (default) - Nothing will be enforced by GaitDesk*. Places Required reads *Off — a class is posted with however many places the judge gives.*, and Ties *Off — a tie may stand when the class is posted.*
- **Entry Requirements flag; they never refuse** ("fill in, don't gate"). The issues ride back on the entry as `association_warnings`, which both entry screens already show. Horses & Riders and Judging & Results are the rules that refuse, as they did before — and a division's rider ages, below.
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

**Removed 2026-12-18** (the owner's request). Migration 229 had every rider pick Youth, Amateur/Non-Pro or Open — on their profile, on a registration's details step, and at the desk — and let each division say which of them may enter. All of it is gone: nothing asks a rider's status, and no division limits by it. The exhibitor's breed association membership card (migration 230, `association_cards.rider_status`) is to take its place in division rules later; until then no rule reads a card either. Migration 231 dropped the columns on 2026-12-22.

## Rider Card Rules — planned, not built

**The plan for what replaces rider status** (the owner's design and answers, 2026-12-18). A rule reads *[card] cannot enter [these divisions / events / classes]*: *An APHA Amateur card holder cannot enter the Open or Green Horse division.* An organization sets its rules once, as defaults on its Show Rules page. Each show gets a copy and changes it on its own Show Rules step. Rules by level joined the plan on 2026-12-24 ([Level rules](#level-rules)). Built in five steps, below; step 0 is done.

### The owner's decisions (2026-12-18)

- **Refused online; the desk may enter anyway**, as a division's rider ages are. Online, the class is greyed out with the reason and cannot be ticked. At the desk it stays tickable, the reason ending *The office may still enter them.*, and *Enter anyway* sends `override_horse_rules`.
- **One rule per card per kind.** A card may have a Divisions rule, an Events rule and, on a show, a Classes rule — never two of one kind. A card leaves the Card drop-down once each of its kinds has a rule, and *Add a rule* goes once every card has.
- **A card counts whatever its dates.** The rule reads only which card a membership carries. An expired membership, or an expired card on a current one, still matches. **A rider with no card is never stopped**: these rules keep a card holder out and never ask for a card, so a card stays optional.
- **Classes are a show's own.** The organization's page has no classes, so its kind drop-down offers Divisions and Events only, with no Classes option at all. A show's step offers all three.
- **GaitDesk never verifies a card.** An exhibitor who gives a false card answers to their association, which may fine or penalize them. A show office that wants to check cards before a show exports every exhibitor's memberships: Reports → Data Export, the *Memberships* columns (each association's member number, its expiry and type, and the rider card with its own expiry, read from the show's copy). That export exists; nothing is built for it.

### Step 0: when a card runs out

**Built: migration 232 (2026-12-18), widened by migration 233 (2026-12-21).** A base membership and the rider card on it run out on days of their own, by their association's rule, and a rider holds one card with each association at a time. The research and how it works are in [associations.md](associations.md#memberships-and-their-cards). Four things follow for the rules:

- **A rule reads which card, never its date.** The dates are display only.
- **A rider holds one card with each association**, but may hold cards with several, so more than one rule can apply to them.
- **Youth is a type of membership, not a card**, at every association with a list, as Individual and General are. A rule has to be able to name one, or *AQHA Youth cannot enter…* cannot be said.
- **A rule on a type leaves alone a rider whose card on that membership is filed under another rider status** (the owner, 2026-12-24). An Amateur card sits on an Individual membership, so otherwise *APHA Individual cannot enter the Amateur division* would stop every amateur too. A type has had no rider status of its own since migration 233, so for this comparison alone one named Youth counts as Youth and any other as Open.

### The editor (steps 1 and 2)

- **A folding section, *Rider Card Rules*, on the Entry Requirements tab**, after *Rider Ages*: one editor for the organization's page and a show's step, as the other Show Rules editors are. Folded, it reads *None*, the one rule's sentence, or *3 rules*.
- **A rule starts with its card**: an *Association* drop-down, then a *Card* drop-down of that association's list, its types of membership first and then its rider cards, grouped as the profile's picker groups them (`groupCards`). Both are rows of `association_cards`, so one `card_id` names either. Only the associations with a list are offered — AQHA, APHA, PtHA, ApHC, NRHA, NSBA and FQHR. A typed card (WSCA, MNSPHC) cannot be matched, so it is not offered.
- ***cannot enter any*** comes next: a drop-down of Divisions, Events and, on a show, Classes. The kind picked lists its rows to tick: the organization's divisions or events, or the show's own; a show's classes by number, grouped by division. Changing the kind clears what was ticked.
- **A rule folds to its sentence once it is done**: *APHA Amateur cannot enter the Open or Green Horse division*, *AQHA Youth cannot enter Classes 12, 14 and 30*, with *Edit* and *Remove*. A new rule opens unfolded. *Done* is refused until a card, a kind and at least one row are chosen, and so is the tab's save.
- **The tab saves its rules with the rest of it**, when it is left, as every Show Rules tab does.

### Data (migration 234)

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

- **A rider holds a card when any of their memberships carries it**, as its rider card, or as its type unless a card filed under another rider status is on it ([Step 0](#step-0-when-a-card-runs-out)), as the show reads them (`ShowExhibitorView.registrations`: the show's copy first, else the profile), whatever its dates.
- **A class is ruled out** when its division, its event, or the class itself is in a rule for a card the rider holds.
- **The refusal is Horses & Riders'**, as rider ages' is (`HORSE_RIDER_RULE`, rule `rider_card`): *Class 12 (Open Western Pleasure) is in the Open division, which APHA Amateur card holders cannot enter.* The desk is told the rider's name and may *Enter anyway*.
- **Both class lists grey such a class out beforehand**: online `card_refusal` on the registration preview; at the desk each class carries what it needs to check in the browser (`card_limits`).
- **Only the entry's own rider is checked, and entries already made are not re-checked**, as with ages.
- In `backend/card_rules.py`, beside `division_ages.py`.

### Level rules

**Levels joined this plan on 2026-12-24, at the owner's request, and the owner approved the design below the same day.** Where a card rule already had the owner's answer, a level rule follows it. What a level is, and which classes ask one, is in [associations.md](associations.md#levels-migration-240).

- **A level rule keeps somebody out of a class for a level they are reported as not eligible for**: *A rider or horse not eligible for AQHA Level 1 cannot enter a Level 1 class.* Until this is built, the answers are only recorded.
- **It names no division, event or class, unlike a card rule.** An answer is about one class, not the whole rider, so *Level 1 riders cannot enter the Open division* would have nothing to read. The class asks its own question, and the rule acts on the answer.
- **It reaches only a class that asks a level**: one with a leveled code from its association's list. A show's own Novice class with no such code asks nothing, so no level rule applies to it.
- **Refused online, and the desk may enter anyway**, as for a card. **GaitDesk never verifies an answer**: the rule reads it as reported.
- **A ticked level makes the rider's own question required online** (the owner, 2026-12-24), as a horse's always is. A blank is not a No, so leaving it would get past the rule. The refusal that asks for a horse's asks for it too (409 `LEVEL_ANSWER_REQUIRED`), and the note under the question no longer says *You may leave it*. For a level the show has not ticked, it stays optional.
- **The editor is a folding section of its own, *Level Rules***, after *Rider Card Rules*. It has a line for each association whose classes are leveled (`class_levels.READERS`, AQHA alone so far), with a tick for Rookie, Level 1 and Level 2. Level 3 is not offered, because anybody may enter it. Folded, it reads *None* or *AQHA Rookie and Level 1*. The organization's page and a show's step offer the same ticks, as there are no classes to pick.
- **The data goes in migration 234 with the card rules**: `company_level_rules` (`company_id`, `association_id`, `level`) and `level_rules` (`show_id`, `association_id`, `level`), one row for each ticked level, unique, with `level` held to `rookie`, `level_1` or `level_2`. Neither needs anything from migration 240, so the lower number is safe on a new database.
- **An organization's are copied whole onto a new show**, from Step 1 or a bill, with no name to match. At a show with no leveled class they do nothing.
- **A class is ruled out when it asks a ticked level and the answer is No**, the rider's or the horse's. A Rookie class may ask both, and either No is enough. Answers are read as registration reads them (`class_levels.known_answers`): this show's copy first, then the profiles, for the show's year.
- **Online, a No on file greys the class out beforehand**: the rider's own at once, a horse's once that horse is picked. A No given on the form keeps the entry button shut, with the reason, until the class is unticked or the answer changed. A refused entry saves nothing, so a wrong No is answered again, or changed on the profile it came from.
- **The refusal is Horses & Riders'**, as a card's is (`HORSE_RIDER_RULE`, rule `level`): *Class 14 (Level 1 Amateur Western Pleasure) is a Level 1 class, and you are reported as not eligible for AQHA Level 1 in Amateur Western Pleasure for 2027.*
- **An owner's answer for a horse must stand over a rider's.** `register_for_show` takes an answer sent with the entry over one on file, which does no harm while answers are only recorded. With a rule on, a rider who does not own the horse could turn its owner's No into a Yes.
- **The desk asks no level question**, so one nobody answered stops nothing there. To grey classes out it needs the profiles' answers as well as the show's copy, for the exhibitors the office may read (`exhibitor_reach.hidden_at_show`).
- **Only the entry's own rider and horse are checked, and entries already made are not re-checked**, as with cards.
- In `backend/level_rules.py`, beside `card_rules.py`.

### Build order

0. **Step 0** (migrations 232 and 233): when a membership and the card on it run out, and life memberships. **Built.**
1. **The organization's rules**, by card and by level (migration 234): models, schemas, endpoints, and both sections of the editor on `/admin/show-rules`, with tests.
2. **A show's rules**, of both kinds: endpoints, the editor on the show's step with Classes, and copying from Step 1, a bill and a division added later, with tests.
3. **At entry**: both doors, and greying in both class lists. Tests for a rider with no card, with cards from two associations, with only a membership type, with a type and a card filed under another rider status, the show's copy against the profile, an expired card, and the desk's override. For levels: a No on a profile, a No given with the entry and nothing saved, a rider's question left blank (refused where its level is ticked, allowed where it is not), a Rookie class with one No of its two, a rider's Yes against the owner's No, and a class with no leveled code.
4. **Docs**: this section rewritten as built and the rules table, `database.md`, the "no rule reads a card yet" notes in `membership_cards.py` and `lib/membership-cards.ts`, the "recorded only" notes in `class_levels.py` and `lib/levels.ts`, *Nothing is refused for an answer* in [associations.md](associations.md#levels-migration-240), a FAQ, and `divisions.required_card` retired for good.

## Where the rules are set

- **An organization sets its lists and rules once, on two pages of its own** (2026-12-15), in the sidebar and the admin hub right under Venues: **Divisions & Events** (`/admin/divisions-events?company=`), then **Show Rules** (`/admin/show-rules?company=&tab=`). A secretary, who has no Venues, has them after My Shows. Show Settings links to Show Rules.
- **Divisions & Events shows one list at a time, on a tab of its own**: *Divisions*, *Events* and *Classes* (`?tab=divisions|events|classes`; [Standard classes](#standard-classes)). Leaving a tab saves what was left typed on it — ages, or an open rename — as leaving a Show Rules tab does.
- **Show Rules has three tabs**: **Horses & Riders**, **Entry Requirements** and **Judging & Results**. Each saves on its own and answers with the whole page, which the other tabs open on.
- **Until 2026-12-15 both were one Show Rules page in My Organizations**, with the lists as its first tab and a *Show Rules →* link beside the My Organizations tabs. Its address, `/admin/my-company/show-rules`, still works: `tab=lists` goes to Divisions & Events, anything else to Show Rules.
- **The pages are a show manager's and a secretary's.** An admin is sent to Companies, as before. Someone in more than one organization picks it above the page (`OrganizationPicker`).
- **An organization builds its lists three ways**: adding names from the own list of an association whose shows it puts on, typing its own, or uploading a CSV file, one file per list. Until 2026-12-27 GaitDesk offered no ready-made names (the owner's decision, 2026-12-15); the owner then asked for APHA's.
- **Whose names and classes are offered is asked on My Organizations** (the owner's request, 2026-12-28; migration 251, [companies.md](companies.md#my-organizations-tabs)): *What type of Breed/Club shows does your organization put on?* An organization that checks APHA is offered APHA's divisions, events and classes, and no other association's. One that checks two has a panel for each, and one that checks none adds its own. A line above the tabs says, in the owner's words, what shows it puts on and that these lists are used for all of them; it adds which associations there is nothing to pick from yet, and asks the question where it has no answer (`showsLine`, `frontend/lib/company-associations.ts`).
- **_Add APHA divisions_ and _Add APHA events_ open APHA's list on each tab** (the owner's request, 2026-12-27; `AssociationNamesPicker.tsx`, `GET /class-catalogs/by-code/{code}/names`). Each name has a **+** that adds it on the press. One added is the organization's to rename, change or remove. No rule comes with a name but the ages below. Its classes do ([Standard classes](#standard-classes)).
- **A name on the organization's list is not on APHA's** (the owner's call, the same day): it goes as it is added, whether by its +, typed or from a CSV file, and is back once it is removed or renamed.
- **The names are read off the association's class list** (`backend/association_names.py`), never written into the code, so they follow the list an admin last uploaded. The divisions are the list's own, less *Calas & Colas*, which is two events under a heading. The events are the names GaitDesk files its classes under (`classify_class_name`), so Boxing is under *Working Cow Horse*, and the picker says so. An association with no list loaded is not offered.
- **The organizer says, division by division, whether it is split by age**: the division whole and each of its splits have a + of their own. *Youth* is added whole or split, never both, since its splits cover the same riders: adding it whole takes the splits off APHA's list, and adding one split takes the whole off. *Amateur Masters* stands beside *Amateur*, so each stays until it is added (`divisionOffer`, `lib/association-names.ts`). The splits are the ones the list prints: 13 & Under and 18 & Under for Youth and Novice Youth, 5-10 and 11-18 for Youth Walk-Trot, all ages and Masters 50 & Over for Amateur and Amateur Walk-Trot. APHA has ended its 14-18 classes, so none is offered. Its Open and Novice Amateur are never split. NSBA's *Amateur 50 & Over* and *Novice Amateur 50 & Over* stand beside their divisions as Masters does.
- **A division comes with the ages the list prints, and those are required of riders** like any typed ones. An age the list does not print is left blank: it does not say how old an Amateur must be.
- **A class picked from APHA's list in the Class Builder files under the age split the show has for it** (`division_on_show`): *Y Trail 13 & Under* goes to *Youth 13 & Under*, and a youth class with no ages to *Youth 18 & Under*. Without that, each pick would bring an unsplit *Youth* back to a show that splits it. A show with no such split files as before.
- **APHA's, NRHA's and NSBA's names are offered so far** (`association_names.OFFERED`). Another is added once its list has been read against that module: they do not word their classes alike. Until then it can still be checked on My Organizations, and the page says GaitDesk does not have its names yet.
- **AQHA's wait on the owner.** Its list files every class under Open, Amateur, Youth or Equestrians With Disabilities, and says Select, Walk-Trot, Small Fry, Rookie and Levels 1 to 3 only in the class's name. Walk-Trot is a division (the owner, 2026-11-25). The owner is to say which of the others are, and which of its overlapping youth ages to offer (11 & Under, 13 & Under, 12-14, 14-18, 15-18). ApHC's, FQHR's and PtHA's lists have still to be read closely; MNSPHC and WSCA have none.
- **Each list has a template to download beside it**, under *Or bulk upload a CSV file of divisions* (or events). The divisions template has the columns *Division*, *Rider Age From* and *Rider Age To*; the events template has one column, *Event*. Each holds a few example rows to replace and a line starting with `#` that says how to fill it in and to delete that line before uploading; one left in is skipped anyway.
- **A file is read forgivingly** (`lib/list-csv.ts`), since it is usually a spreadsheet saved as CSV. Its heading row finds the columns; with no heading, or a heading over the names alone, names are the first column and ages the next two. Blank rows and rows starting with `#` are skipped, and Excel's byte-order mark and quoted cells are allowed for.
- **Choosing a file adds nothing.** The page shows the new names, those already on the list, and each line it cannot use, with why. *Add* sends the new rows in one save.
- **A name already on the list is left alone**, matched as the list's save dedupes it (`division_key`: case, periods and spaces folded).
- **A file headed for the other list is refused whole**, by its heading: an *Event* file chosen under Divisions says to upload it under Events.
- **The upload is on the organization's page only.** A show's Divisions & Events step types a name or picks one of its organization's.
- **Each of the three tabs saves to an Excel file** (the owner's request, 2026-12-28; `ExportButton.tsx`), on this page only: the rows ticked, which the button counts. It is there only while some are, as the Classes tab's *Remove* is (the owner, the same day). Divisions go with their ages as typed, saved or not, under the upload template's headings, so the file saved as CSV can be uploaded again; classes go with their association and code in columns of their own.
- **It is an .xlsx, where the app's other exports are CSV, because Excel rewrites what it reads from a CSV.** Two of the codes APHA's list gives are dates to it: *APR1* and *APR6*, Amateur Ranch Pleasure, opened as *1-Apr* and *6-Apr*, and 484 of PtHA's lose their leading zeros. `lib/xlsx.ts` marks every name and code as text.
- **A show's Divisions & Events step offers its organization's names** as chips, headed *Select from your organization's divisions* (or events), from `GET /shows/{id}/organization-lists`. It offered the show type's standard list until 2026-12-15. A show with no organization, or one whose organization has no lists yet, types its own.
- **An organization keeps its own division and event lists** (`company_divisions`, `company_disciplines`), so its per-division and per-event rules have something to point at. Its Horses & Riders numbers key to them (`company_horse_rider_limits`); its Entry Requirements are columns on `company_divisions`; back numbers, the two desk checks and Judging & Results are on `show_company_show_defaults`.
- **The lists save whole** (`PUT /my-company/{id}/show-rules/lists`): a row keeps its id, so a renamed division keeps its rules, and a row left out is removed with them. The page runs these saves and the class list's one at a time, each built from the page as last saved (`companySaver`): two whole-list saves at once would each drop what the other added, and a class's save adds a division that a save of the lists after it has to keep.
- **A new organization event takes a score type** the way a show's does: the standard list's for that name, else a guess from the name (`_infer_score_type`).
- **An organization's numbers per division per event may be left blank, for no limit**: its lists do not say which events run in which divisions, so the page offers every division under every event and asks for at least one number. A show's step asks for every pair its classes run.
- **The box for a horse more than once in some classes is only the box** on the organization's page: which classes it covers is each show's own.
- **Each show changes its own copy on its Show Rules setup step** (`setup/show-rules`, the Horses & Riders step until migration 225, which keeps the wizard key `horses`): three tabs, Horses & Riders, Entry Requirements and Judging & Results. Its lists are the Divisions & Events step. The old `setup/horses-riders` address redirects to the first tab.
- **Leaving a tab saves it**, the way leaving a setup step does (`StepAutosave`): `RulesTabs` waits for the registered saves before it switches, stays on a refusal, and asks about work that cannot save itself.
- **The membership and papers checks moved off the Paperwork step and Show Settings** to Entry Requirements, beside the other rules about what an entry needs. Paperwork keeps the horse's age and the health originals, and links there.

## Standard classes

**An organization chooses the classes that are standard at every show it puts on** (the owner's request, 2026-12-27; migration 248, `company_classes`): the *Classes* tab of its Divisions & Events page. A class is in one of the organization's divisions and one of its events.

### A class brings its division and event, and nothing is brought the other way

The owner's rule, 2026-12-28. For a day before it, a division or an event added created its classes too. The save of the class adds its division and event (`backend/company_classes.py`), and the tab says which came with it (`alsoDone`, `frontend/lib/company-classes.ts`).

- **A class added brings its division and its event** where the lists lack them, **and no other class**. It goes in the division as the organization has it, split or whole (`association_names.division_for`); with neither on the list, it brings the age split it is for. A class of the organization's own may be in a new event or division, typed with it.
- **A division or an event added creates no class**, whether it is pressed on an association's list, typed or uploaded. The organizer picks the classes.
- **The tab creates and lists nothing the organizer has not picked** (the owner, 2026-12-28). It had a button that created the classes of every division and event with none together, *Create N classes from your divisions and events*, and a panel of the *Divisions and events APHA has no class for*, each with a +. The owner had both taken off, and the rules for which classes a pair started with went with them (`backend/starting_classes.py`, in the history before that day). A club whose class list GaitDesk does not have adds its classes with *Add your own class*.
- **Each name on the lists keeps whose list it came from** (`association_id`, migration 250). Nothing goes by it now.
- **New classes go after the last of their event**, so an event's classes stay together on a new show.
- **A list holds 1,000 classes** (`MAX_CLASSES`): all of APHA's, and room for the organization's own.

### The tab

- **_Add APHA classes_ offers every class on APHA's list** (`AssociationClassesPicker.tsx`), with one like it for each association the organization is offered, and opens on those in the organization's own divisions and events. The boxes reach the others. A line under the list used to say how many more there were, and the owner had it taken off (2026-12-28), so a search that finds nothing says that no class matches *these filters*: it covers only what the boxes are set to. They are grouped by division, the organization's own first, and past 60 each group folds to its name and count.
- **Its division and event boxes have three choices each, in the owner's words and order** (2026-12-28): *All APHA Divisions*, *Your APHA Divisions* and *APHA Divisions Not Added*, and the same for events. Picking one shows all of its classes, and the last two have their names under them, to show one alone. The boxes used to offer *Your divisions* and then list the same names under a heading, *On your list*, and the owner asked what the difference was. A box still opens on the organization's own. A class added from one not added brings its division, which is then one of *Your APHA Divisions*.
- **A press of + adds it with its code**, where the list has them: APHA's does, NRHA's and NSBA's do not. It leaves the association's list until it is removed, as a division or an event does. *Add all* takes what the division, event and search boxes leave, in one save, and is not offered while they leave everything.
- **The name and code are read off the association's list on the server.** The page sends only the row's id. A class can be renamed after and keeps its code.
- **A class of the organization's own** is an event, a division and a name, which reads *Trail Open* until typed over. It has no code.
- **No two have one name, or one code**, since they can all go on one day and a show runs one class of a name a day.
- **Removing a division or an event takes its classes**, and asks first. Renaming one renames the classes named after it (`rename_built_classes`); an APHA name or a typed one stays.
- **Past ten classes the table gets boxes to narrow it with**, and ticking, removing and exporting reach only the rows shown.

### On a show

- **A standard class has no day** (the owner, 2026-12-27). A show of one day starts with them on it (`copy_classes_to_new_show`), and a longer one is offered them in its Class Builder, where the office gives each its day: [show-setup.md](show-setup.md#the-class-builder). Copied, never read live. A show read off its bill keeps the bill's classes.
- **A show gets the APHA codes only if it runs under APHA** when it is made, and only a code APHA's list still has. Any other show gets the classes without codes. The tab says when a code has been dropped.

## How the organization's rules reach a show

**Copied, never read live** — as the show defaults of migration 217 are. Changing an organization's rules changes no show that exists.

- **A show made on Step 1** gets the organization's divisions and events (`copy_lists_to_new_show`), with every rule that points at them: per-division requirements, the Horses & Riders rules and their numbers (through an id map), classes per horse and the class conflicts (migration 228), back numbers, the desk checks and Judging & Results. On a show of one day its standard classes come after. A longer show is offered them in its Class Builder ([show-setup.md](show-setup.md#the-class-builder)).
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

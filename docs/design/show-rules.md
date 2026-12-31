# Show Rules

Read before changing what GaitDesk enforces or flags at entry time, how classes are posted, an organization's Show Rules page, or the show's Show Rules setup step.

GaitDesk applies no association's rule book (the owner's decision, 2026-12-14). **Every rule it enforces is one the show organizer turned on; everything else is managed outside GaitDesk**, by the show office. Until then `backend/rules/apha.py` and `rules/aqha.py` checked entries against two breed associations' rules; migration 225's release deleted them. One claim per bullet, the claim first.

## Key Files

| Area | File |
| --- | --- |
| How an organization's rules reach its shows | `backend/company_show_rules.py` |
| The organization's Show Rules endpoints | `backend/routers/company_show_rules.py` |
| Whose each record on its lists is, and which ones a show takes | `backend/company_list_sources.py`, `frontend/lib/company-lists.ts` |
| What a show has different from its organization's settings, highlighted on its setup steps | `backend/routers/organization_settings.py`, `frontend/lib/organization-settings.ts`, `frontend/components/OrganizationSetting.tsx` |
| The organization's standard classes, and how they reach a new show | `backend/company_classes.py`, `frontend/app/admin/divisions-events/CompanyClassesEditor.tsx`, `frontend/components/show-rules/ClassesPicker.tsx`, `frontend/lib/company-classes.ts` |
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
| The editors both share | `frontend/components/show-rules/` (`ListsEditor.tsx` for divisions and events, `ClassesPicker.tsx` and `OwnClassForm.tsx` for classes), `HorseRiderRulesEditor` in `setup/show-rules/HorseRiderRulesClient.tsx` |
| Types and lines | `frontend/lib/show-rules.ts` |

## The rules

| Tab | Rule | Where it lives | What it does |
| --- | --- | --- | --- |
| Horses & Riders | Horses per rider, riders per horse — by division, event, both, or for the whole show (228) — and a horse more than once in some classes | `horse_rider_rules`, `horse_rider_limits` (migrations 210, 213–214, 228) | **Refuses** an online entry; the desk may enter anyway (`HORSE_RIDER_RULE`, `overridable`) |
| Horses & Riders | Classes per horse, a day and for the show | `horse_rider_rules.classes_per_horse_day`, `classes_per_horse_show` (migration 228) | **Refuses**, as above |
| Horses & Riders | Classes that conflict | `class_conflict_rules`, `class_conflict_members` (migration 228) | **Refuses**, as above. Online a class the rider's entries rule out is greyed out beforehand |
| Horses & Riders | Who a back number belongs to | `shows.back_number_per` | Numbers the show's exhibitors, horses or pairs |
| Entry Requirements | Membership cards, registration papers | `shows.requires_membership_card_check`, `requires_registration_papers_check` | The desk checks them in person, and GaitDesk flags a missing membership, or a horse's missing registration number, for each of the bodies the show runs under, every breed association and club — a horse's only with a body that numbers anything, so never WSCA's or MNSPHC's (`exhibitor_profile.py`, `horse_eligibility.py`) |
| Entry Requirements | Rider ages, per division, and how a rider's age is counted | `divisions.age_min`/`age_max` (typed on Divisions & Events), `divisions.age_as_of` and, for a chosen date, `age_date_month`/`age_date_day`/`age_date_year_before` | **Refuses** a rider outside the ages, or with no date of birth, as Horses & Riders does; the desk may enter anyway. Both class lists grey such a class out beforehand |
| Entry Requirements | Relationship to the horse's owner, per division | `divisions.requires_relationship_to_owner` | Asked at entry; **flagged** when missing |
| Entry Requirements | A signed statement, per division | `divisions.attestation_text` (the organizer's own words) | Ticked at entry and recorded (`entry_attestations`, kind `division_statement`); **flagged** when not signed; never verified |
| Entry Requirements | A card of a named kind, per division — **retired for now** (2026-12-17) | `divisions.required_card` ("Amateur"), kept as typed | Nothing: offered nowhere, checked nowhere, never flagged |
| Judging & Results | Places required before a class is posted | `shows.places_required` (1–20, NULL off) | Refuses posting a class short of that depth, capped per card by what the card could place |
| Judging & Results | Ties must be broken | `shows.ties_must_be_broken` | Refuses posting a pattern or timed class with an unbroken tie for a place |

- **Every rule is off until set, and reads "Off — managed outside GaitDesk".** The one exception is the membership and papers checks, on by default as they were before (migration 160), and Horses & Riders, whose off answer keeps the user's own wording, *No Rules (default) - Nothing will be enforced by GaitDesk*. Places Required reads *Off — a class is posted with however many places the judge gives.*, and Ties *Off — a tie may stand when the class is posted.*
- **Entry Requirements flag; they never refuse** ("fill in, don't gate"). The issues ride back on the entry as `association_warnings`, which both entry screens already show. Horses & Riders and Judging & Results are the rules that refuse, as they did before — and a division's rider ages, below.
- **A division's required card is retired for now** (2026-12-17, the owner's call). It read the Competition Cards box, which migration 230 folded into the card each membership carries, and those cards count toward no division. Entry Requirements has no card column, an entry is never flagged for a card, and neither entry screen mentions one (`division_requirements`). **What organizers typed is kept**: `divisions.required_card` and `company_divisions.required_card` stay as they were, still copied to a new show's divisions, and both save endpoints have stopped taking the field, so saving the page now leaves it alone.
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

**Removed 2026-12-18** (the owner's request). Migration 229 had every rider pick Youth, Amateur/Non-Pro or Open — on their profile, on a registration's details step, and at the desk — and let each division say which of them may enter. All of it is gone: nothing asks a rider's status, and no division limits by it. The exhibitor's breed association membership card (migration 230, `association_cards.rider_status`) did not take its place: no rule reads a card either. A plan for rules by rider card and by AQHA level was scrapped on 2026-12-29 (the owner's call), before any of it was released. Migration 231 dropped the columns on 2026-12-22.

## Where the rules are set

- **An organization sets its lists and rules once, on two pages of its own** (2026-12-15), in the sidebar and the admin hub right under Venues: **Divisions & Events** (`/admin/divisions-events?company=`), then **Show Rules** (`/admin/show-rules?company=&tab=`). A secretary, who has no Venues, has them after My Shows. Show Settings links to Show Rules.
- **Divisions & Events shows one list at a time, on a tab of its own**: *Divisions*, *Events* and *Classes* (`?tab=divisions|events|classes`; [Standard classes](#standard-classes)). Leaving a tab saves what was left typed on it — ages, or an open rename — as leaving a Show Rules tab does.
- **Show Rules has three tabs**: **Horses & Riders**, **Entry Requirements** and **Judging & Results**. Each saves on its own and answers with the whole page, which the other tabs open on.
- **Until 2026-12-15 both were one Show Rules page in My Organizations**, with the lists as its first tab and a *Show Rules →* link beside the My Organizations tabs. Its address, `/admin/my-company/show-rules`, still works: `tab=lists` goes to Divisions & Events, anything else to Show Rules.
- **The pages are a show manager's and a secretary's.** An admin is sent to Companies, as before. Someone in more than one organization picks it above the page (`OrganizationPicker`).
- **An organization builds its lists three ways**: adding names from the own list of an association whose shows it puts on, typing its own, or uploading a CSV file, one file per list. Until 2026-12-27 GaitDesk offered no ready-made names (the owner's decision, 2026-12-15); the owner then asked for APHA's, and for AQHA's on 2026-12-29.
- **Whose names and classes are offered is asked on My Organizations** (the owner's request, 2026-12-28; migration 251, [companies.md](companies.md#my-organizations-tabs)): *What type of Breed/Club shows does your organization put on?* An organization that checks APHA is offered APHA's divisions, events and classes, and no other association's. One that checks two has a panel for each, and one that checks none adds its own. A line above the tabs says, in the owner's words, what shows it puts on and that these lists are used for all of them; it adds [what each kind of show starts with](#which-of-them-a-show-takes) and which associations there is nothing to pick from yet, and asks the question where it has no answer (`showsLine`, `frontend/lib/company-associations.ts`).
- **_Add APHA divisions_ and _Add APHA events_ open APHA's list on each tab** (the owner's request, 2026-12-27; `AssociationNamesPicker.tsx`, `GET /class-catalogs/by-code/{code}/names`). Each name has a **+** that adds it on the press. One added is the organization's to rename, change or remove. No rule comes with a name but the ages below. Its classes do ([Standard classes](#standard-classes)).
- **A name added from APHA's list is not on it any more** (the owner's call, the same day): it goes as it is added, and is back once it is removed or renamed. The same name of AQHA's, or of the organization's own, is another record, and leaves APHA's there to add.
- **Each association's is a record of its own, and so is the organization's** (the owner's request, 2026-12-29; migrations 254 and 255): an *Amateur* added from APHA's list, one from AQHA's and one typed are three divisions, each with its own ages, rules and classes. Events and classes are the same. **A class is in a division and an event of its own association's, or in two of the organization's own** (migration 257, which gave a class in somebody else's one of its own to be in, with the same ages, requirements and numbers).
- **One typed on the page is the organization's own unless it says otherwise.** The box beside it asks whose it is, *None, your own* until one is chosen, so an *Amateur* for PtHA's shows, which GaitDesk has no names for, can be typed as PtHA's. An *Association* column says whose each is, with a dash for the organization's own. Where a name shows without that column it is said with whose it is, but only a name there more than once: *Amateur (APHA)* or *Amateur (your own)* on Show Rules, in the boxes on the *Classes* tab and in messages (`toldApartBy`).
- **A list has a name once for each association, and once as the organization's own.** An *Amateur* may be typed beside APHA's, and a second one is refused.
- **The names are read off the association's class list** (`backend/association_names.py`), never written into the code, so they follow the list an admin last uploaded. The divisions are the list's own headings, less APHA's *Calas & Colas*, which is two events under one; AQHA's class names give more ([below](#aqhas-divisions-are-read-off-its-class-names)). The events are the names GaitDesk files its classes under (`classify_class_name`), so Boxing is under *Working Cow Horse*, and the picker says so, as it says where an event is held (*Calas (Mexico only)*). An association with no list loaded is not offered.
- **The organizer says, division by division, whether it is split by age**: the division whole and each of its splits have a + of their own. APHA's *Youth* is added whole or split, never both, since its splits cover the same riders: adding it whole takes the splits off APHA's list, and adding one split takes the whole off (`divisionOffer`, `lib/association-names.ts`). The splits are the ones the list prints: 13 & Under and 18 & Under for Youth and Novice Youth, 5-10 and 11-18 for Youth Walk-Trot, all ages and Masters 50 & Over for Amateur and Amateur Walk-Trot. APHA has ended its 14-18 classes, so none is offered. Its Open and Novice Amateur are never split.
- **Where most of a split's events have a class for everybody too, the split stands beside its division, and both may be added**: *Amateur Masters* and *Amateur*, NSBA's *Amateur 50 & Over*, and every split of AQHA's, which has a youth *TRAIL* and a *TRAIL 13 AND UNDER*. Most, not all, so that one class an admin takes off a long list does not change how a division splits.
- **AQHA's Youth is split two ways, and both are offered**: 13 & Under and 14-18, or 11 & Under, 12-14 and 15-18. AQHA leaves it to the show, class by class, and never splits halter (SHW118.5). The panel keeps the splits of each way together with *or:* between them (`splitsByWay`). An age that belongs to no whole way of splitting a division is not offered: AQHA has a Rookie 12-14 in two events, and no ages beside it.
- **A division comes with the ages the list prints, and those are required of riders** like any typed ones. An age the list does not print is left blank: it does not say how old an Amateur must be. AQHA's *Select* and *Small Fry* are ages by another name, so they come as 50 & Over and 9 & Under, off its rule book (SHW225.2, SHW756.2). A division that only AQHA's class names say has its heading's ages, so *Rookie Youth* is 18 & Under.
- **Select counts a rider's age on the show's first day**, since AQHA has it from the 50th birthday on, and every other division on January 1. It goes with the name as it is added (`age_as_of`, read only for a division new to the list), and Entry Requirements changes it.
- **A class picked from APHA's list in the Classes tab files under the age split the show has for it** (`division_on_show`): *Y Trail 13 & Under* goes to *Youth 13 & Under*, and a youth class with no ages to *Youth 18 & Under*. Without that, each pick would bring an unsplit *Youth* back to a show that splits it. A show with no such split files as before. One of AQHA's goes to the division its name says (*Level 1 Amateur*) where the show has it, and under the list's own heading (*Amateur*) where it does not.
- **APHA's, AQHA's, NRHA's and NSBA's names are offered so far** (`association_names.OFFERED`). Another is added once its list has been read against that module: they do not word their classes alike. Until then it can still be checked on My Organizations, and the page says GaitDesk does not have its names yet. ApHC's, FQHR's and PtHA's lists have still to be read closely; MNSPHC and WSCA have none.
- **Each list has a template to download beside it**, under *Or bulk upload a CSV file of divisions* (or events). The divisions template has the columns *Division*, *Rider Age From* and *Rider Age To*; the events template has one column, *Event*. Each holds a few example rows to replace and a line starting with `#` that says how to fill it in and to delete that line before uploading; one left in is skipped anyway.
- **A file is read forgivingly** (`lib/list-csv.ts`), since it is usually a spreadsheet saved as CSV. Its heading row finds the columns; with no heading, or a heading over the names alone, names are the first column and ages the next two. Blank rows and rows starting with `#` are skipped, and Excel's byte-order mark and quoted cells are allowed for.
- **Choosing a file adds nothing.** The page shows the new names, those already on the list, and each line it cannot use, with why. *Add* sends the new rows in one save.
- **A name of the organization's own already on the list is left alone**, matched as the list's save dedupes it (`division_key`: case, periods and spaces folded).
- **A file headed for the other list is refused whole**, by its heading: an *Event* file chosen under Divisions says to upload it under Events.
- **The upload is on the organization's page only.** A show's Divisions, Events & Classes step types a name or picks one of its organization's.
- **Each of the three tabs saves to an Excel file** (the owner's request, 2026-12-28; `ExportButton.tsx`), on this page only: the rows ticked, which the button counts. It is there only while some are, as the Classes tab's *Remove* is (the owner, the same day). Every row goes with its association in the first column, and a class with its code. Divisions go with their ages as typed, saved or not, under the upload template's headings, so the file saved as CSV can be uploaded again. An upload reads the association too, and puts each row back under it where the organization is still offered its names. Every other row is the organization's own.
- **It is an .xlsx, where the app's other exports are CSV, because Excel rewrites what it reads from a CSV.** Two of the codes APHA's list gives are dates to it: *APR1* and *APR6*, Amateur Ranch Pleasure, opened as *1-Apr* and *6-Apr*, and 484 of PtHA's lose their leading zeros. `lib/xlsx.ts` marks every name and code as text.
- **A show's Divisions, Events & Classes step offers its organization's names**, each with a +, under *Add your organization's divisions* (or events), from `GET /shows/{id}/organization-lists`: [the ones that are for that show](#which-of-them-a-show-takes). It offered the show type's standard list until 2026-12-15. A show with no organization, or one whose organization has no lists yet, types its own. Where the lists have only other associations' names, an empty step says so and what to do (`left_out`), as the Classes tab does of the classes.
- **An organization keeps its own division and event lists** (`company_divisions`, `company_disciplines`), so its per-division and per-event rules have something to point at. Its Horses & Riders numbers key to them (`company_horse_rider_limits`); its Entry Requirements are columns on `company_divisions`; back numbers, the two desk checks and Judging & Results are on `show_company_show_defaults`.
- **The lists save whole** (`PUT /my-company/{id}/show-rules/lists`): a row keeps its id, so a renamed division keeps its rules, and a row left out is removed with them. The page runs these saves and the class list's one at a time, each built from the page as last saved (`companySaver`): two whole-list saves at once would each drop what the other added, and a class's save adds a division that a save of the lists after it has to keep.
- **A new organization event takes a score type** the way a show's does: the standard list's for that name, else a guess from the name (`_infer_score_type`).
- **An organization's numbers per division per event may be left blank, for no limit**: its lists do not say which events run in which divisions, so the page offers every division under every event of the same association's (`pairsOf`), and asks for at least one number. APHA's *Amateur* is never in AQHA's *Trail*, nor in the organization's own. A show's step asks for every pair its classes run.
- **The box for a horse more than once in some classes is only the box** on the organization's page: which classes it covers is each show's own.
- **Each show changes its own copy on its Show Rules setup step** (`setup/show-rules`, the Horses & Riders step until migration 225, which keeps the wizard key `horses`): three tabs, Horses & Riders, Entry Requirements and Judging & Results. Its lists are the Divisions, Events & Classes step. The old `setup/horses-riders` address redirects to the first tab.
- **Leaving a tab saves it**, the way leaving a setup step does (`StepAutosave`): `RulesTabs` waits for the registered saves before it switches, stays on a refusal, and asks about work that cannot save itself.
- **The membership and papers checks moved off the Paperwork step and Show Settings** to Entry Requirements, beside the other rules about what an entry needs. Paperwork keeps the horse's age and the health originals, and links there.

### AQHA's divisions are read off its class names

Its list files every class under Open, Amateur, Youth or Equestrians With Disabilities, and says the rest only in the class's name (`_read_aqha`): "TRAIL - Level 1", "SMALL FRY TRAIL". The owner asked for AQHA's to be offered (2026-12-29) without saying which of those are divisions, so **this is our reading of its 2025 rule book and of show bills, and the owner's to correct**. What a division decides is the high point standings, which add up by division, and the ages required of its riders.

- **Rookie and Level 1 are divisions of their own** (*Rookie Youth*, *Level 1 Amateur*, *Level 1 Open*), as the rule book calls them (SHW802), and shows give them their own awards. *Level 1 Horse Non-Pro* is one too.
- **A Level 2 or 3 class stays in Open, Amateur or Youth.** AQHA runs the two together (SHW112), and no bill we read gave them awards of their own.
- **Select is Amateur's 50 & Over**, called *Select Amateur* as AQHA writes it, and *Select Level 1 Amateur* and *Select Rookie Amateur* where it has those classes.
- **Walk-Trot is a division of Amateur and of Youth** (the owner, 2026-11-25), whatever level its classes are, and *Small Fry* is one of its own.
- **Versatility Ranch Horse and the Ranching Heritage Challenge have divisions apart from the show's others** (*VRH Open*, *VRH Limited Amateur*, *VRH Cowboy*, *RHC Open*; SHW552, SHW559.2), since shows give them awards apart. RHC's Limited, Cowboy and Rookie are a class or two each, and stay in its Open, Amateur and Youth. Every other ranch class is an event in Open, Amateur or Youth, as the owner has it for APHA (2026-12-23).
- **Equestrians With Disabilities is one division**, supported riders and independent alike.

## Standard classes

**An organization chooses the classes that are standard at every show it puts on** (the owner's request, 2026-12-27; migration 248, `company_classes`): the *Classes* tab of its Divisions & Events page. A class is in one of the organization's divisions and one of its events.

### A class brings its division and event, and nothing is brought the other way

The owner's rule, 2026-12-28. For a day before it, a division or an event added created its classes too. The save of the class adds its division and event (`backend/company_classes.py`), and the tab says which came with it (`alsoDone`, `frontend/lib/company-classes.ts`).

- **A class added brings its division and its event** where the lists lack them, **and no other class**. It goes in its own association's division as the organization has it, split or whole (`association_names.division_for`), or in one the organization typed; with neither on the list, it brings the age split it is for. AQHA's *Amateur TRAIL* brings an *Amateur* and a *Trail* of AQHA's where the lists have only APHA's. A class of the organization's own may be in a new event or division, typed with it, which is then its own too.
- **A division or an event added creates no class**, whether it is pressed on an association's list, typed or uploaded. The organizer picks the classes.
- **The tab creates and lists nothing the organizer has not picked** (the owner, 2026-12-28). It had a button that created the classes of every division and event with none together, *Create N classes from your divisions and events*, and a panel of the *Divisions and events APHA has no class for*, each with a +. The owner had both taken off, and the rules for which classes a pair started with went with them (`backend/starting_classes.py`, in the history before that day). A club whose class list GaitDesk does not have adds its classes with *Add your own class*.
- **Each name on the lists keeps whose list it came from** (`association_id`, migration 250).
- **New classes go after the last of their event**, so an event's classes stay together on a new show.
- **A list holds 3,000 classes** (`MAX_CLASSES`): all of AQHA's and APHA's, and room for the organization's own.

### The tab

- **_Add APHA classes_ offers every class on APHA's list** (`ClassesPicker.tsx`, which a show's Classes tab has too), with one like it for each association the organization is offered, and opens on those in the organization's own divisions and events. The boxes reach the others. A line under the list used to say how many more there were, and the owner had it taken off (2026-12-28), so a search that finds nothing says that no class matches *these filters*: it covers only what the boxes are set to. They are grouped by division, the organization's own first, and past 60 each group folds to its name and count.
- **Its division and event boxes have three choices each, in the owner's words and order** (2026-12-28): *All APHA Divisions*, *Your APHA Divisions* and *APHA Divisions Not Added*, and the same for events. Picking one shows all of its classes, and the last two have their names under them, to show one alone. The boxes used to offer *Your divisions* and then list the same names under a heading, *On your list*, and the owner asked what the difference was. A box still opens on the organization's own. A class added from one not added brings its division, which is then one of *Your APHA Divisions*.
- **A press of + adds it with its code**, where the list has them: APHA's does, NRHA's and NSBA's do not. It leaves the association's list until it is removed, as a division or an event does. *Add all* takes what the division, event and search boxes leave, in one save, and is not offered while they leave everything.
- **The name and code are read off the association's list on the server.** The page sends only the row's id. A class can be renamed after and keeps its code.
- **A class keeps the association's own name for it.** AQHA's are in capitals, a few of them cut short, as the Classes tab has them too. Where a list prints one name under two headings, the heading goes first (*Amateur TRAIL*).
- **A class of the organization's own** is an event, a division and a name, which reads *Trail Open* until typed over. It has no code. It is in the organization's own event and division, or in one association's two, whose class it then is, and the form asks whose first and offers only that one's. A name they have not got is added with it.
- **Each association's classes have a name once, and a code once, and so do the organization's own** (migration 255). AQHA and APHA share five names (Broodmares, Get of Sire, Produce of Dam, Jr and Sr Ranch Trail), so an organization that puts on both has each of those twice, with each one's code. A show under both takes both, and tells them apart: *Broodmares (APHA)*, *Broodmares (AQHA)*.
- **Removing a division or an event takes its classes**, and asks first. Renaming one renames the classes named after it (`rename_built_classes`); an APHA name or a typed one stays.
- **Past ten classes the table gets boxes to narrow it with**, and ticking, removing and exporting reach only the rows shown.

### On a show

- **A standard class has no day** (the owner, 2026-12-27). A show of one day starts with them on it (`copy_classes_to_new_show`), and a longer one is offered them in its Classes tab, where the office gives each its day: [show-setup.md](show-setup.md#the-classes-tab). Copied, never read live. A show read off its bill keeps the bill's classes.
- **A show takes only the classes that are for it**, [as it does divisions and events](#which-of-them-a-show-takes), an association's with its code while the list still has it. The tab says when a code has been dropped.

## How the organization's rules reach a show

**Copied, never read live** — as the show defaults of migration 217 are. Changing an organization's rules changes no show that exists.

- **A show made on Step 1** gets the organization's divisions and events [that are for it](#which-of-them-a-show-takes) (`copy_lists_to_new_show`), with every rule that points at them: per-division requirements, the Horses & Riders rules and their numbers (through an id map), classes per horse and the class conflicts (migration 228), back numbers, the desk checks and Judging & Results. On a show of one day its standard classes come after. A longer show is offered them in its Classes tab ([show-setup.md](show-setup.md#the-classes-tab)).
- **A show made from a show bill** keeps the bill's divisions and events. The organization's rules attach wherever one of the same association's has the name (`adopt_company_rules`), case and punctuation folded as `division_names.division_key` folds them: AQHA's *Amateur* on the bill gets the rules of AQHA's *Amateur*, and never APHA's.
- **A division or event added later** on the show's Divisions, Events & Classes step picks up the organization's rules for it, matched the same way (`adopt_for_show_id`). Only rows just made are touched: an option the office cleared on an existing division is never put back.
- **Everything on Show Rules, Show Settings and Divisions & Events was checked to reach a new show** (the owner's request, 2026-12-30: "double-check that the rules set in the global settings for an Organization are pulled in to the show setup selections by default"). Each setting was given an unusual answer and shows were made from it: two breeds and a club, one breed, and Open. One gap was found and closed: a division or an event that a class brought with it off a class list had none of the organization's rules (`_add_new` in `routers/classes.py`).
- **A field that differs from the organization's is highlighted on every setup step** (the owner, 2026-12-30), with the organization's own setting under it: [show-setup.md](show-setup.md#what-differs-from-the-organizations-settings).

### Which of them a show takes

**Those of each breed association and club checked on its Step 1, each as that one's, and the organization's own as open ones, and never another association's** (the owner, 2026-12-29 and 2026-12-30; `backend/company_list_sources.py`). Until then a new show started with everything on the lists, so an APHA show had AQHA's *Level 1 Amateur*. On the show each stays whose it was: [whose a class is](associations.md#whose-a-class-is).

- **An Open show runs under no association, so with no club it starts with the organization's own**: "An Open Show will need to create its own Divisions and Events, if their club isn't part of the pre-loaded list" (the owner, the same day). NRHA's and NSBA's lists are loaded, and WSCA's is not ([which are](#where-the-rules-are-set)).
- **A club's go on the shows it sanctions.** For part of the day they went on every show, because the clubs were picked on a later step than the divisions and events; Step 1 asks for them since.
- **Nothing is shared between them** (the owner, 2026-12-30: "no events are shared"). At a show under APHA and AQHA that NSBA sanctions, each one's *Amateur* is a division of its own, with its own ages, requirements, numbers and high points, and each one's *Trail* an event of its own. So is the organization's own, for open classes. For a day an event was on the show once, and one name was taken from one of them for all.
- **Where two of them have a name, the show tells them apart**: *Amateur (APHA)*, *Amateur (AQHA)*, and the plain *Amateur* for an open one. One name on the show already stays as it is: an APHA show with an *Amateur*, given AQHA later, goes on calling APHA's that, because a division's name is on classes, a program and a leaderboard by then.
- **The organization's own are open ones, unless they can only be the breed association's** (`whose_on_show`): a show under one breed association GaitDesk has no names to offer for (PtHA, ApHC), or an organization that has added none from any association. What it typed was for that association's classes, since there was nothing to add them from.
- **The names the show's step offers, and the rules that attach by name, are picked the same way**: by whose a division or an event is, then its name. An *Amateur* typed on an Open show takes nothing from APHA's.
- **They are picked on Step 1, which says it decides this.** Checking or unchecking one later adds and removes nothing; the show's Divisions, Events & Classes step then offers the names that are for it.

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

# Association Rules

**A plan, written 2026-12-24 at the owner's request. None of its rules is built.** It starts with AQHA, and is drawn up for shows that run under AQHA and APHA together. Such a show is built, since 2026-12-29 and in a plainer form than is drawn here: see [what was built](#what-was-built). What GaitDesk enforces today is in [show-rules.md](show-rules.md), and what a show runs under is in [associations.md](associations.md). Both stand until this is approved and released.

- **An organizer picks an association on Show Rules and ticks which of its rules GaitDesk checks.** GaitDesk writes the rules and keeps them current. Every one starts off.
- **A show can run under more than one breed association, and each class belongs to one of them, or to none.** A rule goes by the class, so AQHA's rules leave APHA's classes alone.
- **A broken rule stops an online entry, and the show office may enter it anyway.** A missing membership or registration number is only pointed out.

## What the owner has decided

- **The rules an organizer is offered are those of the association they are setting rules for, and GaitDesk updates them each year as they are published** (2026-12-24).
- **AQHA comes first, with AQHA and APHA at one show allowed for from the start** (2026-12-24).
- **An organization is offered the rules of the associations whose shows it puts on, and of no others** (2026-12-28). It says which on My Organizations, under *What type of Breed/Club shows does your organization put on?* That question is built, and already decides whose divisions, events and classes the organization is offered ([companies.md](companies.md#my-organizations-tabs)).
- **Points systems are to be offered the same way** (2026-12-28): the owner is to build them for each association as well ([live-boards-and-high-point.md](live-boards-and-high-point.md#high-point-standings)).
- **Each association goes by its own words**: what says which classes a rider may show in is AQHA's *Skill Level* and APHA's *Rider Card* (2026-12-25). Built apart from this plan, with a tab to manage it ([associations.md](associations.md#memberships-and-their-cards)).
- **GaitDesk should know which associations are putting on the show before it reads the show bill** (the owner's idea, 2026-12-25). It does make the code simpler and the reading better: see [Reading a show bill](#reading-a-show-bill).
- **A new show starts with its own association's divisions, events and classes, the organization's own, and its clubs', and an Open show with no breed association's** (2026-12-29). It is built ([show-rules.md](show-rules.md#which-of-them-a-show-takes)). A show under two associations starts with both.
- **A show runs under as many breed associations and clubs as it is put on for, picked on Step 1, which starts with the organization's own answers** (2026-12-29: "there are times when organizations put on shows for two breeds and maybe even one or more clubs in the same show"). It is built ([associations.md](associations.md#associations-and-the-ones-a-show-runs-under)).
- **Nothing on a show is shared between associations, and a class is one's or nobody's** (2026-12-30: "no events are shared, all classes either have the association code or none (for open classes)"). It is built ([associations.md](associations.md#whose-a-class-is)), and settles question 1 below.
- **Every association and club a show runs under asks for its own membership and papers** (2026-12-30: "Horses and Riders both need papers and memberships for ALL breeds/clubs, not just one"), whatever a rider or a horse is entered in. It is built.
- **Earlier decisions still stand.** A rule is off until an organizer turns it on, and is copied to a show, never read live (2026-12-14). The desk may always enter anyway. A rider with no card is never stopped, and GaitDesk never verifies a card (2026-12-18). A club's class judged alongside a breed class is a class of its own, with its own entries, fee and placings (2026-11-16).

## To confirm before building

| | Question | Recommended | Why |
| --- | --- | --- | --- |
| 1 | Can one class count for both associations? | **Answered, 2026-12-30: no.** The AQHA class and the APHA class are two classes, run at the same time. A horse registered with both is entered in both | AQHA's classes take only registered American Quarter Horses (SHW112), the real show bills below number the two apart, and classes 5 and 5N already work this way |
| 2 | When are two classes "at the same show" in AQHA's rules? | When one AQHA show number covers both days. The office lists each number with its days. With no number listed, each day counts by itself | One AQHA show may run over two days (SHW108.2) and one weekend may hold several, so counting by the day or by the weekend would each be wrong somewhere |
| 3 | Does an organizer's own limit count both associations' classes together? | Apart, for a limit by division or event. Together, for one on the whole show or on a horse's classes in a day | Otherwise one horse per rider in Amateur Western Pleasure turns away a rider with a Quarter Horse in AQHA's class and a Paint in APHA's |
| 4 | Does high point add both associations' classes together? | Apart. Each association has its own standings | Standings add up by division, so an Amateur award would mix the two |
| 5 | Which of AQHA's rules are offered? | [All of those below](#aqhas-rules) | Each is a tick an organizer can leave off |
| 6 | Is APHA's rule that a card's holders cannot enter some classes (AM-300.C) offered with APHA's rules? | To be asked when APHA's rules are written | The owner scrapped Rider Card Rules, an organizer's own rules by card, on 2026-12-29. AQHA has no such rule |
| 7 | Which plans have it? | Every plan, as Show Rules is now | An organization on Basic runs AQHA shows too. The yearly upkeep would be the reason to make it Pro |
| 8 | Do the Terms need 30 days' notice? | Give it. The rules then go live no sooner than 30 days after the email | Section 4 says GaitDesk applies no association's rule book, and section 12 promises organizations notice of a change that materially affects them |

## What this changes from the December 14 decision

- **Still true: no rule applies until an organizer ticks it.** No penalty label or year-end award goes in under an association's name. A points chart is to (the owner, 2026-12-28). Judging, results and filing stay with the show office and the association.
- **No longer true: that no rule goes in under an association's name.** Rules taken from a rule book are offered by name, with the book's own numbers.
- **These say otherwise today, and change in the release that brings the rules, not before:** `Claude.md` (what the app does, what it does not, and two of the rules that apply everywhere), `README.md`, `docs/architecture.md`, the openings of [show-rules.md](show-rules.md) and [associations.md](associations.md), section 4 of the Terms (`frontend/lib/legal/terms.ts` and its Claude Doc), and the FAQ's *Which associations does GaitDesk work with?* and *Does GaitDesk enforce association rules?*

## A show under two associations

### How these shows run

- **National Western numbers the two associations' classes apart, each with the association in its name**: *44. AQHA Heading Amateur*, *58. APHA Heading Amateur* ([January 2026 schedule](https://nationalwestern.com/wp-content/uploads/2026/01/2026-NWSS-Horse-Show-Schedule-Class-List_AQHA-APHA.pdf)). They share only the roping finals.
- **The State Fair of Texas runs AQHA, APHA and All Breed classes under the same two judges** ([September 2025 show bill](https://bigtex.com/wp-content/uploads/2025/06/SFT-2025-Showbill-updated.pdf)). Only the APHA and All Breed classes are marked: *4 Amateur Showmanship* is AQHA's and *5 APHA Amt Showmanship* is not. On top of the class fee, AQHA's fee is $10 a judge and APHA's $3 a judge.
- **APHA lets its classes run at the same time as another association's.** The horses work once, and the judges judge each association's exhibitors (SC-095.D). AQHA's handbook mentions it only for its Equestrians With Disabilities (EWD) classes (SHW767.4).

### What was built

The owner asked for these shows on their own on 2026-12-29, ahead of any rules (migration 256; [associations.md](associations.md#associations-and-the-ones-a-show-runs-under)). The rest of this part is the plan as it was drawn on 2026-12-24. What was built differs from it, and the rules have to start from what was built or change it:

- **Each association has one number and one region at a show**, with no days. Question 2 above still needs an answer.
- **An association can be taken off a show at any time**, and its classes and their codes stay as they are. The Classes tab says how many are left, and gives them to another.
- **A class is whose its division and its event are**, one association's, one club's or open (since 2026-12-30). A division or event says whose it is as it is added.
- **A name is told apart only where two of them have it**, with the association after it: *Amateur (APHA)*, *Trail (AQHA)*.
- **A show bill is still read first**, and the page that follows asks which associations and clubs it is for and says whose each class is, and why, for the office to change.

### The show

- **A show lists its breed associations**: none (Open), one, or more. New Show, Edit and the show bill upload ask for the list. A show under one looks and works as it does now. (Built.)
- **Each association at a show has its own region and its own show numbers, each number with the days it covers.** A number starts out covering every day. An Open show keeps its one box.
- **It stays one show.** An exhibitor signs up once, has one back number and one bill, and counts once on the organization's GaitDesk invoice. Setting up two shows for the weekend would double all of that. (Built.)
- **An association with classes on the schedule cannot be taken off the show** until they are moved to another association or deleted.

### A class

- **A class belongs to one association or to none**, as an All Breed class does, or a final the two share. It is given to another by hand, one at a time or many at once from the Classes tab's ticked-classes bar. (Built, with a club's class the club's.)
- **At a show under one association nothing is asked**: its classes are that association's, as now.
- **At a show under two, a class picked from a list has its association put in front of its name**: *AQHA Amateur Western Pleasure*. Two classes of one name cannot run on one day, and riders need to tell them apart.
- **Classes judged together are started together at the gate** with *Run with* ([gate.md](gate.md)), as now. GaitDesk learns of the pair only then, so a horse entered in both counts as two classes toward an organizer's limit on a horse's classes in a day. The desk may enter it anyway.

### What goes by the class's association

| | At a show under two, as built | As planned |
| --- | --- | --- |
| Memberships | One with each association and club the show runs under, whatever the rider enters (the owner, 2026-12-30) | The same |
| A horse's papers | A number with each that numbers horses, whatever the horse enters (the owner, 2026-12-30) | The same |
| Fees | A per-judge fee counts, for each class, the judges of that class's association, and the whole panel for an open one. A fee may name its classes | A fee may be one association's, counting its classes and its judges |
| High point | Adds up by division, and two associations' divisions of one name are two divisions | Adds up by division within each association |
| Association export | That association's classes only, under its own number | The same, for the show number picked |
| Reports and the Data Export | Each class's own codes and registration numbers | The same |
| Judge's card sheets | Both associations' are offered on every class | The class's own association's |
| Class lists and show pages | Each class says whose it is, and the show list finds the show under either | The same |
| Show bill import | Looks for every association on the bill, works out whose each class is, and says so on the page that follows | Asks for the associations before reading ([below](#reading-a-show-bill)) |

### Reading a show bill

- **The upload page asks for the organization, its breed associations and its clubs, then for the file.** Today the bill is read first and the association worked out from it.
- **That is simpler, not more work.** The associations picked decide which class lists to match against, which shorthand to expect and which divisions and events the show starts with. Today each of those is guessed from the bill's own words.
- **And it matches more classes.** On the State Fair of Texas bill, GaitDesk finds the codes of 51 of the 106 AQHA classes today. Given AQHA's own shorthand it finds all 106. APHA's go from 9 to 26 of 49; the rest need a person or APHA's current list.
- **There is still one reader, with a short part for each association picked**: its shorthand, its divisions, its levels. A reader for each would have to share out one bill between them.
- **Each class comes back with whose it is, and which of the organization's divisions and events it is in**, so the organization's rules reach it. Its name stays as the bill prints it. (Built: [showbill-import.md](../showbill-import.md#whose-each-class-is).)
- **The confirming page says when the bill names an association nobody picked.** Changing the pick there reads the bill again.

## How a rule works

- **A rule finds its classes by the association's code, never by division.** AQHA's code gives the division, the event and the level, and the class's name on AQHA's list gives the rest: Select, Small Fry, walk-trot, Junior, an age group. The rules below were tried against all 1,598 classes on its 2027 list, and each finds its own. Where a code breaks the pattern the name is read instead, as it has to be for Select Walk-Trot Hunt Seat Equitation (2528102).
- **An AQHA class with no code is not checked.** Show Rules says how many the show has.
- **A rule reaches its own association's classes, at the same show, unless the book says more.** AQHA's Small Fry riders may enter no loping class "at that event", which means every show number of the weekend. APHA's Amateur Walk-Trot card allows no "lope classes at any show where APHA-approved classes are held at the same event", which would take in AQHA's.
- **Each rule has the dates it is in force, and a show goes by its first day.**
- **A rule reads only what GaitDesk holds, as the exhibitor gave it.** A horse with no foaling date or sex on file is pointed out, not stopped. A rider with no date of birth is stopped, as a division's rider ages already do.
- **An organizer's own rules still apply**, to every class at the show.
- **A club's rules can follow the same way.** NSBA's classes are the ones it sanctions, so they need no code.

## AQHA's rules

**The numbers are the 2025 handbook's**, the latest that could be read. AQHA changed several rules for January 1, 2027, so each is checked against the 2027 handbook before it is written.

### One class at a time: stops the entry

| Rule | AQHA's number |
| --- | --- |
| **Rider's age.** Amateur: 19 or older on January 1 | SHW225.1 |
| Select: 50 or older on the day of the class | SHW225.2 |
| Youth: 18 or younger on January 1, and within the class's age group | SHW118.4, SHW118.5 |
| Small Fry: 9 or younger on January 1 | SHW756.2 |
| **Horse's age**, by the year it was foaled. Junior classes: 5 and under. Senior: 6 and over | REG121.1, SHW112.6, SHW112.7 |
| Halter classes by age, weanling to aged. The 2025 book gives no age for *aged*, so 4 and over is to be confirmed | SHW116.1 |
| Performance classes: 2 and over, and a two-year-old only from July 1. Showmanship also takes yearlings, and two-year-olds all year | SHW112.4, SHW215.5, SHW215.6 |
| Ranch riding, ranch trail, Versatility Ranch Horse (VRH) and working western rail: 3 and over | SHW112.4, SHW425.1 |
| **Horse's sex.** No stallion in a youth, walk-trot, rookie, Level 1 Amateur or EWD class | SHW114.5, SHW215.9, SHW767.2 |
| A halter class for stallions, mares or geldings takes only that sex | SHW362.9 |
| **Levels.** Rookie, Level 1 and Level 2, a tick for each: no rider or horse reported as not eligible | SHW251.1, SHW252.1 |
| Walk-trot and Small Fry: the rider must be Level 1 eligible in that class | SHW755.1, SHW756.1 |
| **Horses per rider** in one class of a working event, such as reining or trail: four in Open, three in Youth or Amateur. Select and Amateur are counted together | SHW400.1 to SHW400.6 |

### Classes that cannot be combined: stops the entry

Counted at the same show ([question 2](#to-confirm-before-building)) unless the table says otherwise.

| Who | Cannot enter both | AQHA's number |
| --- | --- | --- |
| Rider | Walk-trot and the loping class of the same event | SHW755.2 |
| Rider | Small Fry and any loping class, on any day and under any association | SHW756.4 |
| Rider | Boxing or box drive and the matching working cow horse class, whatever the horse. AQHA's rule covers any show; GaitDesk sees only this one, and counts every day of it | SHW510.3, SHW519.1.3 |
| Rider on one horse | Two VRH subdivisions of one event: regular, limited or rookie | SHW560.1.1 to SHW567.3 |
| Horse | Western pleasure and ranch riding, walk-trot and VRH included | SHW406.1, SHW416.2, SHW755.2.1 |
| Horse | Western pleasure and working western rail | SHW425.2 |
| Horse | Trail and ranch trail, walk-trot and VRH included | SHW421.1, SHW421.2, SHW755.2.2 |
| Horse | Reining and VRH ranch reining | SHW481.1, SHW562.1 |
| Horse | Junior and two-year-old western pleasure | SHW406 |
| Horse | Age-group halter and performance halter, in one division | SHW365.7 |
| Horse | Hunter under saddle and working hunter under saddle, in one division | SHW606.2 |
| Horse | Two Open halter classes | SHW362.8 |
| Horse | Level 2 and Level 3 of one class | SHW112 |
| Horse | More than two youth or amateur splits of one event | SHW400.8 |

### Pointed out, never stopped

| What | AQHA's number |
| --- | --- |
| An AQHA membership, and a youth or amateur one for those classes. One can be bought at the show | SHW215.1, SHW245 |
| The horse's AQHA number, except a weanling's or in an EWD class | SHW112, SHW215.4, SHW215.5, SHW767.4 |
| The horse owned by the rider or their immediate family, in Youth and Amateur. Level 1 and Rookie are excused in the 2025 book | SHW220, SHW245.7, SHW252.2 |
| Working hunter under saddle needs an over-fence class at the same show | SHW606.1 |

**Left to the show office:** what only AQHA's records can say (points, performance halter qualification, whether somebody is truly an amateur), combining and splitting classes on the day, attire, equipment, judges and staffing, and the international-only longe line and in-hand trail.

## On Show Rules

- **A fourth tab, *Association Rules*,** on the organization's page and on each show's step.
- **The organization's page has the rules of the associations it checked on My Organizations** (`company_associations.associations_of`), and no others. With none checked it asks the question, as its Divisions & Events page does.
- **With more than one, the organizer picks an association at the top and sees its rules**, grouped as above. Each is a tick with the rule in a sentence, AQHA's number, and whether it stops an entry or points it out. *Turn on all* sits over the whole list and over each group.
- **A show's step lists the rules of the associations it runs under**, and no others. Until APHA's are written, it says: *GaitDesk has no APHA rules yet. APHA classes follow only your own rules.*
- **The tab names the book its rules come from**: *From AQHA's 2027 handbook, checked January 2027.*
- **Ticks are copied to a show when it is made**, for the associations it runs under. One added later brings its ticks, and one taken off takes them with it. Changing the organization's ticks changes no show that exists.
- **Only the tick is copied. The rule stays GaitDesk's**, so a correction, or a rule's new date, reaches every show that ticked it.

## At entry

- **Both entry doors check, and refuse as Horses & Riders does** (`HORSE_RIDER_RULE`). Online the entry is stopped. At the desk, *Enter anyway* takes it.
- **A refusal gives the association, its rule number and the reason**: *AQHA SHW112.6: Junior Western Pleasure is for horses 5 and under. Zippo is 7 this year.* Every rule the entry breaks is listed at once.
- **A class already ruled out is greyed beforehand**: for the rider's age as soon as the list opens, and for the horse's age, sex or other classes once the horse is picked.
- **What is only pointed out goes where a missing membership shows now** (`association_warnings`).
- **Entries already made are not checked again** when a rule is ticked or changes.

## Keeping the rules current

- **Rules are code, and ticks are data.** Each association has one file (`backend/association_rules/aqha.py`), which uses the reader of its class codes that Levels already has (`class_levels.READERS`). Each rule has its number, its dates, and tests taken from the handbook's own examples.
- **Each winter, before the new year's first show:**
  1. The owner downloads the new handbook, since aqha.com refuses automated downloads.
  2. It is compared with the last one, and every change that touches a rule here is listed.
  3. The owner approves the list, and the changes go out in a release, each from the date it takes effect.
  4. An admin uploads the new class list, as now.
- **AQHA also changes rules mid-year** (GEN123.1.2), as it did for horse ownership on June 1, 2026. Its announcements need watching as well as its book.
- **A new rule starts off, marked *New for 2028*, and a rule AQHA ends stops by itself on its date.** GaitDesk's old Solid Paint-Bred check ran until September 2026, though APHA had ended that rule on January 1, 2025.

## What happens to the work already done

- **The associations' own names and the Exhibitor Eligibility tab** (migration 245, built 2026-12-25, not released) need nothing here, and can be released first.
- **Rider Card Rules and Level Rules were scrapped** (the owner, 2026-12-29), unreleased, and their code and tables are gone. The Levels ticks [above](#aqhas-rules) are this plan's own, and would be built from nothing.
- **Small Fry asks for no level today, and should.** `class_levels.read_aqha` leaves those classes out as not leveled, but SHW756.1 asks for Level 1 eligibility. The code is already on `main` and can be fixed on its own.
- **Unchanged:** Horses & Riders, Rider Ages, Entry Requirements, and Judging & Results.

## Build order

0. **Before building:** the answers [above](#to-confirm-before-building). Step 3 also waits for AQHA's 2027 handbook, from the owner. Steps 1 and 2 do not.
1. **A show under more than one association**, all of [its section](#a-show-under-two-associations) but [the show bill](#reading-a-show-bill). [Most of it is built](#what-was-built): left are the days a number covers, and a fee and a standing that are one association's. A release of its own, and first because the rules read the show's list of associations and its show numbers. One migration (the next free number) adds the numbers' days and a fee's association, and copies what each show has. The old columns are kept in step for that release, and a later migration drops them.
2. **The show bill upload asks for the associations first.** Whose each class is, is built. Ahead of the rules, because a rule finds its classes by their codes and this is what puts a code on most of them. Tried against the AI service before anything else, because its header form has been refused for size before ([show-setup.md](show-setup.md#setting-a-show-up-from-its-show-bill)).
3. **AQHA's rules on Show Rules**, the organization's page and each show's copy, with tests.
4. **AQHA's rules at both entry doors**, and greyed in both class lists. Released together with step 3, along with the Terms, the FAQ and the docs named above.
5. **APHA's rules**, with a reader for its class codes and its rule on rider cards if [question 6](#to-confirm-before-building) says so. This needs APHA's current rule book from the owner.

## What this was read from

- **AQHA:** its [2025 handbook](https://wilson.tennessee.edu/wp-content/uploads/sites/83/2025/01/2025-AQHA-Rulebook.pdf), a report of its [rule changes for 2027](https://www.equinechronicle.com/?p=315858), and its 2027 class list. The 2027 handbook has not been read.
- **APHA:** its [2020 rule book](https://www.wittelsbuerger.de/showring/rulebooks/2020_Rulebook_Final_WEB.pdf) only. Its site refuses automated reading, so the wording quoted here may have changed.

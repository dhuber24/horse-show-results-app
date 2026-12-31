# Show Workflow

Shows move from setup to publication to scoring and results.

## Status Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: show created
    DRAFT --> PUBLISHED: manual publish
    PUBLISHED --> ACTIVE: date in range
    ACTIVE --> COMPLETED: manual transition

    DRAFT: setup only
    PUBLISHED: visible and planned
    ACTIVE: scorekeeping enabled
    COMPLETED: historical results
```

| Status | Meaning |
| --- | --- |
| `DRAFT` | Setup in progress; hidden from public/exhibitors |
| `PUBLISHED` | Visible and open for registration/planning |
| `ACTIVE` | Show is underway; scribes can enter placings |
| `COMPLETED` | Show has ended |

Manual status changes are guarded in `backend/routers/shows.py` and surfaced through `ShowStatusControl.tsx`:

- `PUBLISHED` requires venue + at least one class.
- `ACTIVE` requires today's date to be inside the show's date range.
- `COMPLETED` is an explicit transition after results are final.

Codex note: when changing show visibility, scribe access, or result entry behavior, check both the status guards in `backend/routers/shows.py` / `backend/routers/results.py` and the frontend controls that hide or disable actions by status.

## Show Setup Wizard

Show creation runs through an eleven-step wizard. Each step is a separate route, reachable from every other through the tab bar described below, and none of them blocks the rest — secretaries can come back later via the setup hub at `/admin/shows/[id]/setup`, which shows per-step completion derived from data presence (judges count, lodging-fee codes, class-fee units, whether the show has a division and an event, class count, sanctioning count, futurity count, how many scored classes carry a card, and whether the published show bill is a bill yet). A completed step's badge reads **Edit**, not "Done": the row is still a link, so the badge names what clicking it does.

**Leaving a step saves it.** Every step used to end in a Save button, and moving on without pressing it lost whatever had been typed — silently, because walking the wizard looks like progress rather than like discarding a form. `setup/_lib/StepAutosave.tsx` turns that round: a step's client registers a `flush`, and every control that leaves the step (the footer's Back / Next, and every tab) awaits it before navigating. Two rules keep it safe on forms that already had Save buttons — **a flush that throws stops the navigation**, because the step's error is on screen at that point and carrying somebody forward from a 422 is the loss this replaces; and **a flush must be a no-op when nothing is dirty**, because these fire on every press of every tab and an unconditional write would rewrite a step somebody only passed through. Lodging and Club Fees & Classes keep their Save buttons, which are now a second door onto the same function.

**Leaving any other way asks first.** A breadcrumb, the Navbar, a link in the page, or the browser's Back with unsaved work on the page opens a dialog — stay, leave without saving, or (where the step can save itself) save and leave — and a reload or a closed tab gets the browser's own prompt. **Every step saves itself on the way out** — Step 1's details, a judge picked or typed in, a futurity or side pot being created, Paperwork's requirements and a waiver being added, the Scoring step's bulk bar with a method chosen and Apply not pressed — and a save that fails stays on the step and scrolls its reason into view, since Next is at the foot of the page and the error at the head of the form. A new thing too incomplete to create (a judge missing a name, a futurity or pot with no name, a pot with no class, a fee with no amount) is not created on a guess: Next asks — stay, or leave without it. Step 1's staff section is the exception: an email typed there is an invitation or a grant of access, and Next does not send one. See "Every other way off a page" in [design/show-setup.md](design/show-setup.md).

**A show set up from its show bill carries notes** (migration 189): it is created as a draft filled in as far as the bill allows, and its office notes (Step 1) list what was read with a doubt, grouped by the step that edits it — nothing waits on an Accept, and publishing is not held. See [showbill-import.md](showbill-import.md).

The hub and every step page read those counts from one helper, `setup/_lib/fetchStepCounts.ts`, so the tab bar on a step page and the checklist on the hub cannot disagree about what is done.

### The Tab Bar, And What It Replaced

`_wizard/WizardStepper.tsx` renders the eleven steps as **tabs that wrap**, with **All steps** leading and pointing at the hub. It was a numbered rail — `1 ─ 2 ─ 3 …` on one `overflow-x-auto` line — and at nine steps with their labels that line is about 1,000px wide, so on every screen this app is used on, steps five onwards sat off the right-hand edge with nothing to say they existed. A manager who wanted Fees had to scroll a strip they had no reason to think scrolled, or go back to the hub. Wrapping puts every step one press from every other: two rows on a laptop, four on a phone. The wizard has an order; nobody walks it in order twice.

Three details are load-bearing:

- **It is navigation, not a tab widget.** Each tab is a route, so the markup is a `<nav>` of links with `aria-current="step"` on the one you are on — not `role="tablist"` / `role="tab"`, which would promise a screen reader a panel relationship that does not exist. The tab you are on is a `<span>` rather than a link: it goes nowhere, and a control that reloads the page you are already on would flush and discard for nothing.
- **Sticky only from `sm` up.** Pinned to the top of a phone, a four-row tab bar is half the viewport, which is the opposite of getting somebody to the work. The site header is static, so at desktop widths the bar pins to `top: 0` with nothing to collide with.
- **`stepName()` lives in `_wizard/steps.ts`, not beside the tab bar.** `StepLayout` is a server component and `WizardStepper` is a client one; exporting a plain helper from a `'use client'` module and calling it on the server is a *runtime* error ("Attempted to call stepName() from the server"), which neither `tsc` nor ESLint catches — the page renders an error boundary instead. Shared helpers between the two belong in the plain module.

The hub passes `current="hub"`, not `"basic"`: on the hub no step is open, and a tab bar that filled in Basics would tell somebody they are on a step they have not opened. `/admin/shows/new` passes `hubHref={null}` — the show does not exist yet, which is also why every step there is an unlinked preview.

### Skipping A Step

A step nobody is required to complete offers a **skip** at the *top*, above the form (`StepLayout`'s `skip` prop: a `label`, and a `note` where there is something to add). It used to sit at the bottom, as one more button in a footer row that already held Back, Setup hub and Next — so the manager who most needed it, the one this step is not their show's business at all, found out only after reading the whole screen for something to fill in. It goes where the Next link goes; what it adds is being told, on the step, that walking past is an answer rather than an omission they will be chased about.

Two rules decide where one appears:

- **Only while the step is empty.** A show that has set a futurity up is not skipping anything, and the control would be offering to walk past work already done. Each page passes `skip={…}` conditionally on its own count.
- **Lodging offers it beside its *Full show* stall period**, since every show has one until the step is skipped (2026-12-30). Skipping takes the period off, with the day its stalls open (`_no_boarding` in `routers/show_setup.py`), unless the show sells a stall already.
- **Only where leaving it empty is a supported answer.** Judges, Lodging, Futurities & Side Pots, Fees and Scoring have one. **Basics, Divisions, Events & Classes and the Show Bill do not** — a show with no classes is not a show (`PUBLISHED` requires one, and a class needs a division and an event), and telling somebody otherwise in a button is worse than silence. The Show Bill is last and has no next step to skip to. **Club Fees & Classes needs none**: a show with no club checked on Step 1 has it set aside on its own, reading *no club sanctions this show*.

The `label` names the *answer* ("Skip - no boarding offered at this show"), not the act of leaving: bare *Skip* reads as putting a job off rather than as recording that there is none. The `note` beside it, on the steps that have one, says what skipping costs, which is the half a manager cannot work out from the screen — that a per-judge fee quotes nothing until a panel exists, that an unmarked class scores the way it always did, that what a class costs is set on the class rather than here.

**A skip is recorded, and a skipped step folds away** (migration 154, `show_setup_skips`). Pressing it used to be a link to the next step and nothing more, so a show that runs no futurity carried that step — and its dashboard tile — at full size for the rest of its life, looking like work nobody had done. Now the answer is stored, and it counts only while the step is still empty: add something to a skipped step and it comes back on its own, with no undo to find. A skipped step collapses behind an *N skipped* toggle in the tab bar and to one dashed line on the hub, Back and Next walk past it, and standing on it says so and offers *Bring this step back*. **Futurities & Side Pots is two features on one step**, so each is also declined on its own inside it — a show may well run a futurity and no jackpot — and the step folds away only when both are. A declined feature greys out its tile on the show dashboard, with a link back to the step, rather than vanishing.

The footer is Back and Next alone now. Its **Setup hub** button went when the tab bar grew an **All steps** tab: same destination, same flush, and the footer is for walking the flow one step at a time. The last step, the Show Bill, reads **Done — see all steps →** and goes to the hub. **Nobody is sent to the hub before the steps have been walked** (the owner, 2026-12-30): creating a show goes to Step 2, Judges, and each step's Next to the one after it. It is there to open from the tab bar at any time. A show made from its show bill opens on Step 1, which has the reader's notes.

Eligible to start the wizard: `ADMIN`, `SHOW_MANAGER`, `SHOW_SECRETARY`. A new show runs under the organization New Show asks for before anything else (`shows.company_id`, migration 156; asked of everybody in more than one, and of an ADMIN, since 2026-12-28), and that company's managers and secretaries work it with no per-show row; only a show with no company gives its creator a `show_managers` / `show_secretaries` row. Step 1's staff section is where everything else happens — see `docs/auth.md`, *Who Works A Show From The Office*.

**Not every step lives under `/setup`, and not everything under `/setup` is a step.** Basics & Staff is `/admin/shows/[id]/edit`, Futurities & Side Pots is `/admin/shows/[id]/futurities` and Scoring is `/admin/shows/[id]/classes/judging`, because all three are deep-linked from elsewhere and were screens before the wizard reached them. `/admin/shows/[id]/classes/sanctioning` runs the other way — it is a redirect, not a step, and its screen is now part of the Club Fees & Classes step. A step is a position in a flow, not a folder; `StepLayout` is what makes a route a step, and it is the same component in all eleven. `/admin/shows/[id]/classes` was the Class Builder's own step until 2026-12-30, and opens the Classes tab of Divisions, Events & Classes now (`/setup/divisions-events?tab=classes`).

**The steps that need a class schedule come after the one that builds it.** Sanctioning was Step 3, before there were any classes — so two of its three questions could not be answered there and had been scattered: what a club charges per class sat in a box on the fees step, and which classes it approves sat on a screen hanging off the class list. Judge Cards was a notice at the top of the class wizard for the same reason. Both are now steps after Divisions, Events & Classes. The first of the three, which clubs, is Step 1's again since 2026-12-29: it needs no schedule, and the show's divisions, events and classes start from it. **Fees follows them for the same reason read the other way**: the fees step quotes what the clubs and the futurity charge, and narrows a fee to some classes, so it needs Club Fees & Classes, Futurities and the schedule to exist first. The order is Divisions, Events & Classes, Show Rules, Club Fees & Classes, Futurities, then Fees.

| Step | Route | What it does |
| --- | --- | --- |
| 1. Basics & Staff | `/admin/shows/new`, then `/admin/shows/[id]/edit` | **Which organization the show is for, asked first** (New Show only; the rest of the step waits for it, because the show starts with that organization's settings, rules and lists; rules in [companies](design/companies.md)). Then name, dates, venue; **What type of Breed/Club show is this?** (2026-12-29, migration 256): every breed association it runs under and every club that sanctions it, as many as apply, filled in from the organization's answers on My Organizations (or off the show bill) and changed for this show, which moves no class already on it. **One that is checked and is none of the organization's says so and asks** (2026-12-30): *Confirm and proceed* or *Cancel*, and the step saves nothing until it is answered. With no breed association checked it is an Open show. On an existing show each breed association checked has a box for its own show number and region, a line warns before a club's fee and approved classes go with it, and *+ Request a club that isn't listed* asks GaitDesk for one (`ShowAssociationsQuestion`); rules in [associations](design/associations.md#associations-and-the-ones-a-show-runs-under). Then **the show's rings and arenas** (*Rings & arenas*, `RingsSection`, migration 204): a ring added here at a show with a venue is kept with the venue, and the next show there starts with the venue's list, with *Use at this show* for any it does not run; **the two registration questions** every show answers (migration 159) — *the last day exhibitors can sign up online* and *until when exhibitors can enter and scratch their own classes* (until each class starts, until the show starts, or never — the show office makes every class change, `office_only`, migration 185), asked by `RegistrationQuestions` on both forms, required to create a show on the new-show form and to publish one everywhere, and what the step's tick waits on; and **everyone who works the show**. The company that runs it and its managers and secretaries come first (`ShowCompanyStaff`, `routers/show_company_staff.py`): the company's own staff list, so adding somebody there is a request an admin approves and removing somebody takes them off every show the company runs, with *Change organization* for its staff; a show with no company asks which company runs it. Beneath it, one card **from outside the company** lists everybody hired for this show alone, each with their role: managers and secretaries (`show_managers` / `show_secretaries`, picked from `GET /users/by-role`), scribes (`show_scribes`) and gate stewards (`show_gate_stewards`, picked from the company's crew, or anybody for an admin). *Pick existing* lists all four roles and adds to the table the account's role names; the managers and secretaries it offers are from the caller's own companies. ***Create new*** (`POST /user-invites`, `backend/account_setup.py`) takes a name and an email, as a scribe, gate steward or show secretary: that person has an account and is on the show at once, and an email asks them to confirm it and choose a password. New Show asks for a secretary the same way, under the organization's own, who are listed because they work every show it runs; rules in [auth.md](auth.md#accounts-the-show-office-makes). A show with no company titles the card *Show staff*. Then **Online payments** (`OnlinePaymentsCard.tsx`, on both forms; it was on Show Fees until 2026-12-30): the organization's payment settings, with a link that opens them in a new window, or *No credit cards accepted at this show*. Deciding who runs a show is part of setting it up, so there is no separate Show Staff screen; `/admin/shows/[id]/staff` redirects here. The show number and the region or zone (`show_breed_associations`, one of each for each breed association; `shows.show_number` and `shows.region`, migration 225, for an Open show) carry **no explanatory text** on the form: the people filling it in run shows and already know what their body's number and region are — not restated under the box. |
| 2. Judges | `/admin/shows/[id]/setup/judges` | Reuses `JudgesEditor` — **picks** judges from the `judges` registry (`GET /judges/`) and assigns them with `POST /shows/{id}/judges`. Name, contact details, and association cards are displayed read-only from the registry; show setup cannot edit them. A judge who isn't in the registry yet is added to it (`POST /judges/`) and assigned in one step. Offers **Skip — add judges later** while the panel is empty, whose note names the one thing that waits on it: a club or show fee priced per judge quotes nothing until there is a panel to multiply by. |
| 3. Lodging & Boarding | `/admin/shows/[id]/setup/lodging` | Opens on **Stalls & move-in**, with a *Full show* period from the day before the show to its last day unless the step was skipped (the owner, 2026-12-30), saved as the step is left — the stall periods, the only place move-in is set: each a name, a move-in and a move-out day with optional hours, and its own optional **Early Move-In Pass** (a tick box, a price per stall or per exhibitor, when pass holders move in from and, optionally, until — `show_fees.move_in_end_*`, migration 203 — and notes), the first period's move-in being when stalls open (`shows.stalls_open_*`, migrations 181 and 194–196), and each period's **stall prices** — a box, a tie and a tack stall, each priced on its own (blank for one it does not offer) with an optional early price until one reserve-by day — which exhibitors book by type at sign-up — and each period's own move-in notes for exhibitors — and **Maps**, a stall map and an RV / camping map uploaded as files (`show_documents` `STALL_MAP` / `RV_MAP`, migration 182) that save the moment one is chosen. Exhibitors read both on Show Details; move-in is also on the show bill and beside the arrival date at sign-up. Then the shavings slot (`show_fees` code `shavings`, plus a `shows.shavings_ban_outside` policy bool); **Camping / electrical hook-up**, a list of options the office names, each with its own price, charged per night, per day or once per spot, an optional early rate and notes — WSCA sells full-show, Wed–Fri and Fri–Mon electrical at three prices — the first coded `camping`, each further one `camping_<name>` (`lib/camping.ts`); and **Parking & permits**, a list the same shape — a parking permit, a side-by-side, an additional vehicle — priced per permit or per day, coded `permit_<name>` (`lib/permits.ts`), which exhibitors book under their own *Parking & permits* heading at sign-up. Both lists are `OptionListCard`. Each slot also takes an optional **early rate** — a cheaper amount plus a "reserve by" date and, optionally, an hour (`show_fees.early_amount_cents` / `early_deadline`, migration 092; `early_deadline_time`, migration 190 — printed as local time on the sign-up form and the show bill, while the rate still turns on the day). The camping slot is camping *and* the electrical hook-up, with a choice of how it is charged: per night, per day, or one price for the whole show (`per_night` / `per_day` / `per_show`, migrations 108 and 111). A free-text notes field carries "electric included" or similar. **Each slot is its own card under its own heading** — all three used to share one box, separated only by a small grey label above each unit picker, so a note or a minimum typed against one line read as though it applied to the line above it. An early-arrival or late-departure hook-up is another camping option; an early-arrival *stall* is the Early Move-In Pass; anything else goes on the full boarding fee schedule at `/admin/shows/[id]/fees/boarding`, which a slot links to when it is holding a unit these slots do not offer. Under the stall periods, **Exhibitors can form stalling groups** (`shows.stall_groups_enabled`, migration 216) and an optional **Exhibitors can change groups until** date (`shows.stall_groups_close_on`, no later than the show's last day; blank means until the show starts) — the office's only setup for groups; see [registration](design/registration.md). Keeps its Save button, and leaving the step presses it. Offers **Skip — nothing to book here** while no lodging fee exists: a day-haul show that sells no stalls, shavings or camping needs none of these, and the note says so as well as pointing out that what a *class* costs is set in the Classes tab. |
| 4. Divisions, Events & Classes | `/admin/shows/[id]/setup/divisions-events` | **The divisions, events and classes this show runs, in three tabs** (the owner, 2026-12-30: "combine that step with classes"), working as the same three tabs of the organization's own Divisions & Events page do. Divisions and Events start with the organization's defaults for this show, and Classes with its standard classes where the show is one day; a longer show opens on the list of them, to be added by day. A division or an event is added from the organization's names, from an association's, or typed. A class brings its division and event with it. **What a show has besides is the days a class is added to, who numbers the classes, and the order they run in.** Division ages are typed on the Divisions tab. Ticks once the show has a division, an event and a class; no skip. `/admin/shows/[id]/classes` opens the Classes tab. See *The Classes Tab* below and [design/show-setup.md](design/show-setup.md). |
| 5. Show Rules | `/admin/shows/[id]/setup/show-rules` | The rules GaitDesk applies at this show, starting as a copy of the organization's Show Rules, in three tabs: **Horses & Riders** (who a back number belongs to, one horse per class unless the show ticks classes, how many horses a rider and riders a horse may show, how many classes a horse goes in, and classes that conflict), **Entry Requirements** (the desk's membership and papers checks; per division a relationship to the owner and a signed statement) and **Judging & Results** (places required before a class is posted, ties must be broken). Anything left off is the show office's to manage — see [design/show-rules.md](design/show-rules.md). The old `setup/horses-riders` address redirects here. |
| 6. Club Fees & Classes | `/admin/shows/[id]/setup/sanctioning` | **What each club picked on Step 1 charges, and which classes it approves.** A section for each club: set what it charges **and how** — an amount plus a unit, per class entered / per exhibitor / per horse / per judge per horse / per judge per exhibitor (`show_sanctioning.fee_unit`, migration 133); tick the classes it approves. Each club's class list toggles between **All** and **Ticked**, the text filter narrowing whichever view is showing: ticking a 172-row schedule and checking the twenty-one rows you ticked are different jobs, and only the second can be read down against a paper show bill. Saves each changed club on its own (`PUT /shows/{id}/classes/sanctioning/{association_id}`: its fee, unit and classes together), and never the list of clubs, which is Step 1's. One Save for the step, and leaving the step saves it. Ticked once every club approves a class; set aside while the show has no club, and the page then links to Step 1. It was *Sanctioning* until 2026-12-29, and asked which clubs as well; before that it was Step 3, with its fee in a box on the fees step and its class designation on a screen hanging off the class list. A club that isn't listed is asked for on Step 1 (`POST /sanctioned-association-requests`), and an admin reviews it via `POST /sanctioned-association-requests/{id}/review`. |
| 7. Futurities & Side Pots | `/admin/shows/[id]/futurities` | Optional; most shows run neither, and each is declined on its own. Side pots are the same `SidePotsManager` the dashboard's Side Pots page runs on the day. **+ Add futurity** captures the whole published entry form — deadline (to the minute), late fee, office fee by membership, the entry categories and what qualifies for each, an optional club membership for sale, which classes belong to the programme, the award / rules / refund notices, and the release entrants sign. After the Classes tab on purpose: a futurity is defined by which classes belong to it, and there is nothing to pick from until the schedule exists. Route unchanged, so the dashboard tile still reaches it. Offers **Skip — no futurity at this show** while the show has none. |
| 8. Show Fees | `/admin/shows/[id]/setup/fees` | **After Club Fees & Classes and Futurities**, so it closes with an **Below items were already priced in previous steps.** panel (`setup/fees/EarlierFees.tsx`): each club's rate and unit with its approved-class count, and each futurity's categories, office fee and late fee — read-only, with a link back to the step that sets them, so this is the one screen showing the whole of what an exhibitor is billed. It has **two boxes, Class Fees and Other Fees** (the owner, 2026-12-30: the two before them "are redundant and should become one fee section"). **Class Fees** (`setup/fees/ClassFees.tsx`) is what each class costs and how that is charged: per entry, per exhibitor, per horse, or by the judge (`classes.entry_fee_unit`, migration 259), the units a club's fee has. A class is priced there and nowhere else: `/admin/shows/[id]/fees/entry` had the same prices on a page of its own, and goes here now. An **All Day fee** is under the classes, because it is charged instead of their fees. **Other Fees** (`components/ShowChargesEditor.tsx`) is the show's own charges besides, an office fee or an association's, for each exhibitor or horse, by the judge or not, and **none of them can be set per class**. **An association's fee counts that association's classes only** (*Charged for*, 2026-12-30): at a show for APHA and AQHA, an AQHA fee per horse is charged to the horses in AQHA's classes, and by the judge it counts AQHA's judges ([design/billing.md](design/billing.md#class-fees)). The panel of what earlier steps priced sits **below** the box of fees: it is reference, and when it opened the step it put a screen of figures the manager cannot edit here between them and the box they came to fill in. The step used to come before the Classes tab, when the class-scope picker on a fee was always empty for a show set up in order. There is no dedicated "Standard class fee" slot any more; a show that priced one keeps the row, now just an ordinary, renamable line in the list. **+ Add a fee** opens a blank row **above the list**, and the row it creates lands at the top too (`sort_order` below every existing row) — a new fee appearing at the foot of a dozen others is one nobody sees they just made. Every row carries a **Note for the show bill**, printed under that fee on the published bill: it is where a scope or an arithmetic the row cannot express itself gets written down. What a row actually charges ("$45 × 4 judges = $180 for each horse they enter") is the unit picker's tooltip, not a line of prose repeated under every fee. There are **no quick-add presets** any more — six pre-named chips (office fees split by horse and by judge, the assessment, an all-day pass, a jackpot) read as fees the show already had, and two were the same unit under two names. A side pot's buy-in is set on the side pot itself, over only the classes bundled into it — not here, where a *per class* row charges every entry. **A fee quoted per class can no longer be added** (*per class*, *per judge, per class*): it is the class's own fee that is set. A show that has one, off its bill or from before, has it listed in Class Fees under the classes, with *Choose which classes use the fee*, to change or remove; see "An Automatic Charge May Name Its Classes" below. Other Fees are priced per exhibitor, per horse, per judge per horse or per judge per exhibitor (migrations 112, 125), and show no class list. **Every one of these units leaves out the classes a club approves**, and the per-class ones skip futurity classes too; there is nothing to opt into or check. These automatic units are the only fee lines that actually bill, via `billing.charge_lines`; matched by *unit* rather than by code, because a manager names them, and charged to everyone who has entered a class rather than booked like a stall. The office charge is simply one of these rows (migration 132). **The unit vocabulary says "class", not "entry"**: `per_entry` renders as *per class* and `percent_of_entry` as *% of class fee* (`UNIT_LABEL` in `lib/fee-units.ts`) — a show fee is charged against a class, which is the word on every show bill, and "per entry" beside "per judge, per class" was two names for one thing. The column values are untouched. **Two things left this step**: the *Club Sanctioned Fees* box, to the step where the clubs' classes are designated (Club Fees & Classes); and the *Save & continue to Classes* button, which once the sanctioning amounts moved wrote nothing at all — every class fee above it already saves a row at a time — so it was a Save button that saved nothing beside a Next link that goes to the same place. A **futurity slot used to sit here and does not any more** (migration 107): one amount cannot say that the same class costs $75, $100 or $150 depending on the entrant's category. What stays is one line saying where sanctioning and futurities live, and the offer to delete a leftover `futurity` fee row, which is a `show_fees` row on this show and so is genuinely this step's business — a show carrying both bills its futurity entrants twice. Offers **Skip — no show fees** while the box is empty. *Per class* charges once per class entered in its ticked classes, on top of any price on the class row itself, which is why one is not offered; *per class, per horse* is withdrawn, because two horses in one class are already two entries. |
| 9. Scoring | `/admin/shows/[id]/classes/judging` | The show's **high-point chart** (a template, or Custom, kept as the show's own — migration 153; *No high point at this show* greys out the dashboard tile), then **how every class is placed** — Placing, Scored / Numeric, Equitation / Pattern or Timed (`classes.card_type`, migration 155), set a ticked list at a time, each class defaulting to the card its discipline implies — and, for a scored or equitation card, which sheet the scribe marks: which card each scored class is marked on (`classes.judging_system_id`, migration 122), and what each card asks the judge for. A step rather than a notice at the top of the Classes tab: it is a per-class designation made once the schedule exists, exactly like club sanctioning and a futurity's class list, and this screen is the only place the card shapes are explained — which a secretary choosing between three of them needs in front of them. Only `pattern` and `time` classes appear; a rail class is placed, not scored. Each pick saves immediately, so there is nothing for the step's autosave to flush. Offers **Skip — score by total**, because leaving a class unset is a supported answer: it then scores exactly as it did before cards existed. Route unchanged, the same way Step 1 stays on `/edit`. |
| 10. Paperwork | `/admin/shows/[id]/setup/paperwork` | The health papers a horse arrives with, what the desk checks, and the waivers an exhibitor signs — see *Paperwork Requirements Have Two Doors* below. |
| 11. Show Bill | `/admin/shows/[id]/setup/showbill` | Which show bill exhibitors see. **Showbill generated by GaitDesk** is the default — drawn from the judges, classes, fees and policies the steps before it set, so it updates itself when any of them change — and carries **Preview the show bill as exhibitors will see it** beside it. **Our own show bill, uploaded** publishes a PDF or image the show supplies instead (migration 127), with an **Upload** (or **Replace**) button beside it and, once a file is on record, one line under the option giving its name, size, upload date, whether it is published, and View / Remove. That replaced a whole section below the choice — a heading, a paragraph of accepted formats (now the button's tooltip), a file input and a file card — for what is one button and one line. Uploading and publishing are still two separate presses: a manager comparing their club's PDF against the generated bill can put it on file and look at it without every exhibitor's Show Bill button changing underneath them. The radio for the uploaded bill is disabled until a file exists (`PUT /shows/{id}/showbill-source` 422s the same case anyway), and removing the file puts the show back on the generated bill in the same transaction. Last in the flow because the show bill is what every step before it adds up to. |

Sanctioning clubs are distinct from the breed associations a show runs under — see `docs/database.md`. Both are picked on Step 1, as many as apply, when the show is created, and can be changed on Basics & Staff. Every one of both is asked for: a rider's membership and a horse's papers with each. A division, an event and a class are each one of theirs, or open ([whose a class is](design/associations.md#whose-a-class-is)), and that decides the judges a per-judge fee counts and whose file and numbers a class is in on the reports. Only the breed associations (`show_breed_associations`, none for an Open show; migration 256) put a code on a class. Sanctioning is a per-show overlay that adds points eligibility (and an optional fee) without changing what the show runs under.

**Each setup step highlights what is different from the organization's settings**, with the organization's own under it, whether the show bill said it or the office changed it ([show-setup](design/show-setup.md#what-differs-from-the-organizations-settings)).

That fee is charged **only on the classes the club actually approves** (`class_sanctioning`, migration 113). Its rate and its class list are set together on the Club Fees & Classes step, for each club checked on Step 1, because none of the three charges anybody on its own: a $3 per-class fee against zero approved classes is indistinguishable from a working sanction, and that used to be invisible across three screens. Each club's row states the arithmetic as it is set ("$3.00 × 21 approved classes = $63.00 on an entry in every one", or "$45.00 × 4 judges = $180.00 for each horse they enter in its 21 approved classes") and says outright when it has no fee set. A dual-sanctioned class carries both clubs' fees.

**The rate has a unit** (migration 133), chosen from the same list the Fees step offers on the show's own class fees: per class entered (`per_entry`, the default and what every club charged before this), per exhibitor, per horse, or either of the last two multiplied by the judge panel. `per_judge_per_entry` is not on the list — that is the breed body's own per-entry assessment and lives in the show's fee catalog. Whichever is picked, the count is taken over that club's approved classes only: a `per_horse` club charges for the horses that entered *its* classes, and an exhibitor who entered none of them owes it nothing. The two units that multiply by the panel need judges assigned, and the step says so outright when there are none rather than letting a manager discover it on somebody's bill. On the bill itself, a `per_entry` club's money rides on each class line as it always has, and the others appear as their own itemised line with the arithmetic spelled out.

### The Show Bill: Generated Or Uploaded

The app has always drawn the show bill from the show's own records —
`/shows/[id]/showbill` — and that remains the default and the recommendation. A generated bill cannot fall
out of date with the schedule it describes: a secretary who adds a class or
moves a fee has already updated it.

The Show Bill step adds the other option (migration 127). The reason is not laziness on the
show's part. A club's show bill is usually a designed document — sponsor logos,
the club's own wording, the entry blank on the back, an award list this app has
no table for — laid out and sent to the printer well before anything is keyed in
here. Refusing the upload never made those shows use the generated bill; it made
them e-mail a PDF this app never saw.

Three rules keep the hazard visible rather than dismissing it:

- **The choice and the file are two separate facts.** `shows.showbill_source`
  may only read `uploaded` while a `SHOWBILL` row exists in `show_documents`.
  `PUT /shows/{id}/showbill-source` 422s the mismatch and
  `DELETE /shows/{id}/showbill-document` resets the column in the same
  transaction — "delete the file, then remember to change the setting" is not a
  sequence to hand somebody mid-setup. Readers still resolve rather than trust:
  `GET` returns `effective_source` beside `source` and every renderer uses the
  former, because the one thing a show bill must never be is blank.
- **An uploaded bill hides nothing.** The show bill page prints the generated
  document beneath the upload, under its own heading. (Show Details did this
  while it carried the bill inline; the bill came off Details and the rule came
  with it.) That document is drawn
  from the fee list `GET /shows/{id}/fees/public` charges from, so hiding it
  behind an uploaded PDF would leave an exhibitor with no way to check what they
  will actually be billed. A show chooses what the *button* shows; it does not
  get to make the live schedule unreachable.
- **There is no staleness check, and faking one would be worse than none.**
  Saying "this PDF predates the current schedule" needs the upload date compared
  against the last change to `classes`, `show_fees` and `show_judges`, and none
  of the three carries an `updated_at`. `UploadedShowbill` stamps the upload date
  on the page instead, says in as many words that classes and fees may have
  changed, and links out to the live schedule.

Roles: the same show-office tier as the rest of setup — `ADMIN`, or the
`SHOW_SECRETARY` / `SHOW_MANAGER` assigned to that show. Reading the bill and
downloading the file are **public**, like the generated bill and like
`/shows/[id]/schedule`: a show bill is the prize list a stranger reads to decide
whether to enter.

### Paperwork Requirements Have Two Doors

Which health documents a show requires (`shows.requires_coggins` / `requires_health_certificate` + window / `requires_vaccination` + window + notes, migration 097) and the waivers exhibitors sign (`show_waivers`, migration 099) are set in **two places that render the same screen**: the **Paperwork** setup step at `/admin/shows/[id]/setup/paperwork`, and `/admin/shows/[id]/desk/paperwork`, reached from a button on the registration desk.

Both were right at different moments, which is why there are two. The **first** answer is given while the show is being built — a manager setting a show up is asking "what do I require of an exhibitor?" right then, and for a while the wizard did not ask, so the only screen that did was one they had no reason to open yet. Every answer **after** that comes from the registration side, which is where a wrong one is discovered: the checklist asking for a document this show does not want, or not asking for one it does. Putting the switch beside the checklist means the person who notices can fix it without walking back through setup.

What there is exactly one of is the implementation — `PaperworkClient`, `PATCH /shows/{id}` and `/shows/{id}/waivers`. The step sits **before the Show Bill** because the bill prints these requirements, the same ordering rule that puts Club Fees & Classes and Futurities before Fees, and it ticks done unconditionally because every show requires a Coggins from the moment it is created.

Coggins defaults on; CVI and vaccinations are opt-in, because they follow from state lines and venue rules rather than from the breed association. Waiver text is free-form — it comes from the venue's insurer or the fair board, and this app has no business supplying it.

Once something is required the step asks a second question: **must the exhibitor produce the original at the counter?** (`shows.requires_physical_document_check`, migration 138). Which papers a show requires and whether it wants to see them are different questions, and the desk had been answering the second one for itself — every required document produced an inspection sign-off counted as outstanding, whether or not that show ever meant to look at paper. It defaults true, which is what every show already did. Unticked, the health rows are still listed and still signable — the office may record a paper it is handed, and that still clears the flag — they simply stop counting as paperwork the desk owes, and the desk prints a line saying so where the rows are.

That question now sits on its own card, **Checked at the registration desk**, with the other three things the desk signs off on: **membership cards**, **horse registration papers** and the **horse's age** (`shows.requires_membership_card_check`, `requires_horse_age_check`, `requires_registration_papers_check`, migration 160). Plenty of shows never look at registration papers during class registration, and every one of them was handed a red row per horse per association. Each is ticked by default, which is what every show did before. Untick one and it comes off the desk entirely — no row on any exhibitor's panel and nothing in the outstanding count — and a sign-off already recorded comes back if it is ticked again. The health originals are the exception that keeps its rows, for the reason above.

The card's last box, **Horse and Exhibitor Class Eligibility** (`shows.requires_class_eligibility_check`, migration 252), is the one that starts unticked: no show did it before. Ticked, the office confirms at the desk that each exhibitor and their horse are eligible for the classes they entered. The office decides that, and an entry is never refused over it. An organization sets what its new shows start with under Show Settings, as it does for the others.

Every waiver added here is **required**. The form used to offer the choice, and an optional waiver is a row nobody chases and nobody can tell from one somebody forgot to chase; a show that only wants something read publishes it on the show bill. `show_waivers.is_required` stays, because rows filed before this and a futurity's own release may still be optional, and the list marks those.

## Class Setup Origins

The old per-show Standard Library matrix picker (`MatrixSetupClient`, `POST /shows/{show_id}/setup/apply`) was removed when the wizard shipped. Per-show divisions, sections, division-section memberships, and classes are now created on the Divisions, Events & Classes setup step (`/admin/shows/[id]/setup/divisions-events`). The Schedule Builder and the Standard Library quick-start that followed the matrix picker are gone too. The `standard_*` tables stay, and `POST /shows/{id}/classes/from-library` and `/bulk` still answer, but no screen calls them.

## Show Status Lifecycle

1. Wizard creates the show in `DRAFT`.
2. Status moves to `PUBLISHED` once the show has a venue and at least one class (guarded in `backend/routers/shows.py`).
3. `PUBLISHED → ACTIVE` happens when today's date is in range.
4. `ACTIVE → COMPLETED` is an explicit transition after results are final.

## Rings, Divisions, and Sections Setup

- A **Ring** is a physical arena. Rings are managed inline on the Classes / Schedule Builder pages.
- A **Division** is a discipline (Halter, Western Pleasure, Trail, Barrels). Each division carries a `default_score_type` (`placement` / `pattern` / `time`) that newly-created classes inherit.
- A **Section** is an age or skill bracket (10 & Under, 11-13, Walk-Trot, Amateur). Sections live independently in `sections` but are scoped to one or more divisions via the `division_sections` join (migration 061).
- Class records require **both** `division_id` and `section_id` (migration 061) and the `(division_id, section_id)` pair must be a row in `division_sections` — enforced by a composite FK. The class create/edit forms gate the section dropdown on the chosen division and only show sections that belong to it. The Classes page (`/admin/shows/[id]/classes`) redirects until at least one ring and one division exist.
- Rings, divisions, and sections cannot be deleted while any class still references them (the API returns 409 and the UI disables the delete button accordingly). Removing a division from a section that still has classes pairing them also returns 409.
- **An entry's division is its class's** (migration 225); nothing is picked per entry. APHA's Open / Amateur / Youth splits were filed per entry in `entries.apha_division`, which migration 226 dropped. Sections are about age/skill brackets at the class level, not entry-level eligibility.

## The Classes Tab

`ShowClassesEditor`, the third tab of Divisions, Events & Classes (`/admin/shows/[id]/setup/divisions-events?tab=classes`, every show, Open or breed). It is the organization's own Classes tab (`CompanyClassesEditor`) with a schedule under it, and shares its pieces in `components/show-rules/`. The Class Builder, a step of its own, went on 2026-12-30: "I want the merged section to behave like what was built in the global settings".

**Three things are a show's own**, kept from the Class Builder by name: the days, the numbering and the running order.

### Adding a class

- **There are three ways, in this order** (`AddClasses`): *Add your organization's classes*, *Add APHA classes* for each association the show runs under, and *Add your own class*. Each is folded until opened. The first one with something to offer starts open while the show has no classes.
- **A + puts a class on the schedule and saves on the press.** The class leaves the list, and is back on it when it is removed.
- **A class brings its division and its event**, if the show has not got them, with the organization's rules for each (`_add_new` in `routers/classes.py`). What came along is said under the list.
- **A class goes on every day ticked in *Add classes to*** (`DayBoxes`), the first day to begin with. A show of one day is asked nothing.
- **A class on another day is listed again on request**, with *Also list the classes already on another day, to run them again*.
- **Add your own class takes a division, an event, a class name and *Must qualify*** (`OwnClassForm`, `POST /shows/{id}/classes/custom`), for the class on nobody's list.
  - A division or an event the show has is offered as it is typed, and is that one. Any other is added to its tab.
  - The name follows the two until somebody types one.
  - It is an open class unless the division and the event are both one association's here. *Association* changes it.
  - *Must qualify* ticks itself for a name like *Grand & Reserve*, until somebody answers.
  - A class to qualify for goes straight after the last class that day in the same division and event, where a Grand & Reserve class is called back from. Any other goes at the end of its day.
- **One class of a name per day, and the same name on as many days as it runs.** An add that a day would refuse says which class and which day, and every endpoint that adds, renames or moves a class refuses it (409). It goes by the name, not the division and event, so "Grand & Reserve Amateur Mares" and "…Geldings" can share a day.

### Numbering

- ***Class numbers* is a choice of two** (`ClassNumbering`): *System-generated class numbers*, or *Assign class numbers manually*. It is `shows.class_numbers_as_printed` (migration 191). A show read off its bill starts on the second, with the bill's.
- **System-generated numbers run 1 to N down the schedule** (`_renumber_classes`), again after every class added, moved or removed. A class to qualify for has none and is skipped, as a show bill does.
- **With manual numbers each row's number is a box**, blank for none. Two classes cannot share one, a drag moves a class and not its number, and a class added later takes the next whole number after the highest.
- **Going back to system-generated asks first** where any number would change, since the typed ones are lost.

### The schedule

- **It is the organization's table of classes, a day at a time** (`ClassSchedule`, `ClassRow`): number, association, code, class, division and event, then *Rename*, *Remove* and *More*. Each day's heading has its count, and how it splits over the rings.
- **A class is dragged into order within its day.** The whole row is the handle (tap and hold on a phone), and the ⠿ is the cue. The library starts no drag from a box or a button. Moving a class to another day is not a drag: tick it and pick *Move to day*.
- **Nothing drags while the list is narrowed**, and a line says so: a place among some of the classes is not a place among all of them.
- ***More* has what is seldom changed** (`ClassMore`): whose the class is and its code there, its ring where the show has two or more, how many ride it as a team, and *Must qualify*.
- ***Remove* works on the press, as on the organization's page**, unless something would go with the class. Then it asks, naming it: its entries, placings, fee, judging card or pattern.
- **The list narrows by division, by event, by association and by a search** over the name, number, code, day and ring, once it has more than ten classes.
- **Ticked classes are changed together**, asked about in place: *Repeat on day*, *Move to day*, *Move to ring*, *Riders*, *Association* and *Remove*, and *Export* for a file of them. *Remove* is off while one has entries, and says how many.
- **Repeat on day runs the ticked classes again on another of the show's days** (`POST /shows/{id}/classes/repeat`).
  - Each is a class of its own, with its own number, entries and placings.
  - It takes the price and how it is charged, the ring, the card, the code, the clubs that approve it, and any of the show's charges limited to it (`REPEATED`).
  - It does not take the pattern, or a place in a futurity or a side pot.
  - One whose name that day has already is left out, and named.

### What Step 1 can leave behind

`ClassWarnings`, at the top of the tab, each with the control that settles it.

- **Classes on a day the show no longer runs.** Moving a show's dates moves no class, and each is refused every other change until it is on one of the show's days. A day's are moved together, to the day picked. Nothing moves on its own: a shortened show has no honest guess at where a class belongs.
- **Classes of an association the show no longer runs under.** They keep its divisions, events and codes until somebody says whose they are.

## The Registration Desk

`/admin/shows/[id]/desk` is where the show office works on an exhibitor. Back numbers, class entries, and paperwork check-in were three screens (`/entries`, `/back-numbers`, `/check-in`) and are one conversation at the counter — somebody walks up, gets a number, says what they are riding and on what, and hands over their papers. Splitting that across three pages meant finding the same person three times, and no page could tell you what was still outstanding on the other two. All three routes now redirect here.

- **Two views, one screen.** *By exhibitor* is the desk flow: a searchable roster on the left with filter chips (no back number, paperwork to check — health problems included, unsigned releases, no classes yet), and the selected person's whole standing on the right. **The roster lists people, not exhibitor records**: a back number lives on the exhibitor record, one per show, so somebody on the desk twice with two numbers is two records sharing a name — usually one left behind when an old account was deleted. `DeskClient` groups by normalised name, the row shows every number (`#24 · #6`), and the panel stacks each record's own panel under a note saying they are separate records. Grouped for display only, never merged — a name is not proof of identity — so the office judges, and removes the one that should not be there or asks GaitDesk to join the two. *By class* is the program listing — who is entered in what, grouped by show day, with owner/sire/dam. Clicking a name there jumps back to that person's panel. An open class takes entries (**+ Add an exhibitor to this class**, whose exhibitor and horse boxes are searched by name, back number or both — `SearchPicker`; the panel's horse box is the same) and gives them up: **Remove** on a row asks first — naming any side pot buy-in or futurity enrollment the scratch also releases — then scratches it exactly as the panel's Remove does.
- **Entries can be added from either view**, because filling a class is its own job — a secretary working down a short class calling for more riders is thinking about the class, not about each rider's account. `AddEntryForm` is one component with one side pinned: pass the exhibitor and it offers a horse, then a checklist of the classes that horse can still enter — several entered in one press, one request per class, stopping at the first refusal with the rest left ticked — and pass the class and it offers an exhibitor picker. Writing it twice would have meant two copies of the division's statement and the horse lookup. **It asks for the classes and a horse, and only a signed statement besides**: what each class's division asks of an entry (its Show Rules Entry Requirements) rides on the desk's class payload (`requirements`) and is stated under the picker, a statement is a tickbox carrying the division's own words, and the relationship to the owner is derived from ownership or the horse link — `POST .../entries` fills it from the same sources, so there is nothing a picker could add but a wrong answer. An expanded class shows the form behind a **+ Add an exhibitor to this class** toggle (one open at a time — with *Expand all* on a 21-class show a form per class is a wall of dropdowns), and it stays open after each save so a queue of riders goes in one after another. Closed classes offer a note instead of the form.
- **The pickers filter to what the backend would accept.** A horse can only be in a class once (`entries_class_horse_uniq`), and only `pattern` classes let one exhibitor ride several — so already-entered horses drop out of the horse list, and already-entered exhibitors drop out of the exhibitor list unless the class is `pattern`. The backend still enforces both; this is the friendlier half.
- **A class in a side pot asks for the buy-in in the same press, and that one is required.** The pot bundles the class, so entering it *is* buying in — see *A Side Pot's Classes Come With The Buy-In* below. The form lists the covering pots with their buy-ins, ticks the one where there is only one (nothing to decide), and disables Enter class until a pot is ticked when there are several. A pot the exhibitor is already in is listed ticked and disabled, which is the answer to "why is this class not asking me for another $50". `side_pot_ids` goes on the entry request so the buy-in and the class commit together.
- **One money line per exhibitor, not two.** Billed, paid, and owing sit on the panel's summary row with a *Record a payment* link straight through to that exhibitor's own account — `/financials/exhibitors?exhibitor=<id>`, which opens their row, switches the filter off *Owing* so a settled account is still shown, and scrolls to it. That row carries a **← {name}'s registration** link back to `/admin/shows/[id]/desk?exhibitor=<id>`, which reopens their panel here: taking money and fixing what it is for are one conversation at the counter, and before this each hop meant finding the same person in a second roster. A second Account block lower down the panel restated the same three figures from the same `build_account` call — two places to read one number, and the reason to scroll for it was a link that belongs next to the figures anyway. The caveat it carried, that side pot buy-ins are not part of that balance, now rides on the side pot count in the same summary row — the Side pots section that held it for a while has gone (below).
- **There is no Side pots section on the panel.** It listed every pot with an *Add to pot* / *In the pot* toggle, and that stopped making sense the moment entering a class an open pot bundles became the buy-in (*A Side Pot's Classes Come With The Buy-In*): the toggle was a second route to what the entry form now does as part of the entry, and the more misleading one, since it could put somebody in a pot whose classes they had never entered. What remains is the count on the summary row, whose `title` names the pots, plus a buy-in line per pot in the Classes section — the money the removed section used to print, now quoted off the bill that charges it (*The Buy-In Is On The Bill*, below) rather than summed in the browser. Adding or removing a buy-in on its own is the pot's own **Side Pot Entries** screen, where the pot is the subject. The desk *payload* is unchanged and must stay so: `side_pots` (with `class_ids`) and each exhibitor's `side_pot_ids` are what the entry form reads to know which classes oblige a buy-in and which pots they are already in. Scratching the last class an exhibitor holds in a pot **releases the buy-in** at both deletion doors (*Scratching Gives The Buy-In Back*, below), so the section's one remaining job — undoing a buy-in whose classes are gone — is done by the scratch itself.
- **The paperwork warnings are jump links, not counts.** *3 paperwork checks outstanding* opens the Paperwork section and scrolls to the first check still owed, naming it in the tooltip; each health line (*Smokin Hot Roxy: No Coggins on file*) goes to that horse's own row, because "no Coggins on file" across three horses is three different pieces of work. The target is ringed for two seconds — on a laptop at the counter, unfolding a long section is not the same as showing somebody the row. Anchors are derived from the check's subject, not its position, since the desk reloads after every save.
- **No show-wide money figure at the top.** The header counts registration work — exhibitors, entries, missing back numbers, paperwork outstanding. What one exhibitor owes stays on their panel, since they may be paying it at this counter; "the show is owed $6,049" is a Financials question and is not part of registering anybody.
- **One read.** `GET /shows/{id}/desk` ([backend/routers/show_desk.py](../backend/routers/show_desk.py)) returns the roster, the class schedule, the side pots, and every exhibitor's entries, pot memberships, paperwork checks, and balance. Clicking down a roster must not fire five requests per exhibitor on venue wifi.
- **The desk computes nothing of its own.** Money comes from `_load_financials` → `billing.build_account`, so the running total read out at the desk is the same number the exhibitor sees on My Shows. Paperwork comes from `build_verification_checklist` in [backend/routers/show_office.py](../backend/routers/show_office.py), so "verified" / "changed since sign-off" / "nothing on file" has one definition. Adding a figure to this screen means calling the thing that already owns it.
- **Nothing on the screen mutates through a desk endpoint.** Every button posts to the endpoint that already owned that job — `POST .../classes/{id}/entries`, `PATCH .../back-numbers`, `POST .../side-pots/{id}/entries`, `POST .../verifications` — so association validation, back-number uniqueness, the closed-class rule, and the settled-pot lock all still apply. A save then re-reads `/desk`.
- **The desk adds nobody from a list.** Anybody with an account registers for the show themselves, and anybody else is typed in, which stays with this show (see "Whose details an office may see" in [design/companies.md](design/companies.md)).
- **`POST /shows/{id}/desk/exhibitors` is the one exception**, and it only creates the roster row those endpoints assume. A back number lives on `show_entries` and a side pot entry points at it, so before this the desk could not give a walk-up a number or put them in a pot without first inventing a class entry for them. `registered_at` stays NULL — this is the shell row, not a sign-up, and the exhibitor still has to sign up before they can self-register for classes. Idempotent. Only an admin brings somebody new this way; from a show office it takes only people already at the show. `DELETE /shows/{id}/desk/exhibitors/{id}` (**Remove from this show**) takes a registration off the show however it got there — a self-registration included — along with every class entry, reservation, futurity enrollment and side pot buy-in it booked; see *Cancelling A Registration*.
- **`POST /shows/{id}/desk/exhibitors/new` creates the exhibitor record itself** (migration 140), for somebody who hasn't registered with an account. A first and last name is the whole requirement, because that is what is on the paper entry blank being handed across; email and phone are optional, and **no `users` row is created** — a login belongs to the person who will sign in to it, and inventing an address and a password for somebody who has not asked is not the office's business. `created_by_user_id` records the staff member who typed it in, which is what tells this record apart from the accountless seed data the name pickers exclude. **Deliberately not idempotent**, unlike adding an existing exhibitor: two people at one show really can be called Sarah Johnson. **An email is asked about first**, because an address is the person where a name is not: one already on a record the desk can read at this show — the account's sign-in address or an address an office wrote down (`exhibitor_merge.records_with_email`) — is a `409 EMAIL_ON_FILE` naming each record, whether it has an account and whether it is already on this show with its number, and the form offers to **Open** it instead (an admin, who reads everybody, may get **Add to this show**). `acknowledge_email_on_file` creates anyway once staff say it is somebody else, since a youth entered under a parent's address is ordinary. The add form's name search finds people **already on this show** (*on this show, #6*, opening their panel): leaving them out read "Nobody on file matches that name" directly above *+ Create “Dan Huber”*, which is how the office made a second record of somebody already entered. The horse is a separate press against `POST /shows/{id}/exhibitors/{id}/horses`, offered once the person exists, because most walk-ups already have theirs on file. Nothing tells the office that another show has somebody like them.
- **Two records of one person are joined by a GaitDesk admin, never by a show office** (2026-12-14) — `POST /shows/{id}/desk/exhibitors/{id}/merge`, over `backend/exhibitor_merge.py`, the same implementation the registry's `POST /exhibitors/{id}/merge` uses. An admin working a show's desk sees the control there. At least one of the two must be on this show's roster, and the record in the path is the one that survives. **Two records that both hold accounts are refused at the desk** (`TWO_ACCOUNTS`) and joined in the registry instead. `merge_candidates` ranks suggestions and says why: a matching email the office wrote down is the best reason this app can offer, a shared name is no evidence at all, and both are only ever a reason to ask.
- **Access is the show-office tier** — ADMIN, or the SHOW_SECRETARY / SHOW_MANAGER assigned to that show. `SCRIBE` and `GATE_STEWARD` are excluded, as on Financials: the desk carries every exhibitor's balance.
- An exhibitor's classes are listed in the order the show runs them, not by `class_number` — that column is text, so sorting on it puts class 10 ahead of class 3.

## Entries And Back Numbers

- `entries` represent a class-level exhibitor/horse registration.
- **A show numbers its exhibitors, its horses, or each exhibitor on each horse** (`shows.back_number_per`, migrations 161 and 178, asked on the Horses & Riders tab of Show Rules — the organization's default, then each show's own). Numbering horses puts a box beside each of the exhibitor's horses on the desk panel instead of one in its header, gives each horse the lowest free number when it is first entered, and lets the exhibitor ask for a number per horse on the class registration screen. A horse shown by two exhibitors has one number. Numbering pairs works the same way on every screen, except that the number is the exhibitor's own on that horse: a horse shown by two exhibitors has two. Every exhibitor-level screen lists all of somebody's numbers (`#112, #113`).
- **`show_entries.back_number` is where an exhibitor's back number lives** — one per exhibitor per show, written by the back-number screen and protected by a unique constraint. At a show that numbers horses it is `show_horse_numbers` instead, and at one that numbers pairs `show_pair_numbers`. `entries.back_number` is an older per-entry column that **nothing writes any more**; it survives only so existing rows and the entry create/update payloads keep working, and it is NULL on every entry created since assignment moved to `show_entries`.
- **The exhibitor may ask for a number, and gets it when it is free** (`show_entries.preferred_back_number`, migration 104). `PUT /shows/{id}/register/back-number` is on the class registration screen: enter a number, and if nothing else at that show holds it, it is issued on the spot. "Can I have 42 again?" is one of the commonest questions a show office fields before a show — it was answered by email and keyed in by hand. This grants rather than queues, because a number nobody else wants is not a decision anyone needs to make; a request that still leaves the exhibitor waiting on a secretary is the old workflow with an extra table. A taken number returns `409 BACK_NUMBER_TAKEN` naming it, so they pick another while they are still on the screen. Only while the show is `PUBLISHED`; once it is `ACTIVE` the numbers are printed and on backs.
- **`preferred_back_number` is what was asked for; `back_number` is what was issued.** They agree in the ordinary case and diverge when the office renumbers, which is the whole reason they are two columns — the desk shows "asked for 42" under the field so staff see it before the exhibitor raises it at the counter. Clearing the request drops the wish and never the number already issued.
- **`POST /shows/{id}/back-numbers/auto-assign` honours requests**, claiming those numbers first and filling everyone else from the lowest number still free. Numbering straight through 1..N would undo every request in one click, and the office would find out at the desk from the exhibitor. It also reserves numbers held by roster rows outside the run, and nulls the target set before refilling it — Postgres checks `UNIQUE (show_id, back_number)` per statement, so reassigning in place can raise on a halfway state where two rows have swapped.
- **Never render `Entry.back_number` directly.** Resolve it — prefer the show-level number (the exhibitor's, the horse's where the show numbers horses, or the exhibitor's on that horse where it numbers pairs), fall back to the legacy column — via `back_numbers_for_show()` / `resolve_back_number()` in [backend/backnumbers.py](../backend/backnumbers.py). Reading the entry column straight through fails silently: no error, just a column of dashes where the numbers should be. That bug shipped on the public class page, the scribe form, the admin entry list, and the gate screen at once, because each read path had made the same assumption independently. `GET /shows/{id}/classes/{classId}/entries/` and the gate endpoints now resolve it server-side, so their consumers get the real number without doing anything.
- The public class page must not overlay back numbers from `/shows/{id}/back-numbers/` — that endpoint is staff-only (`_assert_show_access`) and returns 422 to the unauthenticated spectator pages. It is for the admin back-number screen.
- A class with `status = "CLOSED"` rejects new entries at the backend (`backend/routers/entries.py::create_entry`); the EditClassCard status toggle is how secretaries close a class.
- **No association's entry rules run** (2026-12-14): the APHA and AQHA checks in `backend/rules` went with migration 225's release. An entry is checked against the show's own Show Rules — Horses & Riders refuses, a division's Entry Requirements flag — see [design/show-rules.md](design/show-rules.md).

## Paperwork Check-In

What a show secretary physically picks up and reads at the counter. The office records each inspection in the **Paperwork** section of each exhibitor's panel on [the registration desk](#the-registration-desk), plus *Paperwork to check* and *Unsigned releases* roster filters for working the sweep front to back. Backed by [backend/routers/show_office.py](../backend/routers/show_office.py), [backend/routers/show_waivers.py](../backend/routers/show_waivers.py), `show_verifications` (migrations 090, 098, 252), and `show_waivers` (migration 099).

Five sign-offs, the first four from the things staff hold in their hands — each one only where the show's Paperwork step says the desk checks it (migrations 138, 160 and 252):

| Check | Held against | Signed off per |
| --- | --- | --- |
| Horse age | The foaling date printed on the registration papers | Horse |
| Horse registration | Each registration number on the papers | Horse × association |
| Rider membership | Each membership's number, or that they are a member where the body gives none (WSCA, MNSPHC, a saddle club), with its type and its rider card under the association's own name ("Rider Card: Amateur Walk-Trot — through Dec 31, 2026"; AQHA's is a Skill Level), each with its own date since migration 233. A joint membership says so and names its primary member where they are at the show (246) | Exhibitor × association |
| Health document | The Coggins, CVI, or vaccination record itself — markings and description against the horse | Horse × document type |
| Class eligibility | The classes they entered: the office's word that the exhibitor and the horse are both eligible for them. A class entered later brings it back | Exhibitor × horse |

Trainers' cards are **not** checked here. Migration 098 added a `trainer_membership` kind and 100 reversed it: a professional's card really is what makes an amateur class an amateur class, but the trainer is not at the counter, has no entry and no back number, and their card is the association's business rather than this show's. The check sat permanently unverified and inflated every outstanding count.

Plus two things that are not sign-offs: **waiver signatures** (either typed by the exhibitor at sign-up or ticked at the desk once the signed paper is in the office) and the **emergency contact** this show holds for the exhibitor.

**Every row still owed is outlined in red and says what to do**, and the section's badge, the jump link at the top of the panel and the red rows count the same set. Once nothing is left the section folds itself away with "✓ All in good standing" on its heading. See [desk.md](design/desk.md).

The contact is editable here, and when there is none the form is already open in its red row. Reporting it missing and leaving staff to ask the exhibitor to go and edit their own account — at a counter, with a queue — was the whole cost of not having a write path: `PATCH /exhibitors/{id}` is ADMIN-or-self, so a secretary could not do it for them. `PATCH /shows/{id}/exhibitors/{exhibitor_id}/emergency-contact` is roster-scoped, the same rule as staff creating a horse, and since migration 145 writes **this show's copy** of the exhibitor's details, never the profile. Both halves or neither, because a name with no number still reads as missing.

- **The roster is derived, not configured.** Everyone with a `show_entries` row (sign-up, or the shell row a secretary creates when hand-adding an entry) plus everyone with a class entry. Horses come from the show's entries, so a horse only needs papers checked once it is actually competing.
- **Sign-offs snapshot the value they were held against.** `verified_value` records what was on file at the time, so an exhibitor editing the number afterwards flips the check to `stale` rather than leaving it green. Statuses are `verified`, `stale`, `unverified`, and `not_on_file` (nothing on the profile to check against — the record has to be filled in first).
- **The value is never sent by the client.** `POST /shows/{id}/verifications` takes only the subject (`kind` plus the ids); the backend reads the current value off the record itself. A caller able to name the value it "verified" could attest to a number nobody has on file.
- **Re-signing replaces, it does not stack.** Posting the same subject twice updates the one row — that is how a stale check is cleared once staff have seen the new paper. `DELETE /shows/{id}/verifications/{id}` undoes a sign-off recorded against the wrong row.
- **Scope is one show.** A verification is this show's attestation that its own office saw the document. The next show runs its own sweep — see [docs/database.md](database.md) for why.
- **Nothing here gates entry — and nothing anywhere else does either.** Health paperwork used to be the one hard stop and no longer is (see [Health Records — A Flag, Not A Gate](#health-records--a-flag-not-a-gate)); an office mid-sweep must still be able to run its show. Checking is limited to ADMIN / SHOW_SECRETARY / SHOW_MANAGER with access to that show, and the subject must be on that show's roster (403 otherwise).
- **The health line carries two facts, not one.** A derived `status` from the documents on file, and an attested `inspection`. The derived half is excluded from `outstanding` — a lapsed Coggins is the exhibitor's job, not a sign-off the desk owes — and the attested half is counted. See [Health Records — A Flag, Not A Gate](#health-records--a-flag-not-a-gate).
- **A health sign-off works with nothing on file.** `horse_health_document` is keyed on `(horse_id, document_type)`, not on an uploaded row, because an exhibitor handing over a paper the app has never seen is the ordinary case. `verified_value` snapshots the standing **derived from the documents on file** (`valid:2027-05-03`, or `missing:none`), so a document arriving later flips the check to stale.
- **Inspecting clears the flag for this show.** *I inspected it* is one press, and it is the office saying the paper describes this horse and covers the show; the horse reads `valid` and drops off the chase list. A paper that fails that is not signed off, and the row stays red. This used to need the expiry typed off the paper as well, and an inspection without one left the horse flagged — the show office asked for its word to be enough. A cleared-by-inspection line is marked so nobody mistakes it for an upload: the app is not holding that document, and the next show will ask again.
- **Waiver signatures are the one value the backend does not derive.** There is nothing to read a signature off, so `signed_name` is accepted from the client where the exhibitor types it. `on_paper` is still set by the endpoint rather than the caller, so the two routes stay honest about which one a row came through. Editing a waiver's text leaves existing signatures alone; deleting the waiver takes them with it. **Every waiver is one checkbox at the desk** — signed or not — which sends no name; the endpoint records the exhibitor's own. That was a futurity's release only until the show office asked for it everywhere; the name-and-guardian form is gone. A release the exhibitor signed in the app shows ticked and locked, with Undo beside it.

### Reading the document at the desk

An exhibitor who uploaded a perfectly good Coggins and left the printout at home used to be in the same position as one who had nothing. Staff could download the file, but downloading a stranger's veterinary paperwork onto the office laptop to squint at it is not the same as looking at it.

Every health row and the registration-papers block now carry a **View** button. Opening one splits the horse card into two columns — checks on the left, the scan on the right — so the checkbox and the document are on screen together. PDFs render in an `<iframe>`, images in an `<img>`, and anything else offers a download rather than a broken box. One document is open at a time across the whole panel; there is a queue behind the desk.

Served by `GET /horses/{id}/documents/{doc}/download?inline=true` through the Next route `/api/horses/[id]/documents/[docId]/view` — same bytes and same access rules as the download route, only the `Content-Disposition` differs. Nothing is written to disk.

### Creating a horse for an exhibitor

Someone arrives at the desk with a horse that was never added to their profile. `POST /shows/{id}/exhibitors/{exhibitor_id}/horses` lets show staff create it for them, offered inline in the Paperwork section of their desk panel — and the new horse drops straight into the class picker above it, which is why they were adding it.

- Limited to exhibitors **on that show's roster** — staff get this reach because the person is standing in front of them at *their* show, not as a general licence to write to strangers' profiles.
- The exhibitor ends up owning the horse and it is linked via `exhibitor_horses`, so it appears in their own horse list and in the Add Entry picker immediately.
- `created_by_exhibitor_id` stays NULL (they did not add it) and `created_by_user_id` records the staff member who did.
- The request body carries no owner-selection fields, and `build_horse_with_registrations()` in [backend/routers/people.py](../backend/routers/people.py) drops the inherited `owner_exhibitor_id`, so no body shape can point the horse at somebody else. That helper and `assert_registrations_available()` are shared with the exhibitor's own add-a-horse wizard, so both paths file registrations in the same transaction as the horse.

## Association Class Setup

- Every show can bulk-add classes from the **Standard Library** picker (cartesian product of `standard_divisions` × `standard_sections` for the show's breed association, plus the generic ones) — no typing, no parsing, just check the cells.
- An association's approved class codes live in the shared class-code catalog (`association_standard_classes`, migration 114), loaded by an admin at `/admin/standard-classes` from the file the association publishes — APHA's Approved Class Codes PDF, AQHA's Class Master Listing (whose first rows came from `database/seeds/aqha_standard_classes.csv`), or any other association's PDF once the admin has said which division each of its headings is (migration 266). `GET /apha-standard-classes` and `/aqha-standard-classes` read it. A class read wrong is corrected there by hand, and loading the file again keeps the correction (migration 249).
- A class carries its association codes in `class_associations`, so the association export reads the class code from one normalized location.

## Association Data At A Show

- Every show on GaitDesk is taken as already approved by its breed body; approval is not tracked. Its number with the body it runs under is `shows.show_number`, and its region or zone `shows.region` (migration 225, in place of `aqha_show_number`, `apha_show_number` and `apha_zone`).
- The show dashboard's **Association Export** card prints them and downloads the show's entries for each body it runs under (`GET /shows/{id}/association-export?association=CODE`, a Pro feature).
- Horse registration and exhibitor membership numbers match on `associations` (`association_id`), and so does a class code (`class_associations.breed_association_id`, migration 236; it keyed on `show_type_id` until then) — registration rows have only carried `association_id` since migration 080.
- When a show manager or secretary completed an association's course is on their certification (`show_secretary_certifications.completed_on`, migration 225); nothing checks it.

## Exhibitor Self-Service Flow

- Exhibitors can manage account identity data through user `me` endpoints.
- Exhibitors can maintain contact, emergency, and youth guardian fields through exhibitor profile endpoints.
- Exhibitors can maintain association membership numbers through exhibitor registration endpoints.
- Exhibitor membership-card documents can be tagged to a specific association (`association_id`) for multi-association shows.
- Exhibitors can manage horse relationships across owner-linked horses, created horses, and linked horses. The owner marks a rider who co-owns the horse, and how they are related (migration 246); the desk and the horses step say who owns it.

### Horse Access and Ownership Transfer

Adding a horse **somebody else owns** takes that owner's approval, being made **a rider of somebody's horse** takes the rider's acceptance, and handing a horse over takes the recipient's. A rider asking an owner runs through `horse_access_requests` (migration 087) and [backend/routers/horse_access.py](../backend/routers/horse_access.py); an owner inviting a rider or a new owner is a **horse invite** (migration 235, [backend/routers/horse_invites.py](../backend/routers/horse_invites.py)), below.

**Horse invites — the owner types an address** (the owner's request, 2026-12-22). There is no list of exhibitors to pick from: the owner's rider and transfer pickers read `GET /exhibitors/names`, which named every account on GaitDesk to every other, and it is gone. The owner writes an email on the horse's People tab (*Invite a rider by email*) or under *Transfer ownership* on My Horses, and `POST /horse-invites` mails a link to `/horse-invites/[token]`. The answer is the same whether the address has an account or not, so the owner learns who it is when they accept.

- **Only the account under that address can answer it** (the owner's call, 2026-12-22), from the link or from *Waiting on you* on My Horses (`POST /horse-invites/{id}/accept|decline`). Signed in as anybody else, the page says whom it was sent to and offers *Sign out and switch accounts*; a forwarded link is no use to anybody else, which is also why the owner may be shown it to pass on when the email did not go.
- **Somebody new to GaitDesk signs up first.** Opened signed out, the page sends them to `/register` (or `/login` where the address has an account) with `?next=` back to the invite and `?email=` filled in, through `/welcome`, and back. Opening it is not the yes: the invite asks *Accept* or *Decline*.
- **Accepting a rider invite writes the `exhibitor_horses` row** — the horse on their profile and in their show-registration picker. **Accepting a transfer** moves `horses.owner_exhibitor_id` as well; the former owner keeps the horse on their profile.
- **An invite is the owner's while they own the horse**: once the horse changes hands, invites the former owner sent stop working, and the new owner decides who rides it. Inviting an address again sends a fresh link; one transfer is offered at a time. The owner sees what is waiting, run out or declined, and withdraws or resends from the People tab (riders) or My Horses (transfers). Invites last 30 days.
- `POST /horses/{id}/riders` (a rider added without asking them) is a GaitDesk admin's alone now, for the admin horse page; anybody else gets `403 RIDERS_ARE_INVITED`.

- `POST /exhibitors/{id}/linked-horses` still links outright when the horse has **no** owner on the platform (`horses.owner_exhibitor_id IS NULL`) — there is nobody to ask. When it does have an owner, it returns `409 OWNER_APPROVAL_REQUIRED` carrying the owner's name, and the profile screen turns that into an "Ask {owner} for approval" button. An owner with no account (typed in at a desk) cannot be asked, so that answer is a sentence: contact GaitDesk if it is your horse, or the show office if you ride it.
- **Creating the record is not a way around that.** `POST /exhibitors/{id}/created-horses` in ride mode files a horse against somebody else. When the owner named is already on the platform (an exhibitor row with a user account), the caller does not get the horse on their profile outright: `created_by_exhibitor_id` is left NULL and a pending `link` request is opened in the same transaction. The response is a `CreatedHorseResult` — the horse plus `pending_owner_approval`, `approver_name`, and `approval_url` — and the wizard shows the same `ApprovalLinkCallout` the link flow does. When the owner is a brand-new standalone record with no account, nothing changes: there is nobody who could approve, so the caller is attached as before.
- `POST /horse-access-requests` with `kind: 'link'` asks the owner. It no longer opens a `transfer` (migration 235): that is a horse invite. Transfers already pending can still be answered and cancelled, and an answer to any request is refused once the horse has changed hands since it was opened.
- The approver decides either way, and **both routes require them to be signed in as themselves**:
  - from the link at `/horse-requests/[token]` (`POST /horse-access-requests/by-token/{token}/respond`), which 401s with `SIGN_IN_REQUIRED` for an anonymous caller and 403s with `NOT_YOUR_REQUEST` for anyone who is not the approver;
  - or in-app from the "Waiting on you" panel on the My Horses tab (`POST /horse-access-requests/{id}/respond`). Both call the same `_apply_decision`.
- **The link identifies the request; the session authorizes the answer.** It is handed to the *requester* for copy/paste so an undelivered email never strands a horse — which is exactly why holding it cannot be the permission: otherwise the requester follows their own link and approves their own request to take somebody else's horse. Consequence: a `link` request against an owner with no user account is refused at creation (400) rather than opened and left unanswerable, and the show office adds the horse at the desk instead.
- Approving a `link` writes the `exhibitor_horses` row. Approving a `transfer` moves `horses.owner_exhibitor_id` and puts the horse on the recipient's profile; the former owner keeps whatever profile access they already had, so a sale doesn't erase the horse from the seller's record mid-show.
- **Email is best-effort.** [backend/mailer.py](../backend/mailer.py) sends over stdlib SMTP when `SMTP_HOST` is configured and returns `None` (logged, non-fatal) when it isn't. The create response always includes `approval_url`, and the UI always shows it for copy and paste — an undelivered email must never be the reason a horse can't change hands. `horse_access_requests.email_sent` records which happened.
- Requests expire after 30 days, are single-use, and can be cancelled by the requester. Aging to `expired` happens lazily, the next time anyone reads the request.

## Visitors Without An Account

Someone browsing shows before they have an account sees the same `/shows/[id]` as everybody else: the public results hub, with the show's six sections — Class Schedule, Patterns, Results, Leaderboard, Show Bill, Show Details — whatever its status, *Message the Show Office*, and a sign-up bar across the top while the show has one. It used to be a page of its own, an event-details card with Register and Contact buttons and a row of links, which meant the visitor, the exhibitor and the rail each had a different menu for the same show. The class schedule is still not on the page itself, because a person deciding whether to enter is not helped by a wall of class numbers; it is one tile away.

- **The rail screens stay open to everyone.** `/shows/[id]/live`, `/schedule`, `/results` and the class pages are what people open mid-show without signing in — the results board's QR code is `/results` — and starred classes persist per-device precisely because those readers are signed out. `/live` renders the same menu as `/shows/[id]`.
- **Sign-up carries the destination.** The bar goes to `/shows/{id}/register`, which sends somebody signed out to `/login?next=/shows/{id}/register`; the login page's *Create an account* link carries the same `next`, and login/register push to that path after authenticating instead of dropping the visitor on the home page. The line under the tiles — *Sign in*, *Create an account* — comes back to the show menu, where a returning exhibitor's own tiles are. `next` is sanitized by `safeNextPath()` in [frontend/lib/safe-next.ts](../frontend/lib/safe-next.ts) — same-origin absolute paths only, rejecting `//host` and `/\host`, because the value arrives in a URL a stranger can compose. The parameter is carried across the login ↔ register cross-links too, so choosing "create an account" mid-flow does not lose it.
- Past the last day to sign up online, the show under way or not, the bar becomes *Sign up — message the show office*, rather than a disabled button nobody can interpret. A finished show has no bar.
- **Signed in is no different.** Somebody signed in with no exhibitor record — a show manager checking what the public sees — gets the same bar; following it, the registration screen says the account isn't set up to enter shows and links to *I also compete* on `/welcome`, which comes straight back.

### Contacting A Show

`/shows/[id]/contact` is open to anyone, account or not. Messages land in the show's inbox at `/admin/shows/[id]/messages`, reached from the envelope in the top bar — on every page of the show, for staff who work it — which carries the unread count. Away from a show the same envelope opens `/admin/messages`, every show's messages at once, each under its show's name.

- **Stored, not emailed.** `mailer.py` is best-effort and does nothing without SMTP configured, so a forward-only contact form would accept a message, tell the sender it was sent, and lose it — the one failure a contact form must not have. Staff reply from their own mail client via a `mailto:` link on each message.
- `POST /shows/{id}/contact/` needs the internal API key but **no session** — that is the point. It is **rate limited to 5/minute** per IP, because it is the one endpoint a stranger can write to. A show that is not `PUBLISHED` / `ACTIVE` / `COMPLETED` returns 404, so a DRAFT nobody can see cannot be used as an anonymous drop box; "no such show" and "not published" give the same answer so probing ids reveals nothing.
- Reading and triaging (`GET`/`PATCH .../contact/messages`) is staff-only through `_assert_show_access`, so one show's secretary cannot read another show's mail. Status is `new` → `read` → `archived`, and reversible in both directions.
- **Everything the sender types is self-reported and unverified.** Never treat `sender_email` as an identity — the feature exists for people who have no account.
- **A signed-in sender is stamped, not gated** (migration 103). When the route handler forwards a session, the backend writes `sender_user_id` / `sender_exhibitor_id` from it — never from the body, since a caller able to name the exhibitor they were sending "as" could attach their question to someone else's back number. The inbox then badges the message *Back #42* when they hold one at this show, *Entered here* when they are on the roster without a number yet, and *Has an account* when they are signed in but not entered. No badge is the ordinary case, not a suspicious one.
- **Exhibitors have a way in now.** The form used to be linked only from the signed-out show view, so signing in took the contact form away. It is a tile on the show menu for everybody — which each My Shows button opens, past shows included ("you charged me for four stalls" arrives after the weekend) — and a link from Show Details, the show bill, and the per-show bill page.

### Contacting GaitDesk

`/contact` is the same door one level up: a message to **GaitDesk itself**, for a club thinking about running its shows here, somebody locked out of an account, or a problem with the app (migration 164, [backend/routers/gaitdesk_contact.py](../backend/routers/gaitdesk_contact.py)). It lands in `gaitdesk_contact_messages` and GaitDesk's admins read it at `/admin/contact-messages`, an ADMIN-only tile on the admin home that carries the unread count. It is linked from the FAQ (its closing box and the answers about pricing, getting started, passwords and problems), and the home page.

- **It keeps every rule of the show form**: no session needed, a signed-in sender stamped from the session and never the body (the inbox badges the account's role), stored rather than only emailed, rate limited to 5/minute, and replies sent from the reader's own mail client.
- **Stored first, then emailed to every admin** — every ADMIN account that is not locked gets its own copy after the response (`show_companies.admin_emails` / `email_admins`, the same path as an upgrade request), with **Reply-To set to the sender**, so an admin answers by pressing Reply. The row is still the notification: the email does nothing without SMTP.
- **The page sends show questions to the show first.** GaitDesk does not run the shows listed here, so the first thing on the page is *Asking about a particular show?* with a link to find it — a stall question sent to GaitDesk is one somebody waits on for nothing.
- **Every message has a topic**, required, from `TOPICS` in the router. The form reads them from `GET /gaitdesk-contact/topics` rather than keeping a copy, so a new topic is one line in one place and no migration (`topic` carries no CHECK). `/contact?topic=pricing` preselects one, which is how the FAQ's pricing answer arrives framed.
- **A hidden `website` field catches form-filling bots.** No person can see or tab to it; a message that fills it in is answered as if sent and neither stored nor mailed, since telling a bot it failed only teaches it to retry. This form is linked from public pages, so it draws more of them than a show's does.

## Exhibitor Self-Registration

Exhibitors register themselves for a show that is `PUBLISHED`, in **three stages, in order**:

1. **Your profile** — contact details, date of birth, an emergency contact, a parent or guardian when the exhibitor is under 18, and one horse. The office used to reach a stall chart before it had somebody's telephone number, and nobody goes back afterwards to fill that in.
2. **Sign-up** — creates the `show_entries` row. At a show that sells stalls, shavings or camping this is the **Stalls, shavings & camping** step, which captures what the office needs to run the grounds. At a show that sells none of them — its Lodging step skipped or left empty (`billing.offers_lodging`) — **there is no such step**: the horses step's *Sign up & continue* sends the same `PUT /signup` with nothing booked, because there is nothing to ask.
3. **Classes & back number** — on **a page of its own**, `/shows/[id]/register/classes`, one class at a time on the show office's own entry form.

Stages one and two are the wizard on `/shows/[id]/register`; it hands off to the class page once sign-up is done, and My Shows and the show menu each have their own button for it. Each stage is locked until the one above it is done, and **every lock is a rule the backend already enforces**:

- `PUT /shows/{id}/register/signup` returns `409 PROFILE_INCOMPLETE` with the missing items named, so sign-up cannot be completed over a short profile.
- `POST /shows/{id}/register/` returns `409 SHOW_SIGNUP_REQUIRED` when the caller is not on the roster, so classes cannot be entered over an unfinished sign-up.

The screen locks the section rather than doing the refusing, so nobody fills in a form that is going to be turned away. The ordering is the point twice over: the office wants the person's details before it holds a stall for them, and stall counts before it has a ring full of horses — which is also why a show that *does* sell stalls keeps the stalls step before classes.

### Step One: The Profile

`backend/exhibitor_profile.py` holds the checklist, and **what blocks versus what only prompts is deliberate** — the same reasoning as health paperwork, which flags rather than refuses.

| Item | Blocks? | Why |
| --- | --- | --- |
| Name, date of birth, phone, mailing address, emergency contact | Yes | Facts only the exhibitor holds, typed in a minute, and a show office with none of them has nothing to work with. The date of birth is on the list because the youth divisions are decided by it (YP-075) and a missing one is found out at the gate. |
| Parent / guardian, name and phone | Yes, **for a minor only** | Somebody under 18 on the show's first day cannot sign for themselves, and the office needs an adult to ring who is answerable for them. Both halves, like the emergency contact. The row exists only once a date of birth says the exhibitor is a minor — real age on the day, birthday included, not YP-075's 1 January age — so an adult is never asked and an unknown age is already stopped on the date-of-birth row. `ProfileStep` marks the two boxes required as the date is typed (`lib/minor.ts`, mirroring `exhibitor_profile.is_minor`). |
| At least one horse | Yes | You enter classes on a horse from your profile. |
| Association memberships | **No** | A membership number is a claim the desk verifies against a card (`show_verifications`), and one can be bought at the counter. Prompted prominently, never refused over. The row is **omitted entirely** when the show has no breed or club affiliation — an item that can never be ticked is one people learn to scroll past. |

Step two asks three things about each horse that have no business on a form about the person:

- **Are its papers what this show runs under?** `backend/horse_eligibility.py` compares the horse's `horse_registrations` against the show's own associations and warns about the gap. Never a gate — refusing the entry would not register the horse, a number can be typed in from the phone in somebody's hand, and whether the papers describe *this* animal is a question only the desk can answer. Rendered as one line however many bodies are short: a dual-sanctioned show produces a flag per association, and three boxes saying nearly the same thing about the same horse is how people learn to scroll past the panel.
- **How is this exhibitor entitled to show it?** Usually not a question at all: `horse_eligibility.effective_relationship` reads **Self** off `horses.owner_exhibitor_id`, which covers almost every entry ever made, and the step states it rather than offering a picker. The picker appears only for a horse somebody else owns, where no record anywhere says whether that owner is your mother, your aunt or your neighbour. That answer goes to `PUT /shows/{id}/register/horses/{horse_id}/relationship` and is copied onto every entry. The entry form used to ask this per class, from a list of twenty-five relationships.
- **Will its health paperwork carry it through the show?** The same derivation the office reads, shown to the exhibitor with time to act on it.

`GET /shows/{id}/register/profile-status` returns the checklist on its own; it also rides on `GET /register/preview` and `GET /register/signup`, so a screen never has to ask twice. The personal fields are edited **in place** by `ProfileStep`, posting to the same `PATCH /api/exhibitors/{id}` the profile screen uses — one writer. Horses and memberships are links, because adding a horse runs the add-a-horse wizard and rebuilding it here would be a second version to keep in step.

`/shows/[id]/signup` enforces step one too, for anyone arriving by that URL directly.

### Cancelling A Registration

An exhibitor may call off their own registration — *Cancel my registration*, at the foot of the Manage registration page (`/shows/[id]/register`) — **while registration is open and up to the cut-off the show company chose**: *until the show starts* (the default) or *until N days before its first day* (1–90), set on **My Organizations** by the company's own managers and secretaries, or by a GaitDesk admin on the company's page (`show_companies.self_cancel_days_before`, migration 157). The deadline day itself is still the exhibitor's. Past it, and once the show is running, the show office does it, from the desk. A show with no company yet reads *until the show starts*. The control says which applies — "until August 7, 2027, 14 days before the show" — from the `cancellation` block on the preview, which carries `days_before` and `deadline`. **A cancelled registration then leaves My Shows entirely** — the card, and the show's rows in My Show Entries and Show History, all read from `GET /my-shows/`, which skips it (`my_shows.withdrawn`). The one exception is a show where the office has entered them in a class again since, because that is somebody competing. Signing up again clears the cancellation and brings the show back.

- `DELETE /shows/{id}/register/signup` — the exhibitor's own door. Returns `409 CANCELLATION_WINDOW_CLOSED` past the company's cut-off, and once the show is no longer `PUBLISHED` (where in practice the loader's 403 answers first). The screen shows the office's contact link instead of a disabled button — a greyed-out control with a tooltip is how somebody ends up ringing round to find out whether they are still entered.
- `POST /shows/{id}/desk/exhibitors/{exhibitor_id}/cancel` — the office's. No window: someone whose truck breaks down on the Friday still has to come off the stall chart. Distinct from `DELETE /desk/exhibitors/{id}` — **Remove from this show** — which deletes the registration outright rather than marking it: for a duplicate, a test sign-up, or somebody the office would rather not carry as a cancelled row. It used to refuse anybody who had signed themselves up. It drops what the registration booked, as a cancellation does, and then the row, and it is **refused while any payment is recorded** (`PAYMENTS_RECORDED`) — the row cascades to `show_payments` and a refund is never a deletion, so the desk disables the button with a tooltip pointing at the cancel. Both paths share `cancellations.registration_blocker`.

Both run `cancellations.cancel_registration`, so they cannot disagree about what a cancellation leaves behind:

- **Goes:** class entries, stall/shavings/camping reservations, futurity enrollments, side pot buy-ins. All four are things the show would otherwise still be holding for somebody who is not coming, and all four are priced.
- **Stays:** the `show_entries` row, its back number, and every `show_payments` row on it. Deleting the row would cascade the payments away — the same reason a refund is a negative payment row rather than an edit to the original. What is left is a bill of nothing against whatever was paid, which reads as a **credit** on the office's own screen and is exactly the prompt to refund it.
- **Refused** once a placing exists, or the exhibitor is in a side pot that has been settled — paid out or not (`RESULTS_RECORDED` / `SIDE_POT_SETTLED`). At that point the exhibitor did not cancel, they competed, and taking an entry out of a settled pot would change a pool whose payouts are already written.

On the roster is `registered_at IS NOT NULL AND cancelled_at IS NULL` — `cancellations.is_on_roster`, written once because every reader that asked only about `registered_at` would go on showing a cancelled exhibitor as entered. **Signing up again is the way back in**: the same `PUT /signup` on the same row, so a back number and any payment history survive it.

### Show Sign-Up

- `GET /shows/{id}/register/signup` returns the show, the caller's exhibitor profile, the reservable fee options, and their current sign-up (`null` until completed). Each fee option carries `rate_cents` — what *this* exhibitor pays per unit — alongside the standard `amount_cents`; `rate_cents` is the only number the screen multiplies by a quantity.
- `PUT /shows/{id}/register/signup` accepts `{ reservations: [{ show_fee_id, quantity }], arrival_date?, departure_date?, notes? }`. Idempotent — the same call handles the first sign-up and every edit after it while the show is `PUBLISHED`. The body is the complete booking, so a removed option disappears rather than lingering at its old quantity; lines that survive are updated **in place** so their `reserved_at` (and with it their early rate) is not re-dated.
- **Stalling groups** (migration 216, `backend/routers/stalling_groups.py`): `GET/POST/PATCH/DELETE /shows/{id}/register/stall-group` (the caller's group; start; the leader's name, notes and who pays; break up), `POST .../stall-group/invites` (`{ emails }`, at most 30, each invited or sent again), `DELETE .../stall-group/invites/{invite_id}`, `DELETE .../stall-group/members/{exhibitor_id}` (leave, or the leader removing someone), `PUT .../stall-group/leader` and `PUT .../stall-group/order`. The join link reads `GET /stall-group-invites/{token}` (API key only, so a signed-out visitor can be told whether to sign in or make an account) and accepts with `POST /stall-group-invites/{token}/accept` (`{ move }`). Every change answers with the whole group state, so the box redraws from one reply. **The office's door is the desk** (`backend/routers/desk_stall_groups.py`, `/shows/{id}/desk/stall-groups`): `POST` (start one round an exhibitor, who leads it), `PATCH`/`DELETE /{group_id}`, `PUT`/`DELETE /{group_id}/members/{exhibitor_id}` (in — out of any other group — or out), `PUT /{group_id}/leader` and `PUT /{group_id}/order`, each `204` with the desk reloading. Never closed by the close date and never waiting on an invite; only somebody on the roster and not cancelled is put in a group (`NOT_ON_ROSTER`, `REGISTRATION_CANCELLED`), and nothing at a show that does not take groups (`409 GROUPS_NOT_OFFERED`).
- What can be reserved comes from the show's own `show_fees` catalog, filtered by unit: `per_stall`, `per_bag`, `per_night`, `per_day`, `per_show` (`RESERVABLE_FEE_UNITS` in [backend/billing.py](../backend/billing.py)). Prices are the secretary's numbers — there is no second place to configure them, and a show that adds its own per-stall fee is offered automatically. A show that has published no such fees can still be signed up for.
- **Camping is one line item, priced three ways.** `per_night`, `per_day` and `per_show` are how a venue charges for the same spot — a nightly rate, a daily rate, or one charge for the whole show (migrations 108 and 111) — so the picker groups them under a single "Camping & hook-ups" heading and the noun sits against the number being typed: `nights`, `days` or `spots`. They were two headings, which left a whole-show camping spot filed under "For the whole show" and no "Camping" section at all on the shows that sell it that way. The noun-by-the-box is what now guards the hazard the split was there for: booking two *nights* of a $60-for-the-weekend hook-up and being charged $120 — and it is the only guard against the quieter day/night mistake, which is off by one rather than obviously doubled.
- **Early rates.** A fee may carry a discounted `early_amount_cents` available through `early_deadline` (migration 092). The rate is fixed by `show_entry_reservations.reserved_at` — the day that line was booked — not by today, so a booking never reprices itself when the deadline passes. The sign-up screen says which of the three states each fee is in: still open, held from an earlier booking, or expired.
- `shows.shavings_ban_outside` surfaces as a callout on the sign-up screen, since that policy is precisely what makes the shavings count matter. **Stated both ways, always** — a ban in amber, and outside shavings being allowed in green, repeated on the Shavings group next to the quantity box. Only rendering the ban left the permissive case saying nothing at all, and silence is not an answer to "do I need to load six bags into the trailer?" — the exhibitor is packing either way, and the question just moves to a phone call to the show office. Note that the column is `NOT NULL DEFAULT FALSE`, so a show whose secretary never opened the lodging step will state that outside shavings are allowed; if that turns out to be wrong in practice the honest fix is a tri-state, not silence. The policy is also on `/shows/[id]/details` and the show bill — **only where the show sells bedding** (a `per_bag` fee): a show whose Lodging step was skipped sells none, and "bags may also be ordered from the show" would be a promise nobody keeps. It stays off the show menu (`ShowHub`), which carries the show's name, dates, venue and status but no policies — that page is for finding your way around a show, not packing for one.

### Class Registration

**One screen for signing up, and a page of its own for classes.** `/shows/[id]/register` carries every step up to sign-up, as collapsible boxes (`RegistrationSection`) under a stepper (`RegistrationStepper`) and over the running bill, with the cancel control below it. Three of the five are conditional — memberships at a show with no affiliation, stalls at a show that sells no stalls, shavings or camping, futurities at a show that runs none — so the stepper is built from data rather than from a fixed list. The stepper ends in **Classes**, as a link to the class page, and so does a hand-off card under the last step:

| Step | Holds | Backed by |
| --- | --- | --- |
| 1. Your details | The `details` half of the checklist and the personal-details form | `GET /shows/{id}/register/preview` → `profile`, `PATCH /exhibitors/{id}` |
| 2. Your association memberships | The exhibitor's own memberships, with their numbers where the body gives one, added and edited in place. **Only at a show with a breed or club affiliation**, and it blocks nothing — see below | `preview` → `registrations` + the `memberships` checklist row, `POST/PATCH/DELETE /exhibitors/{id}/registrations` |
| 3. Your horses | Each horse with its registration warnings, its health warnings, its relationship-to-owner picker, and **Remove** — refused while the horse is entered in a class here, which the row says instead of offering the button | `preview` → `horses`, `PUT .../register/horses/{id}/relationship`, `DELETE /exhibitors/{id}/created-horses/{hid}` or `./linked-horses/{hid}` |
| 4. Stalls, shavings & camping | `ReservationFields` — the fee groups, the stabling request, arrival/departure dates, notes to the office. **Only at a show that sells any of them** (`preview.show.offers_lodging`); elsewhere the horses step's *Sign up & continue* is the sign-up | `GET/PUT /shows/{id}/register/signup` |
| 5. Futurities | Horse, category, membership and **Enter futurity** — only at a show that runs one | `GET/POST /shows/{id}/register/futurities` |
| Classes & back number — **its own page**, `/shows/[id]/register/classes` | Back-number request, entered-class table with inline-confirm removal, the one-class-at-a-time entry form (**a class picker and a horse picker, and nothing else**, with championship classes left off and counted), and the horses whose health records are outstanding (`ClassEntryScreen`) | `GET/POST /shows/{id}/register`, `PUT .../register/back-number` |

Steps 3 and 4 were separate screens with a redirect between them, because they are separate backend calls. That is not a distinction an exhibitor should have to care about — somebody entering a show is doing one job, and bouncing them between screens to finish it is how people end up signed up with no classes. They fold because all of it open at once is a very long page on a phone; collapsed, each header's summary line is the only thing saying where you are, so it carries what is still missing from the details, the horses without papers, the reserved quantities with their total, and the futurity deadline.

**Classes left the wizard for the opposite reason.** Signing up is done once; classes are added and dropped for weeks, and coming back to add the Saturday meant walking through every box above to reach the last one. So the class page has its own *Add/Drop Classes* tile on the show menu (which each My Shows button opens) (with *My Registration* beside it for the details, horses and stalls), and it is what a running show's *My classes* opens — `/register` redirects there once a show is ACTIVE, and an old `?step=classes` link does too. It shows the same bill as the wizard, from the same `build_bill`.

The wizard **opens on whichever step still needs doing**, so coming back does not mean starting again; somebody already signed up lands on it with nothing open and the class page one press away. **Each step's own save is its Next** where there is something to save — a Next that did not save would advance past boxes nobody had written down. The first sign-up carries on to the futurities, or to the class page; a later stall edit just saves.

**The locks are visible rules, not the enforcement.** The backend refuses on the same two conditions (`PROFILE_INCOMPLETE`, `SHOW_SIGNUP_REQUIRED`), and each locked header says which section to fill in first — "you can't do this yet" without a destination is the kind of message people read as a fault. `/shows/[id]/signup` remains as its own route (the status banner's stalls and releases link, the registration screen's own link and the empty What I Owe page point at it, and it is where releases are signed at every show) and renders the same `ReservationFields` and the same `ProfileStep`, so the two cannot disagree about a price, a quantity, or whether a profile is finished. At a show selling nothing, `ReservationFields` drops the shavings callout, the stabling request, the arrival dates and the $0.00 lodging total, leaving a note to the office and the button.

**Memberships are asked for, in the flow, and still refuse nobody.** They used to be a line at the bottom of step one — the checklist hint and an *Add my numbers →* link to `/profile?tab=memberships`, which is a different screen with no way back to the show being registered for. That is the trip step one's own in-place form exists to avoid, so the numbers are now a step of their own between the person and their horses: `MembershipsStep` renders the shared `ExhibitorRegistrations` editor against `preview.registrations`, and every write goes to this show's own copy (`POST/PATCH/DELETE /shows/{id}/register/memberships`, migration 145), so a number added or removed there stays with that show. Three things about it are deliberate. It is **the person's own card**, which is why it sits before the horses — a *horse's* papers with the same association are a different fact and are checked on the horses step. It **gates nothing**: `exhibitor_profile.py` marks the membership row advisory, `PUT /signup` does not refuse over it, and the horses step is still unlocked by the details alone — a number typed here is a claim the desk verifies against a card, and one can be bought at the counter. And the wizard **never opens on it**: `initialStep` runs details → horses → stalls, because opening on an optional step tells somebody it is required. A rider card is picked on the membership it belongs to (migrations 230, 233), not in a second list under this one, and the *Competition cards →* link to the profile went with the box; like the number, it gates nothing.

**A registration somebody abandons is bookmarked on My Shows** (migration 136). The first per-show write in this flow is `PUT /signup` at step four: the details and the memberships and the horses all belong to the exhibitor's own profile, so somebody who opened the screen, found they needed the horse's Coggins, and closed the tab left nothing at all pointing at that show — and `GET /my-shows/` finds a show through a `show_entries` row or a class entry, so it had nothing to list. `show_registration_drafts` is one row per (show, exhibitor), written by `POST /shows/{id}/register/draft`, which `RegisterShowForm` fires when it opens. See **Unfinished Registrations** below.

**Futurities are asked before the classes**, which is not where they started. A futurity enrollment adds a line to the bill (`billing.futurity_lines`) and its classes are ordinary `classes` entered in the step below it — so asking afterwards meant somebody read a running total under the class picker that was about to change, and a $150-per-class futurity is not a small change. In this order the total under the last step is the whole of what the show will collect.

**Adding a horse comes back to the step it left.** Step 3's *Add a horse* links to `/profile/horses/new?next=/shows/{id}/register?step=horses`; `NewHorseWizard` pushes that destination on create, on link **and on cancel** (somebody who changes their mind still wants their registration back), through `safeNextPath` because a `?next=` is a URL a stranger composes. `RegisterShowForm` reads `?step=` and opens that box, validated against the steps actually on offer so a stale or hand-typed value falls back to the derived one. Before this, a six-step detour onto another route dropped people on their profile, and finding the show again and re-opening the step is most of the reason a registration gets abandoned half-done.

**The add-a-horse wizard keeps a draft, and it is not a server autosave.** The horse row does not exist until the last step — creating one early to `PATCH` as somebody types would leave half-finished horses on profiles and, in ride mode, fire an owner-approval request for a horse nobody finished adding. So the answers live in `localStorage`, per browser and per exhibitor, restored on mount and cleared the moment the wizard succeeds or is cancelled. The restore is **announced** with a *Start over*, because a form mysteriously pre-filled with last week's horse is worse than an empty one. **Health documents are deliberately not in the draft**: a staged `File` cannot be serialised, and a restored list with no bytes behind it would be a lie the upload discovers.

**The Registrations step opens with the registry the breeds imply.** `lib/breed-associations.ts` matches a ticked breed to the breed-type association whose name begins with it — "American Paint Horse" to APHA, "Appaloosa" to the Appaloosa Horse Club — and preselects the first one with no number against it yet, moving to the next after each Add. The prefix test is strict on purpose: nothing reaches Foundation Quarter Horse Registry, which is a different registry for the same breed and not something to guess at. It is an **affordance and never a stored inference** — nothing is written, the picker can be changed, and the number is still typed by hand, which is what makes matching on a name acceptable at all where the repo otherwise refuses to guess. Clubs are never suggested: what a horse *is* says nothing about WSCA. **And a breed registry is offered only for a ticked breed** (`registrableAssociations`, at the show office's request): a horse ticked *American Paint Horse* can file an APHA number but not an AQHA one until *American Quarter Horse* is ticked too. FQHR is the one registry listed by hand (`ALSO_REGISTERS`), for a Quarter Horse, because its name does not begin with the breed. Clubs are always offered. A number queued for a breed since unticked holds the save; the profile's edit form judges against the breeds *saved*, since a number is filed the moment it is added. The same rule is on the desk's add-a-horse form, which ticks breeds rather than picking one (a horse can be registered with more than one body). The admin horse forms are not narrowed, and the backend does not enforce it — the match is on names.

**Health Records says a copy of the certificate is required.** A record here is the document, not a note that one exists — the show office reads the expiry date off the file to work out whether a horse is covered for the weekend, and the desk checks the paper itself against the animal in the trailer. Dates with no scan behind them would clear a health flag on nobody's authority, so the step says so above the form rather than letting somebody discover it at the Add button.

**The futurity step is the decision, not the programme.** The card carries the deadline, the categories with their per-class rates, the office fee and any late fee — the prices attached to the buttons beside them — and links to the Futurities section of the show bill for the awards, the rules, the category definitions and the refund policy. Reprinting all of that here pushed the four controls somebody came to the screen to use below several screens of text they had already read. Entering adds a line to the bill below, from `billing.futurity_lines`, so a $150-per-class futurity against $0 class rows never reads as a double charge.


**A horse can come back off the profile from here.** The way onto step 2 is a link to the add-a-horse wizard and the way off it was nothing at all, so somebody who added the wrong horse — or added one twice — had to leave registration, find the profile screen, and pick between two similarly-named rows. **Remove** is inline-confirmed and calls whichever of the two existing endpoints applies: a horse this exhibitor created is removed by clearing the creator, one somebody else owns by dropping the rider link. Neither deletes the horse. It is **refused outright while the horse is entered in a class at a show still to come** — the row says so and links to the class page rather than showing a button that 409s — because removal leaves the entries behind, pointing at a horse its rider can no longer reach and still being billed for. The guard is on the endpoint, so the profile screen gets it too.

**A championship class is not on offer, and the picker says how many it left out.** A Grand & Reserve Champion class calls back the top two from each qualifying class once those have been judged, so there is nothing to enter — `classes.entered_by_qualification` (migration 129) marks it, `AddClassEntry` drops it from the dropdown, and `POST /shows/{id}/register` refuses it with `CLASS_BY_QUALIFICATION` for any caller that goes round the screen. A line under the picker counts them and explains, because a class that is simply absent, read next to a printed show bill that lists it, looks like the app has lost one. The public schedule marks the same classes for the same reason. The **desk still enters them**: the office is at the gate when the judge calls the horses back, and the app holds no relationship between a championship and the classes feeding it.

**A minimum is only offered on stalls and bedding.** Camping is not something a show requires of everybody in order to let them enter, so the Lodging step no longer shows the box against it and `POST/PATCH /shows/{id}/fees` refuses a minimum on a camping unit (`per_night` / `per_day` / `per_show`). That is narrower than the early rate sitting beside it, which applies wherever a quantity is booked.

**Shavings are required where the show says they are.** A show that bans outside shavings has already stated the requirement — it does not also have to type a number into the fee — so a bedding line at such a show carries a floor of one bag for anybody who reserves a stall, raised further by an explicit `show_fees.min_quantity`. The box starts at the floor and will not go under it, the line beneath says where the number came from, and `PUT /shows/{id}/register/signup` refuses the whole booking otherwise. Day-haul entries with no stall are untouched. See `backend/reservations.py`.

**The class half is the desk's entry form with the exhibitor pinned to themselves.** `AddClassEntry` in `frontend/app/shows/[id]/register/` mirrors `admin/shows/[id]/desk/AddEntryForm`: what you are entered in as a table, and below it a horse picker, a checklist of the classes that horse can still enter, and **Enter N classes**, committed together or not at all. It replaced a list of every class in the show with a horse select on each row and a single Submit at the bottom — a shape that hid the four classes someone had chosen under the thirty-six they had not, and reported the first clash only after the whole batch was sent.

- The class dropdown carries the desk's filtering, for the desk's reasons: a class already entered drops off unless it is a `pattern` class with a horse still spare, and a horse already in the picked class drops out of the horse list. The backend enforces both regardless — see **Two Horses, One Pattern Class** in `IMPROVEMENTS.md`.
- Two deliberate differences from the desk form, both because the reader is different: classes are grouped by show day (staff are handed a class number; an exhibitor is picking a Saturday), and removing an entry confirms inline rather than going straight through.
- Money comes from `billing.build_bill` in the preview payload and is rendered by the shared `ShowBillBreakdown`, so the register screen, the My Shows card, the per-show bill page and the office's account screen cannot quote different totals. Nothing is summed in the browser.
- Browsing lives at `/shows/[id]/schedule`, linked from the screen. A picker that was also the program was serving two readers badly.

- Backend endpoints (`backend/routers/show_registration.py`):
  - `GET /shows/{id}/register/preview` returns `signup` (null until sign-up is done), the show, the caller's exhibitor profile, open classes with `entry_fee_cents`, the horses on the exhibitor's profile (owned + created + linked, each with derived `health`), any existing entries (what the pickers filter against), and `bill` from `build_bill`. Entries feeding the bill are **not** filtered to open classes — a class that closed after the entry went in is still owed for.
  - `POST /shows/{id}/register/` accepts `{ entries: [{ class_id, horse_id, relationship_to_owner?, attestations?, side_pot_ids? }] }` — `attestations` is `["division_statement"]` where the exhibitor signed the division's statement, whose words are copied in server-side. The exhibitor is resolved from the authenticated user — body never carries `exhibitor_id`. The list shape stays because the endpoint has always taken one; the screen posts a single entry per press, so a failure is one class in front of someone who just clicked rather than a whole batch rejected as a unit.
  - `PUT /shows/{id}/register/back-number` accepts `{ preferred_back_number }` (1–9999, or `null` to drop the request) and grants it when free — see **Entries And Back Numbers** above. Requires a completed sign-up, same `409 SHOW_SIGNUP_REQUIRED` as entering classes.
- **Sign-up closes on the show's last day to sign up online** (`shows.entry_deadline`, inclusive — migration 159, answered on Step 1 for every show and required to publish). **It can be any day up to the show's last, so a running show takes sign-ups for as long as its office wants** (2026-12-14); marking the show `COMPLETED` closes it. After it, `PUT .../register/signup` refuses anybody not already on the roster with `403 SIGNUP_CLOSED`. The office can't add them: it moves the day, or types them in as somebody new.
- **What an exhibitor can still change once the show is `ACTIVE`.** Their details, memberships and horses, for as long as sign-up is open (`self_entry.registration_open`; `403 REGISTRATION_CLOSED` after). Not the stalls, shavings and camping they are signed up with: the first sign-up books what is left to book (`stabling.still_bookable` leaves out a stall period already over and an Early Move-In Pass that would open nothing early), and any later change is the office's (`409 BOOKINGS_CLOSED`). Asking for a back number, futurity entries and cancelling are the office's from the moment the show starts; somebody who signs up after that gets the lowest free number. A `DRAFT` or `COMPLETED` show answers 403 to all of it.
- The preview and sign-up payloads carry `registration` (`self_entry.registration_window`) and the show payload `signup_open`, so the show lists, the show menu, the status badge and both registration screens send a latecomer to the office's contact form (`SignupClosedNotice`) rather than into a form that will refuse them, and a registration draft past the deadline is neither written nor listed on My Shows. Unanswered — a show published before the question existed — sign-up stays open until the show starts, and no later.
- **The class doors stay open while the show is `ACTIVE`** (`backend/self_entry.py`) **unless the show office answered that class changes stop when the show starts** (`shows.self_entry_closes = 'show_start'`, migration 159: then `POST .../register/` and `DELETE .../register/entries/{id}` refuse with `403 CLASS_ENTRY_CLOSED` from the first day, the preview still loads with `registration.class_entry_open` false, the class page lists what they are entered in with every row *Office only* and no picker, and the show menu's tile reads *My Classes*). **A show whose office makes every class change shuts them before the show too** (`office_only`, migration 185): the same 403 while `PUBLISHED`, and the class page, hub tile, banner and wizard read *My classes* from sign-up on; sign-up, horses and stalls stay the exhibitor's. Otherwise: `GET .../preview`, `POST .../register/` and `DELETE .../register/entries/{id}`, for somebody already signed up — scratching a Sunday class a tired horse will not make should not need a walk to the office window. **Entering and scratching both close when the class starts** — when the scorekeeper or gate steward presses Start at the in-gate (`in_progress`): from then on a phone can neither enter nor scratch it (`409 CLASS_UNDER_WAY`), and the in-gate and the office take a late entry or a scratch (the desk's delete takes any entry, as it always has). Start is the only signal; a show that never presses it leaves its classes open to exhibitors while they are in the ring, and using it is the show's to see to (the user's decision, 2026-12-03 — before that a horse could still be scratched from a class under way until the class finished). **Posted results lock a class whatever the gate says**: a class is completed once the gate marks it done or its results are posted (`409 CLASS_COMPLETED`). An entry with a result on a judge's card cannot be scratched by the exhibitor either, even where Start was skipped (`RESULT_RECORDED`), since deleting it would take the placing with it. And at a live show a **futurity class needs the horse already entered in the futurity** (`FUTURITY_ENTRY_REQUIRED`): the futurity entry prices the class and the futurity step has closed, so an entry without one would bill nothing and leave the desk to chase it. The preview carries `under_way` / `completed` per class and `scratch_locked` per entry, so the screen offers what the endpoints accept: at an `ACTIVE` show `/shows/[id]/register/classes` is the classes and the bill alone (**My classes**), a locked entry reads *Office only*, a class already started drops out of the picker with a count, and somebody not signed up is sent to the registration wizard while sign-up is open, and to the office's contact form after. The show hub, My Shows and the dashboard link to it while the show runs.
- The `show_entries` row comes from sign-up, not from class registration. Class registration no longer creates one silently — see the 409 above.
- The show's rules run identically to the secretary entry create path: a Horses & Riders rule refuses at submit time (only the desk may enter anyway), and a division's Entry Requirements come back as flags. Health paperwork does not refuse — the preview endpoint returns each horse's `health` so the picker can mark what is outstanding, and the entry still goes through.

### Health Records — A Flag, Not A Gate

**Health paperwork does not stop an entry.** An exhibitor registers whatever horses they intend to bring; a horse whose Coggins is missing, undated, or lapsed goes in like any other and turns up on the show's health flags for the office to chase.

This used to be a hard block on both entry paths. It was the wrong tool: refusing the entry never made a single horse compliant, it moved the discovery to the desk with the trailer already parked, and it pushed staff through an override that recorded a *bypass* where what the office actually wanted was a *to-do*. The paperwork still has to be right before the horse ships in — that is now stated, chased, and checked at the desk rather than enforced at the moment of registration.

### What a show requires

Coggins is universal. A Certificate of Veterinary Inspection follows from crossing a state line, and which vaccinations count comes from the venue rather than the breed association — so those two are **opt-in per show** (migration 097, set at `/admin/shows/[id]/setup/paperwork` or `/admin/shows/[id]/desk/paperwork`). Deriving a flat "no CVI on file" flag would light up every in-state horse at every show, and staff would learn to ignore the whole panel; the policy has to exist before the derivation is worth having.

| Document | Default | How long it stays good |
| --- | --- | --- |
| Coggins (EIA) | Required | Whatever expiry the document itself carries. No fallback window — how long a negative test is good for is a state rule (twelve months in most, six in some) and the app does not know which state the horse is standing in. |
| Health certificate (CVI) | Off | `shows.health_certificate_valid_days` from `issue_date`, default 30 — a CVI is written as "issued within 30 days", not "expires on". A printed expiry still wins. |
| Vaccination records | Off | `shows.vaccination_valid_days` from `issue_date`, default 365. `vaccination_notes` says which shots, in the office's own words, and is shown to the exhibitor. |

`health_status()` in [backend/routers/horse_documents.py](../backend/routers/horse_documents.py) is the single implementation, shared by the exhibitor's registration screen, the show office's flags, and the desk checklist — same documents, same requirements, same deadline, so they cannot disagree about a horse. `coggins_status()` remains as the Coggins-shaped door onto it. Four states:

| Status | Meaning |
| --- | --- |
| `valid` | At least one Coggins is still good on the day being checked |
| `missing` | No Coggins uploaded |
| `undated` | A Coggins is on file but has no expiration date recorded |
| `expired` | Every Coggins on file has lapsed by that day |

An **undated Coggins does not clear the horse.** With no date there is nothing to verify. `undated` is reported ahead of `expired` when both are present, because it names the fixable data problem rather than sending the exhibitor after a test they may not need.

**Judged against the show's last day, not today.** `health_status(expiries, as_of)` takes the day the paperwork has to be good for. Everything show-scoped passes `show.end_date` (`paperwork_deadline()`, defined once in `horse_documents.py`), because a Coggins that lapses the week before the show is exactly the case staff need to chase — evaluating against today would call it valid right up until it was too late. The last day rather than the first: a document expiring on the Saturday of a Friday-to-Sunday show does not cover the horse for the time it is on the grounds. The horse card on `/profile` has no show in hand and so still evaluates against today.

**Where the flag surfaces.**

- `GET /shows/{id}/health-flags` (staff, show-scoped) — every entered horse whose paperwork will not carry it through the show, worst first (`missing` → `undated` → `expired`), with the exhibitors to call, their back numbers, and how many classes the horse is in. A horse shared between two exhibitors is one flag with both names on it. The desk answers the same question per person instead: a **Health flags** roster filter finds who to call, and the flag itself sits on their panel next to the phone number's owner.
- The desk checklist (`GET /shows/{id}/verifications/checklist`, and the desk payload) carries a `health` list per horse, one entry per document the show requires. Each carries the derived `status` **and** an `inspection`. The derived half is excluded from `outstanding`; the inspection is counted.
- The exhibitor's registration screen lists the same horses under "needs health records updated before the show", tells them the office has the same list, and links to the upload form. The horse picker marks them `⚠ records due` but leaves them selectable.

**Nothing is stored.** Flags are computed on read, which is what makes them self-clearing: the exhibitor uploads a current Coggins and the flag is gone the next time anyone looks. There is no row to remember to close.

### The flag and the sign-off are different questions

An earlier version of this document argued there was no point signing off a health document, on the grounds that it is either current — in which case the file says so — or lapsed, in which case signing changes nothing. That collapses two questions.

The file answers **is the date still good**. Only a person at the counter answers **does this paper describe this horse** — the markings and description against the animal in the trailer, on a document that is genuine and physically present. They can disagree in both directions, and the desk has to tell them apart: a current Coggins nobody has looked at and a lapsed one the office is holding are not the same situation.

So `horse_health_document` (migration 098) records the second. It is keyed on the horse and the document type rather than on a `horse_documents` row, because the paper is frequently not in the app at all; `missing:none` is a perfectly good thing to have attested to, and it goes stale the moment a document arrives.

**Historical.** `coggins_override_audit` (migration 082) and `GET /shows/{id}/coggins-overrides` remain, read-only. Nothing writes them — an override only means something while there is a block to override — but shows run under the old rule keep their audit trail. `CogginsOverridePanel` still renders those rows, labelled as historical, and is empty for any show since.

Staff can read the paperwork itself at any point — at the desk through the side-by-side viewer described above, and elsewhere through a **Papers** toggle on the entries list. Both render `HorseDocuments` with `readOnly`, backed by the view/manage split in [docs/auth.md](auth.md#horse-documents-read-and-write-split).

- Fees are surfaced to the exhibitor in three layers; the app does not collect payment.
  - **Per-class entry fee** (`classes.entry_fee_cents`, migration 054, default 0). Set on the class editor or via the bulk "Set fee…" action on the schedule list.
  - **NSBA sanction fee** (auto-computed at preview/POST time). Any class whose `class_associations` include an `NSBA` row carries an additional `max($3, 6% × entry_fee)` charge per entry, matching the official [NSBA sanction-fees rule](https://www.nsba.com/images/documents/Show-Approval-Documents/Sanction-Fees.pdf). The preview endpoint returns `is_nsba_approved` and `nsba_sanction_cents` per class; the form shows the rollup as a separate line item.
  - **Office charge** (`shows.office_charge_cents`, migration 055, default 0), applied on `shows.office_charge_basis`: `per_back_number` charges the exhibitor once however many horses they bring, `per_horse` multiplies by distinct horses entered. Set on the show edit page. Typically covers drug testing and administrative overhead (NSBA World Show uses $75).
  - **Stalls, shavings and camping** from show sign-up — `show_entry_reservations.quantity ×` the fee's rate, which is `early_amount_cents` when the line was booked on or before `early_deadline` and `amount_cents` otherwise (`fee_rate_cents()`). The bill line reports both, plus `is_early_rate`, so My Shows can show what reserving early saved.
  - All four are computed by `build_bill()` in [backend/billing.py](../backend/billing.py), shared by the registration screen, the sign-up screen, and the My Shows bill, so the three cannot quote different totals.
- Exhibitors with no horses on their profile see an empty-state nudging them to add a horse first.
- **Two horses in one individually worked class.** A pattern or timed class is judged one horse at a time, so reining on two horses is two runs, two scores, and two entry fees — and the backend allows it (`horse_rider_rules.rides_several_horses` is what escapes the once-per-exhibitor 409; timed classes joined pattern classes in migration 210), within the show's Horses & Riders rules: the most horses one rider may show in a division, an event, or an event within a division. On the one-class-at-a-time form this is simply a class that stays on offer after it has been entered, marked `· another horse`, and drops off once the rider is at the show's limit there. Everything else leaves the list on first entry. Totals are per **entry** rather than per class, so the second run carries its own entry fee and NSBA sanction fee. `entries_class_horse_uniq` still stops the same horse going in twice, which is why a horse already in the picked class is not in the horse list — unless the show lets a horse into that class more than once (migration 213, the class's `horse_more_than_once` on the desk payload), when only the picked rider's own horses in it drop out; if that empties the list the box is disabled and says so rather than sitting open with nothing in it.
- **Removing a class**: while the show is still `PUBLISHED`, exhibitors can take themselves back out of any class they entered (`DELETE /shows/{id}/register/entries/{entry_id}`). Every entered class is a row in the **Your classes** table above the entry form, each with a labelled **Remove** button and inline confirm — removing a class picked by mistake is as ordinary an action as adding one, so it is not hidden inside a badge. Classes already entered are also the ones missing from the picker, which the form says out loud rather than leaving someone to wonder where their class went. Removal is blocked if a result has already been recorded for the entry (defensive 409 — this only fires if a class was scored then the show was reverted to `PUBLISHED`). Once the show flips to `ACTIVE`, the secretary owns edits through the admin entries flow.

### Unfinished Registrations

An exhibitor abandons a registration in two different places, and until migration 136 only one of them left anything behind.

**Signed up, no classes entered.** A `show_entries` row exists, so the show has always appeared on My Shows — as an ordinary card reading "0 classes", which at a show with nothing but halter on the Sunday says the same thing as a finished registration. `hasNoClassesYet()` in [frontend/lib/my-shows.ts](../frontend/lib/my-shows.ts) is `registered_at` set, `cancelled_at` clear, no entries, show not past — derived, so it stops being true the moment they enter a class and there is no row to remember to close. It **prompts rather than warns**: plenty of people book stalls now and enter at the desk on the day. A cancelled registration is excluded, because they finished and then withdrew, which is a different thing to tell somebody.

**Started and never signed up.** Nothing per-show is written until `PUT /signup`, so this left no record anywhere. `show_registration_drafts` is that record — one row per (show, exhibitor), `started_at` and `last_opened_at` and nothing else.

| | |
| --- | --- |
| Written by | `POST /shows/{id}/register/draft`, fired by `RegisterShowForm` on mount. Idempotent; only moves `last_opened_at` on a return visit |
| Deleted by | `PUT /signup` (in the same transaction as the row that supersedes it) and `DELETE /shows/{id}/register/draft`, which is the card's *Not entering this show* |
| Read by | `GET /my-shows/` → `started`, a **separate array** from `shows`: a draft has no bill, no back number and no entries, and folding it in would mean a card of zeroes reading as a $0.00 registration — `shows` is also what the profile's Show History tab renders as shows the exhibitor competed in |
| Filtered to | PUBLISHED shows with no `show_entries` row. Registration closes with that status, so a bookmark on anything else points at a form that would turn them away; and any `show_entries` row already puts the show in `shows` with a record of its own |

**Not a `show_entries` shell row**, which is the obvious place to put it and the wrong one. A NULL `registered_at` row is what the office creates while adding a late entry by hand, and it is what the desk draws its roster from — writing one when somebody merely opens a form would fill the roster with window-shoppers and inflate the "no back number" and "no entries" counts the office works down. The desk's roster is people the show is expecting; this is people who looked.

**No progress column.** How far they got is derived on read from `profile_checklist` and their horse count — the same answers the registration screen itself renders and `PUT /signup` refuses on, so the card cannot claim somebody is further along than the endpoint thinks. A stored step would have gone stale the first time they completed their profile from `/profile` instead. What is *not* derivable, and is the whole content of the row, is that they were looking at this show.

**The dismiss is not decoration, and it deletes.** The bookmark is written when the screen opens, so somebody who clicked Register to see what the classes cost gets one too; without a way to say no, My Shows fills with shows they are not entering and stops being read. Deleting rather than marking is deliberate — opening the form again is somebody changing their mind, and the honest answer then is to bookmark it again rather than to remember that they once said no.



### An Automatic Charge May Name Its Classes

`show_fee_classes` (migration 137). **No rows means the whole schedule** — the ordinary case, and what every fee at every show had before this. Rows narrow the charge: every count it multiplies is taken over those classes alone, and an exhibitor who entered none of them owes nothing for that line.

It exists because "not a club-sanctioned class" (migration 131) was the only scope the app had, and a real catalogue is drawn far finer. The MNSPHC bill carries an *APHA Youth class* rate, an *All Breed WSCA* rate, an *MNSPHC All Breed* rate and two All Day fees split Open/Amateur against Youth. All five are automatic units, so all five billed every exhibitor whatever they entered — one $36 amateur class came out at **$552**.

- Set in **Class Fees** on Show Fees, under *Choose which classes use the fee* on an All Day fee or a leftover per-class one (`ShowChargesEditor`). The endpoint refuses a list on a reserved fee (billed from a booked quantity) or a flat price (billed to nobody).
- **Every fee quoted "per class" offers the list, with every class ticked by default** — `per_entry`, `per_judge_per_entry`, and a leftover `per_class_per_horse` row (`billing.PER_CLASS_FEE_UNITS`). **Club-sanctioned and futurity classes are never offered**, and billing leaves them out of both per-class charges, so *Select all* charges exactly what the list shows. The manager narrows a fee by unticking. A new All Day fee opens on its list; a fee that loads already starts closed. Every class ticked is saved as no rows, so it keeps covering classes added later; ticking the last unticked box goes back to that. Every class unticked cannot be saved, and stops the step's Next with the error rather than being dropped.
- On `per_entry` and `per_judge_per_entry` the list narrows the charge, and the show bill prints it under a narrowed fee (*Classes 1–3, 7*); a fee on every class prints nothing extra. A leftover `per_class_per_horse` row bills nobody and says so on the row.
- **Boarding Fees no longer offers the per-class units or lists those rows** — they are on Show Fees, beside the list that may narrow them.
- A per-horse or per-exhibitor charge offers no list. A row that already carries one from before keeps it on screen until cleared, because billing still honours it.
- **Narrows, never widens.** Migration 131's exclusion still applies on top, so ticking a WSCA class into the breed body's own assessment does not make the assessment reach it.
- `charge_lines` reports each line's **own** counts (`horse_count`, `entry_count`, `is_scoped`), not the exhibitor's, or the arithmetic printed on the bill would not foot.

**Two things scoping does not fix, and both were part of the same $552.** A class rate stated both on the class row and as a *per class* fee charges twice — `per_entry` bills now — so a class is priced in one place or the other. And an **All Day fee** replaces class entry fees rather than adding to them. Since migration 186 it is a cap the app applies itself — the office's own rule, the All Day fee whenever the class entry fees it covers come to more — priced per horse or per exhibitor, per show day or for the whole show, over its own class list. See [design/billing.md](design/billing.md) on units moving between billing families.

## My Shows and the Bill

`GET /my-shows/` ([backend/routers/my_shows.py](../backend/routers/my_shows.py)) returns every show the calling exhibitor signed up for **or** has an entry in, each with an itemized bill from `build_bill()` and a result summary. One endpoint backs three surfaces so they cannot drift:

| Surface | Route | Reads |
| --- | --- | --- |
| My Shows | `/my-shows` | The bill per show. No roll-up across shows — see below |
| My Show Entries | `/dashboard` | Classes and placings (via `/dashboard/exhibitor/{id}`), with buttons back to the show page and the full class schedule |
| Show History | `/profile?tab=history` | Past shows, each linking back to the show, its results, and its schedule |

**"Due at this show" is per show, and lives on the show.** My Shows used to carry a roll-up across every upcoming show at the top of the page. Nobody is ever asked for that number: the office collects per show, against a back number, and "you owe $940 across four weekends" cannot be handed to anyone at a desk. The figure moved to `/shows/[id]/details`, next to the dates and venue it is owed for, with the itemised version one click below at `/shows/[id]/my-bill`. Both render the shared `DueAtShow` over `loadMyShowBill()`, so the headline a reader arrives with is the headline they land on. Each My Shows card still totals its own show through `ShowBillBreakdown`.

The app never collects payment — the bill is what the show office will collect, reported back. What the office actually collected is recorded on the other side of the same money, in Financials below.

## Financials

`/admin/shows/[id]/financials` is the show office's view of the money: what has been billed, what has been recorded as collected, and who still owes. Backed by `GET /shows/{id}/financials` ([backend/routers/show_financials.py](../backend/routers/show_financials.py)).

The landing page is a **summary**, with two buttons to the working screens — **Exhibitors** and **Reports**:

| Block | Shows |
| --- | --- |
| Exhibitors / Reports buttons | The two working screens. Exhibitors carries an "N owing" badge |
| Money | Billed, collected, outstanding, and how many accounts are settled |
| Side pots | Buy-ins, payout pool, and the show's cut — reported apart from the accounts |

Registration counts and the revenue-by-category breakdown are **not** on this page. Both are reports (`registrations`, `revenue-summary`) where they can also be printed and exported, and carrying a second copy on the summary meant two places to keep telling the same story.

Every figure comes from `build_bill()` per account, then `summarize_accounts()`. Nothing is re-derived in SQL, so the total quoted here and the bill the exhibitor reads on My Shows are the same computation.

**The figures keep themselves current.** Both Financials screens refresh on tab focus and on a 30-second interval while visible. Recording a payment already refreshes the page it was recorded on, and navigating between the two screens already refetches — this covers the case those do not: a totals screen left open at the desk while a second staff member takes money elsewhere. The Exhibitors page holds off while an account row is expanded, so the list cannot reorder under someone mid-entry.

### Exhibitors — accounts and payment entry

`/admin/shows/[id]/financials/exhibitors` is the working screen: every account with its itemized bill, payment history, and the record-a-payment form, filtered on Owing / Settled / All and searchable by name or back number. It reads the same `GET /shows/{id}/financials` payload as the summary, through a shared loader.

Split from the summary because the two answer different questions. The summary answers "how did the show do" — a set of totals read at a glance. This answers "who do I chase, and here is the check they just handed me" — a list that is scrolled and typed into. Keeping the list under the totals meant scrolling past every exhibitor at the show to reach anything below it.

Staff expand an account and record what they took: amount, method (`cash` / `check` / `card` / `other`; a Venmo, Zelle or wire goes under `other`, named in the reference), an optional reference like a check number, the day it was received, and a note. **This records a payment; it does not process one** — no card is handled and no processor is called. Where the show's company takes payments online (GaitDesk Pro, its own Stripe account connected on My Organizations), an exhibitor can also pay their balance from What I Owe; that payment appears on their account on its own, marked *Paid online* (method `card`, or `transfer` for a bank payment; `transfer` is not offered to the office), with any card fee the exhibitor paid shown beside it and not credited to the bill. See `docs/design/payments.md`.

- The `show_entries` row is created if it does not exist. A secretary can be handed a check before back numbers are assigned, and refusing the payment until the roster catches up would push the record back onto paper.
- **A refund is a negative amount**, entered via "Refund instead" on the same form. It stays on the account as a negative line rather than editing away the original payment, so the day still reconciles against what actually moved.
- **Remove** is for a row typed in error, not for giving money back. It is an inline confirmation, per the project's delete convention.
- Outstanding counts only what is owed. Overpayments are reported separately as credit and are never netted off the arrears figure — one exhibitor paying twice does not reduce what anyone else owes.

### Reports

`/admin/shows/[id]/financials/reports` lists what the registry in [backend/financial_reports.py](../backend/financial_reports.py) can produce: revenue summary, outstanding balances, registrations, payments received, the adjustments log (every credit and charge the office added, with who added it and when — kept off the exhibitor's bill), stalls/shavings/camping sold, **Stall Requests & Groups** (migration 216: WSCA's group stalling form filled in from the bookings — each stalling group's members in stall order with who leads and who pays, then everybody else with a stall or a stabling request; each row's horses entered, the stalls on that exhibitor's bill by period, the saddle club where the show keeps club points, the request, arrival and departure, and the stall checks — a group's once, on its first row; the group's notes for the stalling coordinator underneath), and side pot money. Each renders through one generic table with CSV export and print.

A report is a slug, a title, and a builder returning columns and rows — so adding one is a function in `_REPORTS` and nothing else. Reports are built from the payload the overview already assembled and never query, so a report cannot quote a different number than the screen it was opened from.

Because payments land on an *account* rather than on individual charges, collections cannot be split by revenue category. The revenue summary says so rather than inventing an allocation.

Access is the show-office tier — ADMIN, or the SHOW_SECRETARY / SHOW_MANAGER assigned to that show. `SCRIBE` and `GATE_STEWARD` are excluded; see "Who May See The Money" in [auth.md](auth.md).

## Patterns

A pattern class is ridden to a pattern the judge sets, and exhibitors want it in hand before they walk to the gate. The office adds each one at `/admin/shows/[id]/patterns` (migration 146), which is what makes it available to exhibitors, and — optionally — picks it for its classes in the class list below (one dropdown per class, or *Set all* for a whole discipline). Exhibitors view or download it from the show's **Patterns** page, which lists every pattern with the classes it is used in and, for a signed-in exhibitor, their own classes' patterns first; a class with a pattern also gets a **Pattern** button beside it on the class schedule.

- **The in-gate copy is still the official one.** Migration 120 recorded when the judge posts a pattern at the gate and declined to store the pattern itself, because a second copy could disagree with the one exhibitors walked. Shows were already e-mailing and posting patterns ahead, so the upload is here — but posting at the gate is still recorded on the gate screen (`classes.pattern_posted_at`), and an upload a week before is not a posting and does not set it.
- **When a judge changes a pattern, replace the file; do not delete and re-upload.** *Replace file* keeps the pattern's classes and moves its time, and every reader prints **Changed {time}**, which is what tells somebody who opened Thursday's copy that there is a new one. Files are served `no-cache` so a phone does not keep the old one.
- **A class runs one pattern.** Picking a pattern for a class takes it off whichever pattern it had.
- **Patterns are public**, like the schedule — read at the rail, often by somebody who never signed in. Only the show office (ADMIN, or a manager or secretary assigned to the show) can add, change or remove one. The gate steward sees an **Open pattern** link beside the posting control.

## Scribe Flow

1. Scribe opens `/scribe`.
2. They see only assigned, non-draft shows.
3. On an active show, class cards link to the scribe form.
4. The form rendered depends on the class's `score_type`:
   - `placement` (default, rail and halter classes) - scribe taps a place per horse; tie support via duplicate place numbers.
   - `pattern` (showmanship, horsemanship, equitation, trail, reining, etc.) - scribe enters each judge-aggregated score; the backend recomputes placings (highest score wins) and the UI shows derived placings live.
   - `time` (barrels, poles, stake race) - same as pattern but lowest time wins.
5. **Entry autosaves.** There is no Save button — changes commit on a short settle, with an "All changes saved" indicator. A failed save stays on screen with the values intact.
6. **Results are a draft until posted.** Everything entered is visible to show staff only. Nothing appears on the public `/results` and class results pages until the scribe presses **Post Results to Live**. Non-contiguous placings prompt a gap warning at that point — not while typing, where gaps are normal.
7. After posting, the class reads "Live — edits post immediately": corrections go straight to the public screens and are recorded in the audit history.
8. DQ entries are listed at the bottom and do not receive a place.
9. Audit rows are written for `placement` classes when a place changes **on a posted class**. Draft edits are not audited (there is no published value to have changed), and pattern/time classes do not audit derived placings (the score is the editorial value, not the placing).

Entry is finger-first for a tablet in the ring: rows are tap-selectable, a pad docks at the bottom, and the OS keyboard is suppressed. Placement classes get a 1..N place grid, pattern classes get half-point steppers that start from the base score of 70, and timed classes get a digit keypad.

## Class Scoring Type

Classes are tagged with a `score_type` in the class editor (`/admin/shows/[id]/classes`):

| Type | When to use | What gets entered | How placings are decided |
| --- | --- | --- | --- |
| `placement` | Rail classes, halter, color, lead line | Place number per entry | Manual entry (today's behavior) |
| `pattern` | Showmanship, horsemanship, equitation, trail, reining, western/ranch riding, longe line | Numerical judge score (~70 baseline) | Highest score wins; ties share a place |
| `time` | Barrel racing, pole bending, stake race | Time in seconds | Lowest time wins; ties share a place |

Single classes created through `CreateClassForm` or the Schedule Builder inherit `score_type` from the selected division's `default_score_type`.

## Side Pots (Divisional Jackpots)

Side pots are money pools that span multiple classes within a show - analogous to division jackpots run alongside pattern-class divisions like Showmanship 13&U / 14-17 / 18-34 / 35-49 / 50+. The pot is the show's to run, and a class it bundles carries the buy-in: **entering one of a pot's classes means being in the pot** (*A Side Pot's Classes Come With The Buy-In*, below). What is elective is which classes the show bundles — an exhibitor who enters none of them owes nothing.

```mermaid
flowchart LR
    pot["side_pots"]
    bundles["side_pot_classes"]
    potentries["side_pot_entries"]
    classes["classes"]
    results["results"]
    payouts["side_pot_payouts"]

    pot --> bundles --> classes
    pot --> potentries
    potentries --> results
    pot -- "settle" --> payouts
```

### Lifecycle

| Status | Meaning |
| --- | --- |
| `open` | Accepting entries and edits |
| `closed` | Soft-closed; entries frozen but not yet paid out (optional intermediate state) |
| `settled` | Payouts written; pot is locked from further edits |

Settling is one-way; reopening a pot is not currently supported.

### Configuration

- **`scoring_method`**: `sum_placings` (lowest sum wins, works for any class type), `sum_scores` (highest sum wins, requires every bundled class to be `pattern` or `time`), or `fastest_time` (migration 205: a barrel or pole sidepot — every bundled class timed, bought into **one run at a time**, ranked on that run's time, lowest first, and paid in Ds).
- **`added_money_cents`**: money the show adds to the pool on top of the buy-ins' payback ("$1,000 Added"). Any pot.
- **`d_count` / `d_split_ms` / `d_percents`** (time pots): how many Ds, how far apart their lines are behind the fastest time (500 = half-second splits), and each D's share of the pool, fastest first. Each D pays places by `payout_schedule`; money a D cannot pay — no runners, or fewer than its paid places — is spread over the Ds that have runners by their shares. Standings group the runs by D and show each D's line and what it pays.
- **`eligibility_rule`**: `all_classes` requires a result in every bundled class to be ranked; `any_class` lets missing classes count as last place + 1.
- **`payout_schedule`**: JSONB map keyed by paid-entry count band, e.g. `{"1-3":[100], "4-7":[70,30], "8-15":[60,30,10], "16+":[40,25,15,12,8]}`. Defaults are seeded by the API; producers can override per pot.
- **Tie breaking**: `most 1sts -> most 2nds -> most 3rds ...`. If still tied, entries split the combined share evenly. Rounding remainder goes to first place.

### Operational Flow

1. Secretary creates a pot at `/admin/shows/[id]/side-pots`, picks classes (the picker hides classes that do not match the scoring method). Class selection is editable afterwards on the pot's **Settings** screen.
2. On **Side Pot Entries** (`/admin/shows/[id]/side-pots/[potId]/entries`) the secretary picks an exhibitor from the show's roster (`GET .../side-pots/{potId}/roster`, sent as `show_entry_id`) — or, for a pot paid on time, a **run** from the entries in its classes (`GET .../side-pots/{potId}/runs`, sent as `entry_id`): a rider on two horses can buy in either or both, each a buy-in on their bill, and buying in is never a condition of entering the class. One entry covers every bundled class, and whoever is already in is filtered out of the picker. There is no paid tick: buy-ins settle with the exhibitor's bill at the end of the show, so `paid` defaults to true and everyone in the pot funds the pool.
3. **Standings** (`/admin/shows/[id]/side-pots/[potId]/standings`) shows live ranking + projected payouts as the underlying class results land. Refresh button re-runs the computation.
4. Once results are final, secretary clicks **Settle** on that same Standings screen — it freezes exactly the table above the button. The backend writes one `side_pot_payouts` row per eligible entry (place + cents) and locks the pot.
5. The frozen payouts table then appears below the ranking for handoff to whoever cuts checks.

The total pool is `entry_fee_cents * paid count`; payout pool applies `payback_percent` to the total. Since `paid` now defaults to true, that is every entry in the pot. The column, the "Unpaid" flag in standings, and `PATCH .../entries/{id}` all remain for pots created while the desk ticked buy-ins off one at a time — an unpaid row is ranked but funds nothing.

### A Side Pot's Classes Come With The Buy-In

**Entering a class an open pot bundles requires being in that pot.** Both entry doors enforce it and refuse with `409 SIDE_POT_REQUIRED`; the rule is [backend/side_pot_membership.py](../backend/side_pot_membership.py), read by `POST /shows/{id}/classes/{cid}/entries` and `POST /shows/{id}/register`. Bundling a class is the show saying the jackpot is part of it — before this, being in a pot was purely elective, the desk ticked people in afterwards, and an exhibitor could not join one at all, so a show running a jackpot over its ranch riding classes had no way to say so.

The shape of the rule is where the care is:

- **At least one covering pot, never all of them.** A class two open pots have bundled is a choice the show meant somebody to make — a $25 jackpot and a $100 jackpot over the same classes is a real thing — and requiring both would charge two buy-ins for one entry. With one covering pot, which is the ordinary case, the readings coincide.
- **A `settled` or `closed` pot never obliges.** `POST .../side-pots/{id}/entries` refuses to add to a settled pot, so requiring it would leave the class unenterable by any route — a refusal nothing at the show could clear, which is exactly the case of a late entry into a class whose pot has already paid out.
- **Membership is per `show_entries` row, not per class entry.** One buy-in covers every class the pot names, so the second class in it asks for nothing.
- **The opt-in travels with the entry.** `side_pot_ids` on the entry request buys in inside the same transaction, because a pot joined by a separate call before a rejected entry is money owed for a class nobody is in. It is checked, not trusted: a pot from another show, a pot that is not open, or a pot covering none of the classes being entered is a 422 rather than a silent drop — a buy-in for something nobody entered is a charge the exhibitor never chose.
- **A caller with no roster row is told to fix that first** (`SHOW_ENTRY_REQUIRED`), since the buy-in hangs off `show_entries`.

### Scratching Gives The Buy-In Back

The other half of the same rule. If entering a pot's class is what buys somebody in, scratching their last class in it is what takes them out — `release_scratched_pots`, called by **both** deletion doors (`DELETE /shows/{id}/classes/{cid}/entries/{eid}` and `DELETE /shows/{id}/register/entries/{eid}`) after the delete is flushed. A rule only one door honoured would mean a buy-in that survives or not depending on who pressed the button.

It is safe to do silently because **nothing at a show is paid until it settles**: pot money rides on the exhibitor's show bill, so there is no collected payment to strand, and leaving the row would bill a jackpot to somebody who is no longer in one. Three things narrow it, each a way of not clearing a row somebody meant to keep:

- **Only pots that bundled the scratched class.** A buy-in in some other pot — including a legacy one with no entries behind it — is not this deletion's business, and clearing it as a side effect would be a surprise.
- **Only where nothing of that pot is left.** One buy-in covers every class the pot names, so scratching one of six leaves the other five backing it. The check reads the exhibitor's *whole* remaining entry list, which is what makes a second horse still entered in a pattern class count.
- **Only an `open` pot.** A settled pot's buy-in funds a pool whose payouts are written; a closed one was frozen deliberately.

The flush before the read is load-bearing: read before it, the scratched entry still counts and nothing is ever released.

### The Buy-In Is On The Bill

A pot buy-in is a line on the exhibitor's show bill (`billing.side_pot_lines`), and that is a reversal worth knowing about. Pot money used to be kept out of `build_bill` deliberately, on the grounds that folding it into a balance would make Financials disagree with the bill the exhibitor reads on My Shows — which only held while the two read different things, and both read `build_bill`.

What changed underneath that reasoning is the rule above. While being in a pot was elective, the buy-in was a decision somebody made on the pot's own screen and could see there. Now that entering a bundled class *is* the buy-in, it is a charge nobody separately chose — and a charge nobody chose has to appear on the bill they are handed. Until this it appeared on none: the desk's old Side Pots section printing `$10.00 buy-in` per pot was the only place the money was visible anywhere, so removing that section left an exhibitor committed to a charge no screen showed.

Two details decide which pots charge:

- **One buy-in per pot, however many of its classes were entered.** Membership hangs off the `show_entries` row, so a pot bundling six classes bills once.
- **Every pot they are in charges, whatever its status and whatever `paid` says.** Status decides whether a pot may *oblige* an entry; it says nothing about whether a membership already taken is owed — a pot settled on the Saturday was funded by exactly these buy-ins. And `paid` is a flag the UI never sets, so billing only the unpaid rows would move the bill by a figure nothing on any screen explains. `paid` is about the *pool*: an unpaid row is money the office is still chasing, which the bill must go on asking for and the pool must not pay out.

So on the Financials screen, each pot's `buy_ins_cents` and the pot money inside `billed_cents` are **the same money answering two questions** — what the pot will pay out, and what the exhibitor owes. They are not to be added together, and the apparent duplication is not to be resolved by removing either.

Both entry forms ask for the buy-in in the same press — see the desk's *AddEntryForm* above and `shows/[id]/register/AddClassEntry.tsx`, which names each pot with its buy-in and, on the exhibitor's side, says that the money settles with their show bill. The exhibitor's class payload carries `side_pots` per class (`joined` marking one they are already in) for exactly this; the desk's carries `class_ids` on each pot. The screens are the affordance and the endpoints are the enforcement, the same division as everywhere else here.

## Futurities

A **futurity** is a named programme inside a show with its own classes, its own
tiered entry fee, an entry deadline, and Hi-Point awards. It is reached both as
**the Futurities & Side Pots setup step** (side pots are set up on the same step, each declined on its own) and from the **Futurities** tile on the show dashboard —
`/admin/shows/[id]/futurities` either way — and is a hub over four working
screens: Settings, Entries, Hi-Point divisions, and Standings, the same split
the side pot hub uses.

An earlier version of this document argued it was deliberately *not* a wizard
step, on the grounds that setup is answered once and closed while a futurity
takes entries and is worked alongside the desk. Half of that holds. Defining the
programme — its deadline, its categories, its classes, the words on its entry
form — is setup, and is done while the show is being built; taking entries and
reading standings is desk work that happens later. Classes are exactly the same
shape and are Step 4. So the programme is a step and the entries are not, which
is why the route did not move: the step is a signpost in the flow, not a
relocation.

| Screen | What it does |
| --- | --- |
| Settings | The whole entry form. Name, deadline (date, time and printed zone label), late fee, member / non-member office fee, the entry categories and what qualifies for each, an optional club membership for sale, which of the show's classes belong to the futurity, whether the horse's foaling date / sire / dam are required, the award / rules / refund notices, and the release. |
| Entries | Enroll a horse, pick its category, record a membership bought and who is showing if not the owner. Shows what each entrant is charged, how many futurity classes their horse is actually in, and which horses are missing the details the form asks for. |
| Hi-Point | Award brackets, what the champion and reserve receive, and which classes count toward each — either *always counts*, or *best of a named group*. |
| Standings | Computed on read from the placings on file. Nothing is materialized; a futurity has no settle step, because the awards are saddles and buckles rather than a money pool. |

### The words on the entry form

Migration 107 modelled what a futurity charges. Migration 109 added what it
*says*: `entry_deadline_time` + `entry_deadline_timezone` (display precision —
the biller still reads the date), `award_notice`, `rules_notice`,
`entry_instructions`, `refund_policy`, and `requires_horse_pedigree`. All free
text, because the words belong to the club running the futurity. Everything set
here is printed on the generated show bill and on the exhibitor's entry screen,
which is the point: a paper form that stated the rules and an app that quietly
took the money would not be the same transaction.

Two things on the form are neither money nor prose:

- **The optional club membership** (`futurity_membership_options`) is sold by the
  futurity at the moment of enrollment and charged once. It is **not** the same
  question as `futurity_entries.is_member`, which decides which office fee
  applies: that follows a card the entrant already holds. Somebody joining on the
  day pays the non-member office fee *and* the membership, which is what the
  paper form charges them.
- **Who is showing the horse** (`futurity_entries.shown_by_name`) — "exhibitor if
  different than owner". Free text, because the person showing a two-year-old is
  often a trainer or a youth with no account here. Named `shown_by_name` rather
  than `exhibitor_name` because every payload carrying it also carries the
  account holder's name.

`requires_horse_pedigree` (default true) is asked for and enforced **only on the
exhibitor's own door**: they own the horse and can add its foaling date, sire and
dam in a minute. Staff enrolling at the counter are never blocked — the shortfall
is reported on the entries screen as `missing_horse_details` instead, because
refusing an entry at the desk does not produce the sire's name.

### The release

The release on a futurity entry form is a `show_waivers` row with `futurity_id`
set (migration 109), not a column on the futurity. Scoping an existing waiver
reuses everything that already works: typed signatures at sign-up, the desk's
*Signed release on file* tick for a paper copy, and the outstanding counts on My
Shows and the desk checklist.

What `futurity_id` narrows is *who is asked*. Only exhibitors with an enrollment
in that futurity are counted or chased — `GET /shows/{id}/waivers` returns it to
everybody with `applies_to_me` false, since somebody deciding whether to enter is
entitled to read what they would be agreeing to. Signing is deliberately not
gated on being enrolled: signing then entering is the order the paper form runs
in.

It is written on the futurity's Settings screen, alongside the rest of its entry
form, and appears read-only in the desk's paperwork list marked with the futurity
it belongs to.

Exhibitors enter through `/shows/[id]/register`, which shows the show's
futurities below the classes and stalls sections. Enrolling requires a completed
show sign-up (`409 SHOW_SIGNUP_REQUIRED`) and is open while the show is
`PUBLISHED`. Class entries stay open once the show is `ACTIVE`, but a
futurity entry does not — so a live show's class door refuses a futurity class the
horse has no futurity entry in (`FUTURITY_ENTRY_REQUIRED`) and the office takes
the futurity entry.

### A Futurity Entry Comes With Its Classes

A futurity class carries `entry_fee_cents = 0` and the futurity entry is what prices it, so the two facts are useless apart. They were nonetheless entirely independent, and it went wrong in both directions.

A futurity entry with **no** futurity class still owed the office fee — `billing.futurity_lines` charges it per enrollment — for a programme the horse was judged in nothing of. And the desk, which is where the rest of that exhibitor's money is worked, could only *link out* to the futurity screen to clear it. From the other end, scratching the last futurity class left the futurity entry behind, still charging, with nothing to say why.

`backend/futurity_enrollment.py` closes both, deliberately in the same shape as the side pot rule above:

- **Enrolling requires a class.** `POST .../futurities/{id}/entries` and the exhibitor's `POST /register/futurities` both refuse with `409 FUTURITY_CLASS_REQUIRED` when the horse is in none of the futurity's classes.
- **The enroll form books them in the same press.** It posts each ticked class to the ordinary class-entry endpoint first — the one place an entry is validated against association rules, closed classes and any side pot buy-in it obliges — then files the futurity entry. **Classes first is deliberate**: the failure it can leave behind is a horse entered and unenrolled, which every desk screen already flags in as many words, where the reverse leaves the bare futurity entry this rule exists to remove.
- **Scratching the last of them releases it.** `release_scratched_enrollments`, at both deletion doors, beside `release_scratched_pots`.
- **The desk can withdraw one.** Each futurity line on the exhibitor panel carries a **Withdraw** with inline confirmation. The class entries stay — withdrawing a futurity entry does not scratch anything, it leaves those classes entered and unpriced, which the panel flags immediately underneath as an unenrolled horse.
- **The exhibitor's Withdraw scratches the classes too.** `DELETE /shows/{id}/register/futurities/{id}` takes the horse out of that futurity's classes in the same press, each under the exhibitor's own scratch rules (one refusal refuses the lot), then runs the same pot and futurity releases as the scratch door. Leaving the classes behind, as the desk does, kept the horse showing in $0 futurity classes with the category charge gone from the bill and nobody at the desk asked to look. The futurity step's confirmation names the classes it scratches (`entered_classes` on each of the caller's futurity entries in `GET .../register/futurities`).
- **At an office-only show the exhibitor's futurity step is closed** (`self_entry.futurity_entry_open`, `shows.self_entry_closes = 'office_only'`): `POST` and `DELETE .../register/futurities` refuse with `403 CLASS_ENTRY_CLOSED`, and the step lists the horse's futurity entries read-only. The office enters the futurity classes and files the futurity entry in one press on the futurity's Entries screen.

**The key is the horse, not the roster row.** That is the one place this departs from a side pot, whose membership hangs off `show_entries`: two horses of one exhibitor in the same futurity are two futurity entries, and scratching one horse's last class must not take the other's with it.

Enrollments filed before this rule may still carry zero classes and bill the office fee alone. Nothing rewrites them — that is exactly what the desk's Withdraw is for.

### What an enrollment costs

    tier rate x futurity classes entered
        + office fee
        + late fee x classes
        + the club membership bought with the entry, if any

computed once, in `billing.futurity_charge_cents`. Two consequences are worth
knowing before touching any of it:

- **A futurity class carries `entry_fee_cents = 0`.** The tier supplies the
  per-class price. A priced futurity class is charged twice — once in the bill's
  class lines and once in its futurity lines. The futurity screens warn about
  it; nothing corrects it, because the fix belongs on the class.
- **Lateness is decided by `entered_at`,** the day the enrollment was taken, and
  never by today. This is the same rule reservations follow through
  `fee_rate_cents`.

Hi-Point scoring reuses the side pot vocabulary — `sum_placings` (lowest total
wins) or `sum_scores` (highest total wins) — because the app has no points
table. `best_of_group` is what expresses "all three pleasure classes may be
entered, but only the one scoring highest counts": classes sharing a
`group_name` inside a division contribute exactly one result between them. An
entrant missing a counting class is listed unplaced rather than dropped, since
"who still needs a class" is what the office asks of that screen.

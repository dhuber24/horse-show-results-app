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

Show creation runs through a ten-step wizard. Each step is a separate route, reachable from every other through the tab bar described below, and none of them blocks the rest — secretaries can come back later via the setup hub at `/admin/shows/[id]/setup`, which shows per-step completion derived from data presence (judges count, lodging-fee codes, class-fee units, class count, sanctioning count, futurity count, how many scored classes carry a card, and whether the published show bill is a bill yet). A completed step's badge reads **Edit**, not "Done": the row is still a link, so the badge names what clicking it does.

**Leaving a step saves it.** Every step used to end in a Save button, and moving on without pressing it lost whatever had been typed — silently, because walking the wizard looks like progress rather than like discarding a form. `setup/_lib/StepAutosave.tsx` turns that round: a step's client registers a `flush`, and every control that leaves the step (the footer's Back / Next, and every tab) awaits it before navigating. Two rules keep it safe on forms that already had Save buttons — **a flush that throws stops the navigation**, because the step's error is on screen at that point and carrying somebody forward from a 422 is the loss this replaces; and **a flush must be a no-op when nothing is dirty**, because these fire on every press of every tab and an unconditional write would rewrite a step somebody only passed through. Lodging and Sanctioning keep their Save buttons, which are now a second door onto the same function.

**Leaving any other way asks first.** A breadcrumb, the Navbar, a link in the page, or the browser's Back with unsaved work on the page opens a dialog — stay, leave without saving, or (where the step can save itself) save and leave — and a reload or a closed tab gets the browser's own prompt. **Every step saves itself on the way out** — Step 1's details, a judge picked or typed in, a futurity or side pot being created, Paperwork's requirements and a waiver being added, the Scoring step's bulk bar with a method chosen and Apply not pressed — and a save that fails stays on the step and scrolls its reason into view, since Next is at the foot of the page and the error at the head of the form. A new thing too incomplete to create (a judge missing a name, a futurity or pot with no name, a pot with no class, a fee with no amount) is not created on a guess: Next asks — stay, or leave without it. Step 1's staff section is the exception: an email typed there is an invitation or a grant of access, and Next does not send one. See "Every other way off a page" in [design/show-setup.md](design/show-setup.md).

**A show set up from its show bill carries notes** (migration 189): it is created as a draft filled in as far as the bill allows, and its office notes (Step 1) list what was read with a doubt, grouped by the step that edits it — nothing waits on an Accept, and publishing is not held. See [showbill-import.md](showbill-import.md).

The hub and every step page read those counts from one helper, `setup/_lib/fetchStepCounts.ts`, so the tab bar on a step page and the checklist on the hub cannot disagree about what is done.

### The Tab Bar, And What It Replaced

`_wizard/WizardStepper.tsx` renders the ten steps as **tabs that wrap**, with **All steps** leading and pointing at the hub. It was a numbered rail — `1 ─ 2 ─ 3 …` on one `overflow-x-auto` line — and at nine steps with their labels that line is about 1,000px wide, so on every screen this app is used on, steps five onwards sat off the right-hand edge with nothing to say they existed. A manager who wanted Fees had to scroll a strip they had no reason to think scrolled, or go back to the hub. Wrapping puts every step one press from every other: two rows on a laptop, four on a phone. The wizard has an order; nobody walks it in order twice.

Three details are load-bearing:

- **It is navigation, not a tab widget.** Each tab is a route, so the markup is a `<nav>` of links with `aria-current="step"` on the one you are on — not `role="tablist"` / `role="tab"`, which would promise a screen reader a panel relationship that does not exist. The tab you are on is a `<span>` rather than a link: it goes nowhere, and a control that reloads the page you are already on would flush and discard for nothing.
- **Sticky only from `sm` up.** Pinned to the top of a phone, a four-row tab bar is half the viewport, which is the opposite of getting somebody to the work. The site header is static, so at desktop widths the bar pins to `top: 0` with nothing to collide with.
- **`stepName()` lives in `_wizard/steps.ts`, not beside the tab bar.** `StepLayout` is a server component and `WizardStepper` is a client one; exporting a plain helper from a `'use client'` module and calling it on the server is a *runtime* error ("Attempted to call stepName() from the server"), which neither `tsc` nor ESLint catches — the page renders an error boundary instead. Shared helpers between the two belong in the plain module.

The hub passes `current="hub"`, not `"basic"`: on the hub no step is open, and a tab bar that filled in Basics would tell somebody they are on a step they have not opened. `/admin/shows/new` passes `hubHref={null}` — the show does not exist yet, which is also why every step there is an unlinked preview.

### Skipping A Step

A step nobody is required to complete offers a **skip** at the *top*, above the form (`StepLayout`'s `skip` prop: a `label` and a `note`). It used to sit at the bottom, as one more button in a footer row that already held Back, Setup hub and Next — so the manager who most needed it, the one this step is not their show's business at all, found out only after reading the whole screen for something to fill in. It goes where the Next link goes; what it adds is being told, on the step, that walking past is an answer rather than an omission they will be chased about.

Two rules decide where one appears:

- **Only while the step is empty.** A show that has set a futurity up is not skipping anything, and the control would be offering to walk past work already done. Each page passes `skip={…}` conditionally on its own count.
- **Only where leaving it empty is a supported answer.** Judges, Lodging, Sanctioning, Futurities & Side Pots, Fees and Scoring have one. **Basics, the Class Builder and the Show Bill do not** — a show with no classes is not a show (`PUBLISHED` requires one), and telling somebody otherwise in a button is worse than silence. The Show Bill is last and has no next step to skip to.

The `label` names the *answer* ("Skip — no club sanctioning"), not the act of leaving: bare *Skip* reads as putting a job off rather than as recording that there is none. The `note` beside it says what skipping costs, which is the half a manager cannot work out from the screen — that a per-judge fee quotes nothing until a panel exists, that an unmarked class scores the way it always did, that what a class costs is set on the class rather than here.

**A skip is recorded, and a skipped step folds away** (migration 154, `show_setup_skips`). Pressing it used to be a link to the next step and nothing more, so a show that runs no futurity carried that step — and its dashboard tile — at full size for the rest of its life, looking like work nobody had done. Now the answer is stored, and it counts only while the step is still empty: add something to a skipped step and it comes back on its own, with no undo to find. A skipped step collapses behind an *N skipped* toggle in the tab bar and to one dashed line on the hub, Back and Next walk past it, and standing on it says so and offers *Bring this step back*. **Futurities & Side Pots is two features on one step**, so each is also declined on its own inside it — a show may well run a futurity and no jackpot — and the step folds away only when both are. A declined feature greys out its tile on the show dashboard, with a link back to the step, rather than vanishing.

The footer is Back and Next alone now. Its **Setup hub** button went when the tab bar grew an **All steps** tab: same destination, same flush, and the footer is for walking the flow one step at a time. Which is also why Step 10 reads **Done — back to the show →** where the others read Next: with the hub button gone, the last step's footer would otherwise have been a lone Back button, and a wizard whose final screen only goes backwards is one people leave through the browser.

Eligible to start the wizard: `ADMIN`, `SHOW_MANAGER`, `SHOW_SECRETARY`. A new show runs under its creator's company (`shows.company_id`, migration 156) and that company's managers and secretaries work it with no per-show row; somebody in two clubs, or an ADMIN, chooses the company on Step 1, and only a show with no company gives its creator a `show_managers` / `show_secretaries` row. Step 1's staff section is where everything else happens — see `docs/auth.md`, *Who Works A Show From The Office*.

**Not every step lives under `/setup`, and not everything under `/setup` is a step.** Step 1 is `/admin/shows/[id]/edit`, Step 4 is `/admin/shows/[id]/classes`, Step 6 (Futurities & Side Pots) is `/admin/shows/[id]/futurities` and Step 8 is `/admin/shows/[id]/classes/judging`, because all four are deep-linked from elsewhere and were screens before the wizard reached them. `/admin/shows/[id]/classes/sanctioning` runs the other way — it is a redirect, not a step, and its screen is now part of Step 5. A step is a position in a flow, not a folder; `StepLayout` is what makes a route a step, and it is the same component in all ten.

**The steps that need a class schedule come after the one that builds it.** Sanctioning was Step 3, before there were any classes — so two of its three questions could not be answered there and had been scattered: what a club charges per class sat in a box on the fees step, and which classes it approves sat on a screen hanging off the class list. Judge Cards was a notice at the top of the class wizard for the same reason. Both are now steps after the Class Builder, in the order the answers come. **Fees follows them for the same reason read the other way**: the fees step quotes what the clubs and the futurity charge, and narrows a fee to some classes, so it needs Sanctioning, Futurities and the schedule to exist first. The order is 4 Class Builder, 5 Sanctioning, 6 Futurities, 7 Fees.

| Step | Route | What it does |
| --- | --- | --- |
| 1. Basics & Staff | `/admin/shows/new`, then `/admin/shows/[id]/edit` | Name, show type, dates, venue; **the show's rings and arenas** (*Rings & arenas*, `RingsSection`, migration 204): a ring added here at a show with a venue is kept with the venue, and the next show there starts with the venue's list, with *Use at this show* for any it does not run; **the two registration questions** every show answers (migration 159) — *the last day exhibitors can sign up online* and *until when exhibitors can enter and scratch their own classes* (until each class starts, until the show starts, or never — the show office makes every class change, `office_only`, migration 185), asked by `RegistrationQuestions` on both forms, required to create a show on the new-show form and to publish one everywhere, and what the step's tick waits on; and **everyone who works the show**. The company that runs it and its managers and secretaries come first (`ShowCompanyStaff`, `routers/show_company_staff.py`): the company's own staff list, so adding somebody there is a request an admin approves and removing somebody takes them off every show the company runs, with *Change company* for its staff; a show with no company asks which company runs it. Beneath it, one card **from outside the company** lists everybody hired for this show alone, each with their role: managers and secretaries (`show_managers` / `show_secretaries`, picked from `GET /users/by-role`), scribes (`show_scribes`) and gate stewards (`show_gate_stewards`, picked from the company's crew, or anybody for an admin). *Pick existing* lists all four roles and adds to the table the account's role names; *Invite someone new* sends an email-token invite (`POST /user-invites`) as a scribe, gate steward or show secretary, the office's choice. Accepting puts them on this show; a scribe or gate steward also joins the company's crew, while a secretary stays a guest, in their own company like any secretary account, and is never added to the show's company (that is the company staff list above). The admin-only *Create a secretary* with a typed password is gone: a secretary is invited like everybody else; a show with no company titles the card *Show staff*. Deciding who runs a show is part of setting it up, so there is no separate Show Staff screen; `/admin/shows/[id]/staff` redirects here. The clinic tick and the APHA zone carry **no explanatory text** on the form: the people filling it in run shows and already know what a zone or a clinic means, and what each field changes is written down in `docs/apha.md` and reported on the APHA readiness panel — not restated under the box. |
| 2. Judges | `/admin/shows/[id]/setup/judges` | Reuses `JudgesEditor` — **picks** judges from the `judges` registry (`GET /judges/`) and assigns them with `POST /shows/{id}/judges`. Name, contact details, and association cards are displayed read-only from the registry; show setup cannot edit them. A judge who isn't in the registry yet is added to it (`POST /judges/`) and assigned in one step. Offers **Skip — add judges later** while the panel is empty, whose note names the one thing that waits on it: a club or show fee priced per judge quotes nothing until there is a panel to multiply by. |
| 3. Lodging & Boarding | `/admin/shows/[id]/setup/lodging` | Opens on **Stalls & move-in** — the stall periods, the only place move-in is set: each a name, a move-in and a move-out day with optional hours, and its own optional **Early Move-In Pass** (a tick box, a price per stall or per exhibitor, when pass holders move in from and, optionally, until — `show_fees.move_in_end_*`, migration 203 — and notes), the first period's move-in being when stalls open (`shows.stalls_open_*`, migrations 181 and 194–196), and each period's **stall prices** — a box, a tie and a tack stall, each priced on its own (blank for one it does not offer) with an optional early price until one reserve-by day — which exhibitors book by type at sign-up — and each period's own move-in notes for exhibitors — and **Maps**, a stall map and an RV / camping map uploaded as files (`show_documents` `STALL_MAP` / `RV_MAP`, migration 182) that save the moment one is chosen. Exhibitors read both on Show Details; move-in is also on the show bill and beside the arrival date at sign-up. Then the shavings slot (`show_fees` code `shavings`, plus a `shows.shavings_ban_outside` policy bool); **Camping / electrical hook-up**, a list of options the office names, each with its own price, charged per night, per day or once per spot, an optional early rate and notes — WSCA sells full-show, Wed–Fri and Fri–Mon electrical at three prices — the first coded `camping`, each further one `camping_<name>` (`lib/camping.ts`); and **Parking & permits**, a list the same shape — a parking permit, a side-by-side, an additional vehicle — priced per permit or per day, coded `permit_<name>` (`lib/permits.ts`), which exhibitors book under their own *Parking & permits* heading at sign-up. Both lists are `OptionListCard`. Each slot also takes an optional **early rate** — a cheaper amount plus a "reserve by" date and, optionally, an hour (`show_fees.early_amount_cents` / `early_deadline`, migration 092; `early_deadline_time`, migration 190 — printed as local time on the sign-up form and the show bill, while the rate still turns on the day). The camping slot is camping *and* the electrical hook-up, with a choice of how it is charged: per night, per day, or one price for the whole show (`per_night` / `per_day` / `per_show`, migrations 108 and 111). A free-text notes field carries "electric included" or similar. **Each slot is its own card under its own heading** — all three used to share one box, separated only by a small grey label above each unit picker, so a note or a minimum typed against one line read as though it applied to the line above it. An early-arrival or late-departure hook-up is another camping option; an early-arrival *stall* is the Early Move-In Pass; anything else goes on the full boarding fee schedule at `/admin/shows/[id]/fees/boarding`, which a slot links to when it is holding a unit these slots do not offer. Keeps its Save button, and leaving the step presses it. Offers **Skip — nothing to book here** while no lodging fee exists: a day-haul show that sells no stalls, shavings or camping needs none of these, and the note says so as well as pointing out that what a *class* costs is set in the Class Builder. |
| 4. Class Builder | `/admin/shows/[id]/classes` | Build the class schedule — the single-screen Class Builder documented below, or the per-association importers. Once the show has two rings (set up on Step 1), each class has a *Ring* picker and ticked classes can be moved to a ring together. The grid's own columns and rows (disciplines and divisions) are added from a panel over it; they were two steps in front of it until they were collapsed in, because neither is read anywhere else in setup and a show is no closer to having a schedule for having named either. Longest job in setting a show up, which is exactly why it is a step in the flow rather than an errand to remember from the dashboard. Route unchanged, so per-class deep links still work. It used to carry two yellow notices at the top, one linking to Sanctioned Classes and one to Judging Cards; both are steps of their own now (5 and 8), which the stepper already shows and the Next link already walks into. A banner pointing at the next step is a second door, and these sat above the wizard somebody came to the page to use. |
| 5. Sanctioning | `/admin/shows/[id]/setup/sanctioning` | **All three questions a club sanction asks, on one screen.** Pick zero or more clubs from `sanctioned_associations` (NSBA, WSCA, MNSPHC …); set what each charges **and how** — an amount plus a unit, per class entered / per exhibitor / per horse / per judge per horse / per judge per exhibitor (`show_sanctioning.fee_unit`, migration 133); tick the classes each one approves. Each club's class list toggles between **All** and **Ticked**, the text filter narrowing whichever view is showing: ticking a 172-row schedule and checking the twenty-one rows you ticked are different jobs, and only the second can be read down against a paper show bill. Wraps `PUT /shows/{id}/sanctioning` (which replaces the full set — membership and rates together) then `PUT /shows/{id}/classes/sanctioning/{association_id}` per club whose class list changed; that order matters, because designating a class for a club the show does not carry is a 404. One Save for the step, and leaving the step saves it. The "+ Request new sanctioned club" link expands the request form on demand (`POST /sanctioned-association-requests`) — admin reviews via `POST /sanctioned-association-requests/{id}/review`. Optional, and it says so: **Skip — no club sanctioning**. This was Step 3, before any classes existed, with its fee in a box on the fees step and its class designation on a screen hanging off the class list — three screens for one decision, none of which charges anybody on its own, visited in an order nothing told you. |
| 6. Futurities & Side Pots | `/admin/shows/[id]/futurities` | Optional; most shows run neither, and each is declined on its own. Side pots are the same `SidePotsManager` the dashboard's Side Pots page runs on the day. **+ Add futurity** captures the whole published entry form — deadline (to the minute), late fee, office fee by membership, the entry categories and what qualifies for each, an optional club membership for sale, which classes belong to the programme, the award / rules / refund notices, and the release entrants sign. After the Class Builder on purpose: a futurity is defined by which classes belong to it, and there is nothing to pick from until the schedule exists. Route unchanged, so the dashboard tile still reaches it. Offers **Skip — no futurity at this show** while the show has none. |
| 7. Show Fees | `/admin/shows/[id]/setup/fees` | **After Sanctioning and Futurities**, so it closes with an **Below items were already priced in previous steps.** panel (`setup/fees/EarlierFees.tsx`): each club's rate and unit with its approved-class count, and each futurity's categories, office fee and late fee — read-only, with a link back to the step that sets them, so this is the one screen showing the whole of what an exhibitor is billed. That panel sits **below** the Class Fees box: it is reference, and when it opened the step it put a screen of figures the manager cannot edit here between them and the box they came to fill in. The step used to come before the Class Builder, when the class-scope picker on a fee was always empty for a show set up in order. Everything that is a class fee lives in one **Class Fees** box (`components/ShowChargesEditor.tsx`) — no class fee is set up anywhere else, and after this change nothing else is on the step at all. There is no dedicated "Standard class fee" slot any more; a show that priced one keeps the row, now just an ordinary, renamable line in the list. **+ Add a fee** opens a blank row **above the list**, and the row it creates lands at the top too (`sort_order` below every existing row) — a new fee appearing at the foot of a dozen others is one nobody sees they just made. Every row carries a **Note for the show bill**, printed under that fee on the published bill: it is where a scope or an arithmetic the row cannot express itself gets written down. What a row actually charges ("$45 × 4 judges = $180 for each horse they enter") is the unit picker's tooltip, not a line of prose repeated under every fee. There are **no quick-add presets** any more — six pre-named chips (office fees split by horse and by judge, the assessment, an all-day pass, a jackpot) read as fees the show already had, and two were the same unit under two names. A side pot's buy-in is set on the side pot itself, over only the classes bundled into it — not here, where a *per class* row charges every entry. A fee **quoted per class** (*per class*, *per judge, per class*) carries *Choose which classes use the fee* — every class ticked under **Select all** by default, unticked to narrow it; see "An Automatic Charge May Name Its Classes" below. Per-horse and per-exhibitor charges show no class list. Named charges are priced per class, per exhibitor, per horse, per judge per horse, per judge per exhibitor, or per judge per class (migrations 112, 125; the units are `per_entry` and `per_judge_per_entry` internally) — every one of those six counts only the breed association's own classes, and the two per-class ones also skip futurity classes, unconditionally, the same way the assessment always did; there is nothing to opt into or check. These automatic units are the only fee lines that actually bill, via `billing.charge_lines`; matched by *unit* rather than by code, because a manager names them, and charged to everyone who has entered a class rather than booked like a stall. The office charge is simply one of these rows (migration 132). The same editor is what `/admin/shows/[id]/fees/entry` renders, folded into that screen's single outer box alongside the **per-class pricing** table — the latter can bulk-fill a default price across every still-unpriced breed-association class in one action, skipping club-sanctioned, qualification-only and futurity classes on purpose. **The unit vocabulary says "class", not "entry"**: `per_entry` renders as *per class* and `percent_of_entry` as *% of class fee* (`UNIT_LABEL` in `lib/fee-units.ts`) — a show fee is charged against a class, which is the word on every show bill, and "per entry" beside "per judge, per class" was two names for one thing. The column values are untouched. **Two things left this step**: the *Club Sanctioned Fees* box, to Step 5 where the clubs are picked and their classes designated; and the *Save & continue to Classes* button, which once the sanctioning amounts moved wrote nothing at all — every class fee above it already saves a row at a time — so it was a Save button that saved nothing beside a Next link that goes to the same place. A **futurity slot used to sit here and does not any more** (migration 107): one amount cannot say that the same class costs $75, $100 or $150 depending on the entrant's category. What stays is one line saying where sanctioning and futurities live, and the offer to delete a leftover `futurity` fee row, which is a `show_fees` row on this show and so is genuinely this step's business — a show carrying both bills its futurity entrants twice. Offers **Skip — no show fees** while the box is empty. *Per class* charges once per class entered in its ticked classes, on top of any price on the class row itself, so a class is priced in one place or the other; *per class, per horse* is withdrawn, because two horses in one class are already two entries. |
| 8. Scoring | `/admin/shows/[id]/classes/judging` | The show's **high-point chart** (a template, or Custom, kept as the show's own — migration 153; *No high point at this show* greys out the dashboard tile), then **how every class is placed** — Placing, Scored / Numeric, Equitation / Pattern or Timed (`classes.card_type`, migration 155), set a ticked list at a time, each class defaulting to the card its discipline implies — and, for a scored or equitation card, which sheet the scribe marks: which card each scored class is marked on (`classes.judging_system_id`, migration 122), and what each card asks the judge for. A step rather than a notice at the top of the Class Builder: it is a per-class designation made once the schedule exists, exactly like club sanctioning and a futurity's class list, and this screen is the only place the card shapes are explained — which a secretary choosing between three of them needs in front of them. Only `pattern` and `time` classes appear; a rail class is placed, not scored. Each pick saves immediately, so there is nothing for the step's autosave to flush. Offers **Skip — score by total**, because leaving a class unset is a supported answer: it then scores exactly as it did before cards existed. Route unchanged, the same way Step 1 stays on `/edit`. |
| 9. Show Bill | `/admin/shows/[id]/setup/showbill` | Which show bill exhibitors see. **Showbill generated by GaitDesk** is the default — drawn from the judges, classes, fees and policies the eight steps before it set, so it updates itself when any of them change — and carries **Preview the show bill as exhibitors will see it** beside it. **Our own show bill, uploaded** publishes a PDF or image the show supplies instead (migration 127), with an **Upload** (or **Replace**) button beside it and, once a file is on record, one line under the option giving its name, size, upload date, whether it is published, and View / Remove. That replaced a whole section below the choice — a heading, a paragraph of accepted formats (now the button's tooltip), a file input and a file card — for what is one button and one line. Uploading and publishing are still two separate presses: a manager comparing their club's PDF against the generated bill can put it on file and look at it without every exhibitor's Show Bill button changing underneath them. The radio for the uploaded bill is disabled until a file exists (`PUT /shows/{id}/showbill-source` 422s the same case anyway), and removing the file puts the show back on the generated bill in the same transaction. Last in the flow because the show bill is what every step before it adds up to. |

Sanctioning associations are distinct from breed `show_types` — see `docs/database.md`. The breed `show_type` is set once on the show row at creation and drives breed-specific rules; sanctioning is a per-show overlay that adds points eligibility (and an optional fee) without changing the show's primary type.

That fee is charged **only on the classes the club actually approves** (`class_sanctioning`, migration 113). All three facts — the club, its rate, and its class list — are now set on Step 5, in that order, because none of the three charges anybody on its own: a $3 per-class fee against zero approved classes is indistinguishable from a working sanction, and that used to be invisible across three screens. Each club's row states the arithmetic as it is set ("$3.00 × 21 approved classes = $63.00 on an entry in every one", or "$45.00 × 4 judges = $180.00 for each horse they enter in its 21 approved classes") and says outright when it has no fee set. A dual-sanctioned class carries both clubs' fees.

**The rate has a unit** (migration 133), chosen from the same list Step 7 offers on the show's own class fees: per class entered (`per_entry`, the default and what every club charged before this), per exhibitor, per horse, or either of the last two multiplied by the judge panel. `per_judge_per_entry` is not on the list — that is the breed body's own per-entry assessment and lives in the show's fee catalog. Whichever is picked, the count is taken over that club's approved classes only: a `per_horse` club charges for the horses that entered *its* classes, and an exhibitor who entered none of them owes it nothing. The two units that multiply by the panel need judges assigned, and the step says so outright when there are none rather than letting a manager discover it on somebody's bill. On the bill itself, a `per_entry` club's money rides on each class line as it always has, and the others appear as their own itemised line with the arithmetic spelled out.

### The Show Bill: Generated Or Uploaded

The app has always drawn the show bill from the show's own records —
`/shows/[id]/showbill` — and that remains the default and the recommendation. A generated bill cannot fall
out of date with the schedule it describes: a secretary who adds a class or
moves a fee has already updated it.

Step 10 adds the other option (migration 127). The reason is not laziness on the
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

Which health documents a show requires (`shows.requires_coggins` / `requires_health_certificate` + window / `requires_vaccination` + window + notes, migration 097) and the waivers exhibitors sign (`show_waivers`, migration 099) are set in **two places that render the same screen**: setup **Step 9** at `/admin/shows/[id]/setup/paperwork`, and `/admin/shows/[id]/desk/paperwork`, reached from a button on the registration desk.

Both were right at different moments, which is why there are two. The **first** answer is given while the show is being built — a manager setting a show up is asking "what do I require of an exhibitor?" right then, and for a while the wizard did not ask, so the only screen that did was one they had no reason to open yet. Every answer **after** that comes from the registration side, which is where a wrong one is discovered: the checklist asking for a document this show does not want, or not asking for one it does. Putting the switch beside the checklist means the person who notices can fix it without walking back through setup.

What there is exactly one of is the implementation — `PaperworkClient`, `PATCH /shows/{id}` and `/shows/{id}/waivers`. The step sits **before the Show Bill** because the bill prints these requirements, the same ordering rule that puts Sanctioning and Futurities before Fees, and it ticks done unconditionally because every show requires a Coggins from the moment it is created.

Coggins defaults on; CVI and vaccinations are opt-in, because they follow from state lines and venue rules rather than from the breed association. Waiver text is free-form — it comes from the venue's insurer or the fair board, and this app has no business supplying it.

Once something is required the step asks a second question: **must the exhibitor produce the original at the counter?** (`shows.requires_physical_document_check`, migration 138). Which papers a show requires and whether it wants to see them are different questions, and the desk had been answering the second one for itself — every required document produced an inspection sign-off counted as outstanding, whether or not that show ever meant to look at paper. It defaults true, which is what every show already did. Unticked, the health rows are still listed and still signable — the office may record a paper it is handed, and that still clears the flag — they simply stop counting as paperwork the desk owes, and the desk prints a line saying so where the rows are.

That question now sits on its own card, **Checked at the registration desk**, with the other three things the desk signs off on: **membership cards**, **horse registration papers** and the **horse's age** (`shows.requires_membership_card_check`, `requires_horse_age_check`, `requires_registration_papers_check`, migration 160). Plenty of shows never look at registration papers during class registration, and every one of them was handed a red row per horse per association. Each is ticked by default, which is what every show did before. Untick one and it comes off the desk entirely — no row on any exhibitor's panel and nothing in the outstanding count — and a sign-off already recorded comes back if it is ticked again. The health originals are the exception that keeps its rows, for the reason above.

Every waiver added here is **required**. The form used to offer the choice, and an optional waiver is a row nobody chases and nobody can tell from one somebody forgot to chase; a show that only wants something read publishes it on the show bill. `show_waivers.is_required` stays, because rows filed before this and a futurity's own release may still be optional, and the list marks those.

## Class Setup Origins

The old per-show Standard Library matrix picker (`MatrixSetupClient`, `POST /shows/{show_id}/setup/apply`) was removed when the wizard shipped. Per-show divisions, sections, division-section memberships, and classes are now created via the Class Builder — setup Step 4, `/admin/shows/[id]/classes` — either manually or via the Schedule Builder / Standard Library quick-start documented below. The `/standard-setup/catalog` endpoint and the `standard_classes` / `standard_division_sections` tables remain in place and are still used by the Classes-page importers.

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
- Demographic splits (Open / Amateur / Youth / SPB) for APHA are still tracked per entry via `entries.apha_division`, not at the section or division level. Sections are about age/skill brackets at the class level, not entry-level eligibility.

## Class Setup Wizard

`ClassWizardClient` (`/admin/shows/[id]/classes`, every show type) is **one screen**: the grid, the things it is drawn from, and the schedule it produces. Its UI contract:

- **There is no step, and no panel, for disciplines and divisions — they are the picker's own columns and rows.** It ran as three parts behind a *Step N of 3* progress bar — pick the riding styles and save, pick the brackets and save, and only then reach the grid that crosses the two. A discipline is a **column** of that grid and a division is a **row** of it, neither is read anywhere else in setup, and a show is no closer to having a schedule for having named either: three screens to answer one question. The **Quick Class Picker** draws every column and row the show could use — its own, merged with its show type's standard library — so a show with nothing set up at all opens on a full grid (26 × 18 on APHA) and the first thing anybody does is click the class they want.
- **A cell creates whatever it needs.** Clicking `(Division × Discipline)` where the show has no row for either creates the discipline, the division and the class, in that order, on the one click. `axisIdFor` carries a `known` map across the whole drain, so sweeping six cells down a column the show has never used creates that column **once**; ids come out of the bulk create's own response rather than a re-read, and each axis the drain opened is re-read once at the end. Names go to `/disciplines/bulk` and `/divisions/bulk` rather than the single create, because bulk is what infers a discipline's score type from its name — and a class inherits its score type from its discipline, so guessing it on the client would be guessing how every class in that column is judged. A new division is wired to every discipline the show has; a new discipline needs no matching backfill, since `POST /shows/{id}/classes` upserts the `(discipline, division)` membership as it creates the class.
- **Both axes are alphabetical**, as are the by-name form's two pickers. `sort_order` means nothing for a library name the show has not used, and a thirty-name axis is read by hunting for a name.
- **The × on a heading appears in one case only** (`AxisRemove`): a show row with no classes whose name the standard library does not carry. A library name is a column whether or not the show has a row for it, so removing that row would change nothing on screen; a row with classes is refused by the endpoint, and its classes are what somebody actually means to delete. What is left is a name somebody typed themselves whose classes have since gone — an extra column nothing else can clear. **How many classes use a row is counted from the loaded class list**, not read off the axis endpoint's `class_count`, which a class delete does not refresh.
- **Three buttons stacked at the top, and the picker folds.** *+ Add Class*, *+ Add a Grand & Reserve Class*, then *Quick Class Picker* — a column rather than a row, in the order somebody reaches for them: naming a class is the deliberate one-off, and the picker is the bulk tool underneath. The stack is an `inline-flex` column so all three match the widest label instead of running ragged. **Which of the picker and the class list is open depends on whether the show has a schedule yet**: a show with no classes opens on the picker, since there is nothing to read and the picker is what builds one; a show with classes opens on the class list, with the picker folded away rather than pushing a hundred rows below the fold. Read once on mount, so folding either is not overruled by the next class added. `DualScrollBox` caps the open picker at 70vh. **Both forms open above the picker**, not below it: under a grid capped at 70vh a form was off the bottom of the screen, and the button read as having done nothing.
- **The step opens with three bullets, not a paragraph.** What the picker is for, that the right day is chosen when adding classes, and that a created class is reordered by dragging. *Must Qualify* had a fourth bullet here and lost it — it is explained where it is used, on the line above the class list, which also says a class with entries cannot be deleted. It replaced a block of prose that explained the grid's geometry — which the grid itself shows — and named the standard library, which nobody has to know to use it. Naming it was the only thing `standardLibraryLabel` was ever for, so the page no longer computes one — the library itself is still fetched and still merged into the axes.
- **No footer of its own.** Everything on the screen saves on the press that makes it, and the step's Back / Next is `StepLayout`'s, directly below. The bar that used to be here walked the three inner parts; with one screen its only remaining button went where the footer underneath it already goes.
- **The picker sits above the schedule.** Clicking a `(Division × Discipline)` cell creates the class immediately. The grid scrolls inside its own box (capped at 70vh) so the **discipline row and the division column stay pinned** while it scrolls — `position: sticky` only pins to the nearest scrolling ancestor, and a box that scrolls sideways already is one — and a **second horizontal scrollbar runs along its top edge**, kept in step with the box's own (`DualScrollBox`), because the bottom one is below the fold on any grid wide enough to need it. Cells use separate borders: a collapsed border belongs to the table and scrolls away from a sticky cell.
- **+ Add Class**, with an *+ Add a Grand & Reserve Class* shortcut below it, both in the top button stack. The picker names every class "{Discipline} {Division}", which no championship class is, so there was nowhere to add one. Its two pickers offer the same alphabetical options the grid's axes do, library names included, and `resolveAxisPair` creates whatever rows the save needs. They also each end in **+ Add a new …**, which reveals a name box beside the select; that name is held **locally** and only written on the save that uses it, so a form somebody filled in and closed leaves no column behind. The select never takes `__add__` as its value — it snaps back to the last real option rather than sitting on one that names nothing — and a locally-typed name is merged by key once it becomes real, or the list would carry it twice. The form takes discipline, division, day, the name, **where in the day it runs** (after any class that day — a Grand & Reserve class belongs straight after the classes it calls back from, and dragging it there down a hundred-row list is the job nobody finishes) and **Must qualify**. The shortcut opens on Halter with the name started, Must qualify ticked, and the class placed after the last class that day in the same cell. A qualifying class does not mark its grid cell ✓, so adding one never hides the ordinary class for that cell. **Saving closes the form**, opens the class list, clears any search that would have hidden the new row and scrolls to it — the point of the form is the class it produces, and it used to stay open over a folded list reporting the save in a line of text.
- **One class of a name per day.** The Add button is disabled, with the clashing class named, when that day already runs a class of that name — pressing the Grand & Reserve shortcut twice suggests the same name twice, and the grid's own cell lock never covered the by-name form. The screen is the affordance: `POST /shows/{id}/classes` refuses it (409) whoever asks. Keyed on the name rather than the grid cell, so "Grand & Reserve Amateur Mares" and "…Geldings" can share a cell and a day — see [design/show-setup.md](design/show-setup.md).
- **Must qualify is a checkbox, and unticked is open entry.** The line above the list reads *"Select Must qualify for classes that exhibitors must qualify for; i.e. Grand & Reserve classes. A class cannot be deleted if there are current entries in it."* Each row of the *Classes added* list carries it (saved optimistically, per row). It replaced a *by qualification* badge beside an *Open entry* / *By qualification* toggle link, two labels for one yes/no.
- **The whole class row is the drag handle, so tap and hold anywhere on it starts a reorder.** It used to be the ⠿ alone — about ten pixels of target on the phone a desk is actually worked from, which made the long-press drag `@hello-pangea/dnd` already supports effectively unreachable. The ⠿ stays as the visual cue and the row carries `touch-action: none` so a press that is becoming a drag does not scroll the page instead. Safe with a checkbox and a Delete button inside it: the library refuses to start a drag whose event began on an interactive element, so those still do what they say.
- **The class list is searchable and sweepable.** A search box filters it on name, class number and day together (every term must match), and each row carries a tick box: *Tick all N shown*, then one **Delete selected** with inline confirmation, posting to `POST /shows/{id}/classes/bulk-delete`. A show runs to hundreds of classes, and clearing a mis-built stretch of one was a delete and a whole-show renumber per row. **A class with entries cannot be ticked** — its box is disabled and its entry count sits beside the name — and the endpoint refuses the whole sweep if one slips through. Filtering turns dragging off, with a line saying so: a drop index into a list with rows filtered out of it moves the wrong classes.
- **The class list stays a column on a wide screen, and a row's Delete asks first.** The step is full width on the desktop layout for the picker's grid, and the list under it was too — a class's name at one edge of the monitor and its *Must qualify* and *Delete* at the other, so a secretary could not tell which class number a Delete belonged to. The list is held to `max-w-3xl`, each row shades under the pointer and keyboard focus, and **Delete turns the row red and asks *Delete #N?* — Yes, delete / Cancel** in place. It used to delete on the press, and since a delete renumbers the show, a slip onto the neighbouring row removed the wrong class and moved the number of the one meant.
- **Leaving the step waits for the cells still saving.** The finish button used to be disabled while the create queue drained; there is no finish button now, so the step registers a `StepAutosave` flush that waits for the queue to empty before Back / Next navigates (capped, so a request that never returns cannot trap somebody on the step). The flush waits on the queue rather than on "the drain promise": a click can legitimately start a *new* drain while the previous one is finishing its closing refresh, so there is no one promise to hold — see [design/show-setup.md](design/show-setup.md).
- **Changing the show's dates strands the classes already built, and the step says so at the top.** Moving a show is an ordinary thing to do mid-setup and `PATCH /shows/{id}` takes it without a word: a class keeps the day it was built on. Two things then hid the result. The grid draws a column per **current** show day, so a stranded class marks no cell; and `PATCH /classes/{id}` checks `class_date` against the show, so *every* edit to one is refused with "Class date must be between …" — including edits that have nothing to do with the date. The schedule simply looked short, and the classes could be neither found nor fixed. So the step opens with a warning naming each of them, its day, and a **Move to…** picker of the show's current days; the show days a class of that name already runs on are offered disabled, because `update_class` does not re-check the one-class-per-name-per-day rule and moving one there would slip a duplicate past it from the side. A class that genuinely no longer belongs is deleted from the class list below instead. **The strays are ticked and swept**, the same shape as the class list's own bulk delete: a tick box per row, *Tick all N*, and one day picker that moves every ticked class together — the sweep sitting **above** the rows, beside the *Tick all* that fills it, rather than under them, because it is what somebody does *to* the list and a list of forty strays put it off the bottom of the warning — a show moved a week strands its whole schedule, and re-dating forty classes a row at a time is the job nobody finishes. Two rules keep the sweep honest against the one-name-per-day rule the endpoint does not re-check. A day any ticked class clashes with is **offered disabled**, counting how many; and ticking **two classes of the same name** disables the sweep outright with a line saying which — no day can take both, so every option dead would say "nothing works" without saying why. There is no bulk endpoint and so no transaction: the sweep PATCHes one at a time, **stops at the first refusal, and un-ticks only what landed**, so the ticks left behind are exactly what still has to move and pressing again is the retry. **The date change is saved rather than refused**: the show's dates are the fact that changed, and a manager who has just moved a show is not helped by a form that will not accept the move until they have re-dated forty classes first. **Nothing moves on its own either** — a shortened show has no honest guess at where a class on the dropped day belongs, and a silent shift would re-date a schedule somebody had deliberately laid out.
- **Adding, moving or deleting a class renumbers a hand-built show 1..N** (`_renumber_classes`), the grid and the by-name form alike — **skipping every class entered by qualifying**, which has no number: a show bill does not number its Grand & Reserve classes, and giving one a number put every class after it one off the bill. Ticking or unticking *Must qualify* renumbers too. **A show read off its bill keeps the bill's numbers** (`class_numbers_as_printed`, migration 191): nothing renumbers it, each row's number is a box the office can type over (blank for none), and a class added later takes the next whole number after the highest. See [design/show-setup.md](design/show-setup.md).

## Schedule Builder

The Schedule Builder at `/admin/shows/[id]/classes` lays out a show as a **divisions × sections** matrix:

- Rows are divisions (disciplines).
- Columns are sections (age/skill brackets), plus a "(no section)" column for unbracketed classes — picks in that column are stored under the per-show "Unassigned" section so the class still satisfies the required-both rule.
- Each checked cell materializes one numbered class and also registers the `(division, section)` pair in `division_sections` if it wasn't already a member — the matrix is effectively the secretary declaring "this section applies to this division".
- Class names auto-generate as `"{Section} {Division}"` (e.g. "10 & Under Showmanship") when a real section is paired, or just `"{Division}"` for the Unassigned column.
- `score_type` is taken from the division's `default_score_type` for every class the build creates (with a per-pick override available in the API for advanced use).
- New disciplines or brackets can be added inline from the builder (custom division add form includes a scoring radio; custom section add form is name-only).

## Standard Library Quick-Start

The "Add from Standard Library" action on `/admin/shows/[id]/classes` is the click-pick equivalent of the AQHA/APHA pickers for any show type:

- The picker loads valid standard `(division, section)` pairs from `GET /standard-setup/pairs`, backed by the `standard_division_sections` join table seeded in migrations 064-065. It no longer renders every possible cartesian product, so invalid combinations such as Walk-Trot Halter are filtered out before the secretary sees them.
- The secretary filters by discipline / bracket / search, checks the cells they want, sees a routing-summary panel, and commits.
- On commit, `POST /shows/{id}/classes/from-library` creates any missing per-show Division (with the discipline's `default_score_type`), Section, and `(division, section)` membership; then creates one class per pick named `"{Section} {Discipline}"` with the discipline's scoring type. The picker can assign all created classes to one selected ring, and the schedule is renumbered.
- Each pick already carries division name + score type from `standard_divisions`, so this endpoint skips the name-keyword classifier used by the AQHA/APHA bulk imports.
- Disciplines or brackets that don't appear in the standard library are added on the Setup page; they'll appear here the next time the picker opens.

## The Registration Desk

`/admin/shows/[id]/desk` is where the show office works on an exhibitor. Back numbers, class entries, and paperwork check-in were three screens (`/entries`, `/back-numbers`, `/check-in`) and are one conversation at the counter — somebody walks up, gets a number, says what they are riding and on what, and hands over their papers. Splitting that across three pages meant finding the same person three times, and no page could tell you what was still outstanding on the other two. All three routes now redirect here.

- **Two views, one screen.** *By exhibitor* is the desk flow: a searchable roster on the left with filter chips (no back number, paperwork to check — health problems included, unsigned releases, no classes yet), and the selected person's whole standing on the right. **The roster lists people, not exhibitor records**: a back number lives on the exhibitor record, one per show, so somebody on the desk twice with two numbers is two records sharing a name — usually one left behind when an old account was deleted. `DeskClient` groups by normalised name, the row shows every number (`#24 · #6`), and the panel stacks each record's own panel under a note saying they are separate records. Grouped for display only, never merged — a name is not proof of identity — so the office judges and removes the one that should not be there. *By class* is the program listing — who is entered in what, grouped by show day, with owner/sire/dam. Clicking a name there jumps back to that person's panel. An open class takes entries (**+ Add an exhibitor to this class**, whose exhibitor and horse boxes are searched by name, back number or both — `SearchPicker`; the panel's horse box is the same) and gives them up: **Remove** on a row asks first — naming any side pot buy-in or futurity enrollment the scratch also releases — then scratches it exactly as the panel's Remove does.
- **Entries can be added from either view**, because filling a class is its own job — a secretary working down a short class calling for more riders is thinking about the class, not about each rider's account. `AddEntryForm` is one component with one side pinned: pass the exhibitor and it offers a horse, then a checklist of the classes that horse can still enter — several entered in one press, one request per class, stopping at the first refusal with the rest left ticked — and pass the class and it offers an exhibitor picker. Writing it twice would have meant two copies of the SPB guard, the Novice declaration, and the horse lookup. **It asks for the classes and a horse and nothing else**: the APHA division is read off the class (`apha_division` on the desk's class payload, from `rules.apha.division_for_class`) and stated under the picker, and the relationship to the owner is derived from ownership or the horse link — `POST .../entries` fills both from the same sources, so there is nothing a picker could add but a wrong answer. An expanded class shows the form behind a **+ Add an exhibitor to this class** toggle (one open at a time — with *Expand all* on a 21-class show a form per class is a wall of dropdowns), and it stays open after each save so a queue of riders goes in one after another. Closed classes offer a note instead of the form.
- **The pickers filter to what the backend would accept.** A horse can only be in a class once (`entries_class_horse_uniq`), and only `pattern` classes let one exhibitor ride several — so already-entered horses drop out of the horse list, and already-entered exhibitors drop out of the exhibitor list unless the class is `pattern`. The backend still enforces both; this is the friendlier half.
- **A class in a side pot asks for the buy-in in the same press, and that one is required.** The pot bundles the class, so entering it *is* buying in — see *A Side Pot's Classes Come With The Buy-In* below. The form lists the covering pots with their buy-ins, ticks the one where there is only one (nothing to decide), and disables Enter class until a pot is ticked when there are several. A pot the exhibitor is already in is listed ticked and disabled, which is the answer to "why is this class not asking me for another $50". `side_pot_ids` goes on the entry request so the buy-in and the class commit together.
- **One money line per exhibitor, not two.** Billed, paid, and owing sit on the panel's summary row with a *Record a payment* link straight through to that exhibitor's own account — `/financials/exhibitors?exhibitor=<id>`, which opens their row, switches the filter off *Owing* so a settled account is still shown, and scrolls to it. That row carries a **← {name}'s registration** link back to `/admin/shows/[id]/desk?exhibitor=<id>`, which reopens their panel here: taking money and fixing what it is for are one conversation at the counter, and before this each hop meant finding the same person in a second roster. A second Account block lower down the panel restated the same three figures from the same `build_account` call — two places to read one number, and the reason to scroll for it was a link that belongs next to the figures anyway. The caveat it carried, that side pot buy-ins are not part of that balance, now rides on the side pot count in the same summary row — the Side pots section that held it for a while has gone (below).
- **There is no Side pots section on the panel.** It listed every pot with an *Add to pot* / *In the pot* toggle, and that stopped making sense the moment entering a class an open pot bundles became the buy-in (*A Side Pot's Classes Come With The Buy-In*): the toggle was a second route to what the entry form now does as part of the entry, and the more misleading one, since it could put somebody in a pot whose classes they had never entered. What remains is the count on the summary row, whose `title` names the pots, plus a buy-in line per pot in the Classes section — the money the removed section used to print, now quoted off the bill that charges it (*The Buy-In Is On The Bill*, below) rather than summed in the browser. Adding or removing a buy-in on its own is the pot's own **Side Pot Entries** screen, where the pot is the subject. The desk *payload* is unchanged and must stay so: `side_pots` (with `class_ids`) and each exhibitor's `side_pot_ids` are what the entry form reads to know which classes oblige a buy-in and which pots they are already in. Scratching the last class an exhibitor holds in a pot **releases the buy-in** at both deletion doors (*Scratching Gives The Buy-In Back*, below), so the section's one remaining job — undoing a buy-in whose classes are gone — is done by the scratch itself.
- **The paperwork warnings are jump links, not counts.** *3 paperwork checks outstanding* opens the Paperwork section and scrolls to the first check still owed, naming it in the tooltip; each health line (*Smokin Hot Roxy: No Coggins on file*) goes to that horse's own row, because "no Coggins on file" across three horses is three different pieces of work. The target is ringed for two seconds — on a laptop at the counter, unfolding a long section is not the same as showing somebody the row. Anchors are derived from the check's subject, not its position, since the desk reloads after every save.
- **No show-wide money figure at the top.** The header counts registration work — exhibitors, entries, missing back numbers, paperwork outstanding. What one exhibitor owes stays on their panel, since they may be paying it at this counter; "the show is owed $6,049" is a Financials question and is not part of registering anybody.
- **One read.** `GET /shows/{id}/desk` ([backend/routers/show_desk.py](../backend/routers/show_desk.py)) returns the roster, the class schedule, the side pots, and every exhibitor's entries, pot memberships, paperwork checks, and balance. Clicking down a roster must not fire five requests per exhibitor on venue wifi.
- **The desk computes nothing of its own.** Money comes from `_load_financials` → `billing.build_account`, so the running total read out at the desk is the same number the exhibitor sees on My Shows. Paperwork comes from `build_verification_checklist` in [backend/routers/show_office.py](../backend/routers/show_office.py), so "verified" / "changed since sign-off" / "nothing on file" has one definition. Adding a figure to this screen means calling the thing that already owns it.
- **Nothing on the screen mutates through a desk endpoint.** Every button posts to the endpoint that already owned that job — `POST .../classes/{id}/entries`, `PATCH .../back-numbers`, `POST .../side-pots/{id}/entries`, `POST .../verifications` — so association validation, back-number uniqueness, the closed-class rule, and the settled-pot lock all still apply. A save then re-reads `/desk`.
- **Until GaitDesk has verified the show's company, the desk adds only people who signed up to one of its shows or were typed in there** (migration 180; see "Verified companies" in [design/companies.md](design/companies.md)).
- **`POST /shows/{id}/desk/exhibitors` is the one exception**, and it only creates the roster row those endpoints assume. A back number lives on `show_entries` and a side pot entry points at it, so before this the desk could not give a walk-up a number or put them in a pot without first inventing a class entry for them. `registered_at` stays NULL — this is the shell row, not a sign-up, and the exhibitor still has to sign up before they can self-register for classes. Idempotent. `DELETE /shows/{id}/desk/exhibitors/{id}` (**Remove from this show**) takes a registration off the show however it got there — a self-registration included — along with every class entry, reservation, futurity enrollment and side pot buy-in it booked; see *Cancelling A Registration*.
- **`POST /shows/{id}/desk/exhibitors/new` creates the exhibitor record itself** (migration 140), for somebody the app has never seen. A first and last name is the whole requirement, because that is what is on the paper entry blank being handed across; email and phone are optional, and **no `users` row is created** — a login belongs to the person who will sign in to it, and inventing an address and a password for somebody who has not asked is not the office's business. `created_by_user_id` records the staff member who typed it in, which is what tells this record apart from the accountless seed data the name pickers exclude. **Deliberately not idempotent**, unlike adding an existing exhibitor: two people at one show really can be called Sarah Johnson. **An email is asked about first**, because an address is the person where a name is not: one already on any exhibitor record — the account's sign-in address or an address an office wrote down (`exhibitor_merge.records_with_email`) — is a `409 EMAIL_ON_FILE` naming each record, whether it has an account and whether it is already on this show with its number, and the form offers **Add to this show** or **Open** instead. `acknowledge_email_on_file` creates anyway once staff say it is somebody else, since a youth entered under a parent's address is ordinary. The add form's name search also lists people **already on this show** once a name is typed (*on this show, #6*, opening their panel): leaving them out read "Nobody on file matches that name" directly above *+ Create “Dan Huber”*, which is how the office made a second record of somebody already entered. The horse is a separate press against `POST /shows/{id}/exhibitors/{id}/horses`, offered once the person exists, because most walk-ups already have theirs on file.
- **Two records of one person can be joined** — `POST /shows/{id}/desk/exhibitors/{id}/merge`, over `backend/exhibitor_merge.py`, the same implementation the admin's `POST /exhibitors/{id}/merge` uses. The desk has grouped same-name records under one roster entry since it was built; this is what finally lets staff act on it. At least one of the two must be on this show's roster, and the record in the path is the one that survives. **Two records that both hold accounts are refused at the desk** (`TWO_ACCOUNTS`) and allowed for an admin, because deciding which of somebody's two logins is the real one is not a registration-counter question. `merge_candidates` ranks suggestions and says why: a matching email the office wrote down is the best reason this app can offer, a shared name is no evidence at all, and both are only ever a reason to ask.
- **Access is the show-office tier** — ADMIN, or the SHOW_SECRETARY / SHOW_MANAGER assigned to that show. `SCRIBE` and `GATE_STEWARD` are excluded, as on Financials: the desk carries every exhibitor's balance.
- An exhibitor's classes are listed in the order the show runs them, not by `class_number` — that column is text, so sorting on it puts class 10 ahead of class 3.

## Entries And Back Numbers

- `entries` represent a class-level exhibitor/horse registration.
- **A show numbers its exhibitors, its horses, or each exhibitor on each horse** (`shows.back_number_per`, migrations 161 and 178, asked on Step 1). Numbering horses — APHA SC-160.D — puts a box beside each of the exhibitor's horses on the desk panel instead of one in its header, gives each horse the lowest free number when it is first entered, and lets the exhibitor ask for a number per horse on the class registration screen. A horse shown by two exhibitors has one number. Numbering pairs works the same way on every screen, except that the number is the exhibitor's own on that horse: a horse shown by two exhibitors has two. Every exhibitor-level screen lists all of somebody's numbers (`#112, #113`).
- **`show_entries.back_number` is where an exhibitor's back number lives** — one per exhibitor per show, written by the back-number screen and protected by a unique constraint. At a show that numbers horses it is `show_horse_numbers` instead, and at one that numbers pairs `show_pair_numbers`. `entries.back_number` is an older per-entry column that **nothing writes any more**; it survives only so existing rows and the entry create/update payloads keep working, and it is NULL on every entry created since assignment moved to `show_entries`.
- **The exhibitor may ask for a number, and gets it when it is free** (`show_entries.preferred_back_number`, migration 104). `PUT /shows/{id}/register/back-number` is on the class registration screen: enter a number, and if nothing else at that show holds it, it is issued on the spot. "Can I have 42 again?" is one of the commonest questions a show office fields before a show — it was answered by email and keyed in by hand. This grants rather than queues, because a number nobody else wants is not a decision anyone needs to make; a request that still leaves the exhibitor waiting on a secretary is the old workflow with an extra table. A taken number returns `409 BACK_NUMBER_TAKEN` naming it, so they pick another while they are still on the screen. Only while the show is `PUBLISHED`; once it is `ACTIVE` the numbers are printed and on backs.
- **`preferred_back_number` is what was asked for; `back_number` is what was issued.** They agree in the ordinary case and diverge when the office renumbers, which is the whole reason they are two columns — the desk shows "asked for 42" under the field so staff see it before the exhibitor raises it at the counter. Clearing the request drops the wish and never the number already issued.
- **`POST /shows/{id}/back-numbers/auto-assign` honours requests**, claiming those numbers first and filling everyone else from the lowest number still free. Numbering straight through 1..N would undo every request in one click, and the office would find out at the desk from the exhibitor. It also reserves numbers held by roster rows outside the run, and nulls the target set before refilling it — Postgres checks `UNIQUE (show_id, back_number)` per statement, so reassigning in place can raise on a halfway state where two rows have swapped.
- **Never render `Entry.back_number` directly.** Resolve it — prefer the show-level number (the exhibitor's, the horse's where the show numbers horses, or the exhibitor's on that horse where it numbers pairs), fall back to the legacy column — via `back_numbers_for_show()` / `resolve_back_number()` in [backend/backnumbers.py](../backend/backnumbers.py). Reading the entry column straight through fails silently: no error, just a column of dashes where the numbers should be. That bug shipped on the public class page, the scribe form, the admin entry list, and the gate screen at once, because each read path had made the same assumption independently. `GET /shows/{id}/classes/{classId}/entries/` and the gate endpoints now resolve it server-side, so their consumers get the real number without doing anything.
- The public class page must not overlay back numbers from `/shows/{id}/back-numbers/` — that endpoint is staff-only (`_assert_show_access`) and returns 422 to the unauthenticated spectator pages. It is for the admin back-number screen.
- A class with `status = "CLOSED"` rejects new entries at the backend (`backend/routers/entries.py::create_entry`); the EditClassCard status toggle is how secretaries close a class.
- Association-specific entry validation runs in `backend/rules`. AQHA currently blocks invalid entries when the app can verify the data: missing official AQHA class code, missing AQHA horse registration, missing AQHA exhibitor membership number, youth/select DOB failures, youth stallion entries, junior/senior horse-age mismatches, ranch/VRH minimum-age failures, and 2-year-old performance classes before July 1.

## Paperwork Check-In

What a show secretary physically picks up and reads at the counter. The office records each inspection in the **Paperwork** section of each exhibitor's panel on [the registration desk](#the-registration-desk), plus *Paperwork to check* and *Unsigned releases* roster filters for working the sweep front to back. Backed by [backend/routers/show_office.py](../backend/routers/show_office.py), [backend/routers/show_waivers.py](../backend/routers/show_waivers.py), `show_verifications` (migrations 090, 098), and `show_waivers` (migration 099).

Four sign-offs, from the things staff hold in their hands — each one only where the show's Paperwork step says the desk checks it (migrations 138 and 160):

| Check | Held against | Signed off per |
| --- | --- | --- |
| Horse age | The foaling date printed on the registration papers | Horse |
| Horse registration | Each registration number on the papers | Horse × association |
| Rider membership | Each membership card | Exhibitor × association |
| Health document | The Coggins, CVI, or vaccination record itself — markings and description against the horse | Horse × document type |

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

- APHA and AQHA shows can bulk-add classes from official standard-class catalogs at `/admin/shows/[id]/classes`.
- All show types can bulk-add classes from the **Standard Library** picker (cartesian product of `standard_divisions` × `standard_sections` for the show type) — no typing, no parsing, just check the cells.
- APHA reference data lives in the shared class-code catalog (`association_standard_classes`), loaded by an admin at `/admin/standard-classes` from APHA's published Approved Class Codes PDF.
- AQHA reference data lives in `aqha_standard_classes` and is seeded from `database/seeds/aqha_standard_classes.csv`, which is extracted from the official 2026 AQHA Class Master Listing PDF.
- Imported classes create a `class_associations` row so later validation/export logic can read the association class code from one normalized location.

## AQHA Validation

- Every show on GaitDesk is taken as already approved by its breed body; approval is not tracked. AQHA shows have an `aqha_show_number` field on the show record.
- The AQHA dashboard card at `/admin/shows/[id]` shows the show number plus validation issue counts.
- Backend endpoint `GET /shows/{show_id}/aqha-validation` returns schedule and entry issues with `error` or `warning` severity.
- Errors block entry create/update; warnings are shown in validation summaries but do not block saving today.
- Current AQHA validation is limited to fields the app stores. Owner/lessee membership, AQHA amateur status, Level 1 eligibility, and per-judge show identities still need additional modeling.
- Horse and exhibitor AQHA registration checks match on `associations` (`reg.association_id`), not on the show's `show_type_id` — registration rows have only carried `association_id` since migration 080. The rules layer has no DB access, so callers resolve the id with `get_aqha_association_id()` in `backend/routers/shows.py` and pass it as `context["aqha_association_id"]`. Any new code path that calls `validate_entry` for an AQHA show must supply that key; without it the registration checks are skipped rather than failing. Note that `class_associations` is the exception — it really does key on `show_type_id`.
- AQHA show-management workshop dates are stored on users as `aqha_management_workshop_completed_at`; at least one assigned show manager or show secretary should be current within 3 years of the show start date. The date is entered on a show secretary certified with AQHA, and on no other account.

## Exhibitor Self-Service Flow

- Exhibitors can manage account identity data through user `me` endpoints.
- Exhibitors can maintain contact, emergency, and youth guardian fields through exhibitor profile endpoints.
- Exhibitors can maintain association membership numbers through exhibitor registration endpoints.
- Exhibitor membership-card documents can be tagged to a specific association (`show_type_id`) for multi-association shows.
- Exhibitors can manage horse relationships across owner-linked horses, created horses, and linked horses.

### Horse Access and Ownership Transfer

Adding a horse **somebody else owns** takes that owner's approval, and handing a horse over takes the recipient's acceptance. Both run through `horse_access_requests` (migration 087) and [backend/routers/horse_access.py](../backend/routers/horse_access.py).

- `POST /exhibitors/{id}/linked-horses` still links outright when the horse has **no** owner on the platform (`horses.owner_exhibitor_id IS NULL`) — there is nobody to ask. When it does have an owner, it returns `409 OWNER_APPROVAL_REQUIRED` carrying the owner's name, and the profile screen turns that into an "Ask {owner} for approval" button.
- **Creating the record is not a way around that.** `POST /exhibitors/{id}/created-horses` in ride mode files a horse against somebody else. When the owner named is already on the platform (an exhibitor row with a user account), the caller does not get the horse on their profile outright: `created_by_exhibitor_id` is left NULL and a pending `link` request is opened in the same transaction. The response is a `CreatedHorseResult` — the horse plus `pending_owner_approval`, `approver_name`, and `approval_url` — and the wizard shows the same `ApprovalLinkCallout` the link flow does. When the owner is a brand-new standalone record with no account, nothing changes: there is nobody who could approve, so the caller is attached as before.
- `POST /horse-access-requests` with `kind: 'link'` asks the owner; with `kind: 'transfer'` (owner only, `to_exhibitor_id` required) offers the horse to another **registered user** — transfer targets must have an account, since accepting requires signing in.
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
- Past the last day to sign up online, and while the show runs, the bar becomes *Sign up — message the show office*, rather than a disabled button nobody can interpret. A finished show has no bar.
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

An exhibitor may call off their own registration — *Cancel my registration*, at the foot of the Manage registration page (`/shows/[id]/register`) — **while registration is open and up to the cut-off the show company chose**: *until the show starts* (the default) or *until N days before its first day* (1–90), set on **My Company** by the company's own managers and secretaries, or by a GaitDesk admin on the company's page (`show_companies.self_cancel_days_before`, migration 157). The deadline day itself is still the exhibitor's. Past it, and once the show is running, the show office does it, from the desk. A show with no company yet reads *until the show starts*. The control says which applies — "until August 7, 2027, 14 days before the show" — from the `cancellation` block on the preview, which carries `days_before` and `deadline`. **A cancelled registration then leaves My Shows entirely** — the card, and the show's rows in My Show Entries and Show History, all read from `GET /my-shows/`, which skips it (`my_shows.withdrawn`). The one exception is a show where the office has entered them in a class again since, because that is somebody competing. Signing up again clears the cancellation and brings the show back.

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
- What can be reserved comes from the show's own `show_fees` catalog, filtered by unit: `per_stall`, `per_bag`, `per_night`, `per_day`, `per_show` (`RESERVABLE_FEE_UNITS` in [backend/billing.py](../backend/billing.py)). Prices are the secretary's numbers — there is no second place to configure them, and a show that adds its own per-stall fee is offered automatically. A show that has published no such fees can still be signed up for.
- **Camping is one line item, priced three ways.** `per_night`, `per_day` and `per_show` are how a venue charges for the same spot — a nightly rate, a daily rate, or one charge for the whole show (migrations 108 and 111) — so the picker groups them under a single "Camping & hook-ups" heading and the noun sits against the number being typed: `nights`, `days` or `spots`. They were two headings, which left a whole-show camping spot filed under "For the whole show" and no "Camping" section at all on the shows that sell it that way. The noun-by-the-box is what now guards the hazard the split was there for: booking two *nights* of a $60-for-the-weekend hook-up and being charged $120 — and it is the only guard against the quieter day/night mistake, which is off by one rather than obviously doubled.
- **Early rates.** A fee may carry a discounted `early_amount_cents` available through `early_deadline` (migration 092). The rate is fixed by `show_entry_reservations.reserved_at` — the day that line was booked — not by today, so a booking never reprices itself when the deadline passes. The sign-up screen says which of the three states each fee is in: still open, held from an earlier booking, or expired.
- `shows.shavings_ban_outside` surfaces as a callout on the sign-up screen, since that policy is precisely what makes the shavings count matter. **Stated both ways, always** — a ban in amber, and outside shavings being allowed in green, repeated on the Shavings group next to the quantity box. Only rendering the ban left the permissive case saying nothing at all, and silence is not an answer to "do I need to load six bags into the trailer?" — the exhibitor is packing either way, and the question just moves to a phone call to the show office. Note that the column is `NOT NULL DEFAULT FALSE`, so a show whose secretary never opened the lodging step will state that outside shavings are allowed; if that turns out to be wrong in practice the honest fix is a tri-state, not silence. The policy is also on `/shows/[id]/details` and the show bill — **only where the show sells bedding** (a `per_bag` fee): a show whose Lodging step was skipped sells none, and "bags may also be ordered from the show" would be a promise nobody keeps. It stays off the show menu (`ShowHub`), which carries the show's name, dates, venue and status but no policies — that page is for finding your way around a show, not packing for one.

### Class Registration

**One screen for signing up, and a page of its own for classes.** `/shows/[id]/register` carries every step up to sign-up, as collapsible boxes (`RegistrationSection`) under a stepper (`RegistrationStepper`) and over the running bill, with the cancel control below it. Three of the five are conditional — memberships at a show with no affiliation, stalls at a show that sells no stalls, shavings or camping, futurities at a show that runs none — so the stepper is built from data rather than from a fixed list. The stepper ends in **Classes**, as a link to the class page, and so does a hand-off card under the last step:

| Step | Holds | Backed by |
| --- | --- | --- |
| 1. Your details | The `details` half of the checklist and the personal-details form | `GET /shows/{id}/register/preview` → `profile`, `PATCH /exhibitors/{id}` |
| 2. Your association memberships | The exhibitor's own membership numbers, added and edited in place. **Only at a show with a breed or club affiliation**, and it blocks nothing — see below | `preview` → `registrations` + the `memberships` checklist row, `POST/PATCH/DELETE /exhibitors/{id}/registrations` |
| 3. Your horses | Each horse with its registration warnings, its health warnings, its relationship-to-owner picker, and **Remove** — refused while the horse is entered in a class here, which the row says instead of offering the button | `preview` → `horses`, `PUT .../register/horses/{id}/relationship`, `DELETE /exhibitors/{id}/created-horses/{hid}` or `./linked-horses/{hid}` |
| 4. Stalls, shavings & camping | `ReservationFields` — the fee groups, the stabling request, arrival/departure dates, notes to the office. **Only at a show that sells any of them** (`preview.show.offers_lodging`); elsewhere the horses step's *Sign up & continue* is the sign-up | `GET/PUT /shows/{id}/register/signup` |
| 5. Futurities | Horse, category, membership and **Enter futurity** — only at a show that runs one | `GET/POST /shows/{id}/register/futurities` |
| Classes & back number — **its own page**, `/shows/[id]/register/classes` | Back-number request, entered-class table with inline-confirm removal, the one-class-at-a-time entry form (**a class picker and a horse picker, and nothing else**, with championship classes left off and counted), and the horses whose health records are outstanding (`ClassEntryScreen`) | `GET/POST /shows/{id}/register`, `PUT .../register/back-number` |

Steps 3 and 4 were separate screens with a redirect between them, because they are separate backend calls. That is not a distinction an exhibitor should have to care about — somebody entering a show is doing one job, and bouncing them between screens to finish it is how people end up signed up with no classes. They fold because all of it open at once is a very long page on a phone; collapsed, each header's summary line is the only thing saying where you are, so it carries what is still missing from the details, the horses without papers, the reserved quantities with their total, and the futurity deadline.

**Classes left the wizard for the opposite reason.** Signing up is done once; classes are added and dropped for weeks, and coming back to add the Saturday meant walking through every box above to reach the last one. So the class page has its own *Add/Drop Classes* tile on the show menu (which each My Shows button opens) (with *My Registration* beside it for the details, horses and stalls), and it is what a running show's *My classes* opens — `/register` redirects there once a show is ACTIVE, and an old `?step=classes` link does too. It shows the same bill as the wizard, from the same `build_bill`.

The wizard **opens on whichever step still needs doing**, so coming back does not mean starting again; somebody already signed up lands on it with nothing open and the class page one press away. **Each step's own save is its Next** where there is something to save — a Next that did not save would advance past boxes nobody had written down. The first sign-up carries on to the futurities, or to the class page; a later stall edit just saves.

**The locks are visible rules, not the enforcement.** The backend refuses on the same two conditions (`PROFILE_INCOMPLETE`, `SHOW_SIGNUP_REQUIRED`), and each locked header says which section to fill in first — "you can't do this yet" without a destination is the kind of message people read as a fault. `/shows/[id]/signup` remains as its own route (the status banner's stalls and releases link, the registration screen's own link and the empty What I Owe page point at it, and it is where releases are signed at every show) and renders the same `ReservationFields` and the same `ProfileStep`, so the two cannot disagree about a price, a quantity, or whether a profile is finished. At a show selling nothing, `ReservationFields` drops the shavings callout, the stabling request, the arrival dates and the $0.00 lodging total, leaving a note to the office and the button.

**Memberships are asked for, in the flow, and still refuse nobody.** They used to be a line at the bottom of step one — the checklist hint and an *Add my numbers →* link to `/profile?tab=memberships`, which is a different screen with no way back to the show being registered for. That is the trip step one's own in-place form exists to avoid, so the numbers are now a step of their own between the person and their horses: `MembershipsStep` renders the shared `ExhibitorRegistrations` editor against `preview.registrations`, and every write goes to the same `POST/PATCH/DELETE /exhibitors/{id}/registrations` the profile screen uses. Three things about it are deliberate. It is **the person's own card**, which is why it sits before the horses — a *horse's* papers with the same association are a different fact and are checked on the horses step. It **gates nothing**: `exhibitor_profile.py` marks the membership row advisory, `PUT /signup` does not refuse over it, and the horses step is still unlocked by the details alone — a number typed here is a claim the desk verifies against a card, and one can be bought at the counter. And the wizard **never opens on it**: `initialStep` runs details → horses → stalls, because opening on an optional step tells somebody it is required. Competition cards are linked, not asked for — a card says which division you may enter and nothing here is refused over one, so a second list under this one would make an optional step look like two.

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
  - `GET /shows/{id}/register/preview` returns `signup` (null until sign-up is done), the show, the caller's exhibitor profile, open classes with `entry_fee_cents`, the horses on the exhibitor's profile (owned + created + linked, each with `is_solid_paint_bred` and derived `health`), any existing entries (what the pickers filter against), and `bill` from `build_bill`. Entries feeding the bill are **not** filtered to open classes — a class that closed after the entry went in is still owed for.
  - `POST /shows/{id}/register/` accepts `{ entries: [{ class_id, horse_id, apha_division?, relationship_to_owner? }] }`. The exhibitor is resolved from the authenticated user — body never carries `exhibitor_id`. The list shape stays because the endpoint has always taken one; the screen posts a single entry per press, so a failure is one class in front of someone who just clicked rather than a whole batch rejected as a unit.
  - `PUT /shows/{id}/register/back-number` accepts `{ preferred_back_number }` (1–9999, or `null` to drop the request) and grants it when free — see **Entries And Back Numbers** above. Requires a completed sign-up, same `409 SHOW_SIGNUP_REQUIRED` as entering classes.
- Status gate: only `PUBLISHED` shows accept self-registration — sign-up, stalls, horses, back numbers and futurity entries. Once a show flips to `ACTIVE`, `COMPLETED`, or back to `DRAFT`, those endpoints return 403 and the show office takes them at the desk.
- **Sign-up also closes on the show's last day to sign up online** (`shows.entry_deadline`, inclusive — migration 159, answered on Step 1 for every show and required to publish). After it, `PUT .../register/signup` refuses anybody not already on the roster with `403 SIGNUP_CLOSED` and the office signs them up at the desk; somebody already signed up keeps amending their registration until the show starts. The preview and sign-up payloads carry `registration` (`self_entry.registration_window`) and the show payload `signup_open`, so the show lists, the show menu, the status badge and both registration screens send a latecomer to the office's contact form (`SignupClosedNotice`) rather than into a form that will refuse them, and a registration draft past the deadline is neither written nor listed on My Shows. Unanswered — a show published before the question existed — sign-up stays open until the show starts.
- **The class doors stay open while the show is `ACTIVE`** (`backend/self_entry.py`) **unless the show office answered that class changes stop when the show starts** (`shows.self_entry_closes = 'show_start'`, migration 159: then `POST .../register/` and `DELETE .../register/entries/{id}` refuse with `403 CLASS_ENTRY_CLOSED` from the first day, the preview still loads with `registration.class_entry_open` false, the class page lists what they are entered in with every row *Office only* and no picker, and the show menu's tile reads *My Classes*). **A show whose office makes every class change shuts them before the show too** (`office_only`, migration 185): the same 403 while `PUBLISHED`, and the class page, hub tile, banner and wizard read *My classes* from sign-up on; sign-up, horses and stalls stay the exhibitor's. Otherwise: `GET .../preview`, `POST .../register/` and `DELETE .../register/entries/{id}`, for somebody already signed up — scratching a Sunday class a tired horse will not make should not need a walk to the office window. **A class is completed once the gate marks it done or its results are posted**, and from then on only the show office takes an exhibitor out of it (`409 CLASS_COMPLETED`; the desk's delete takes any entry, as it always has). An entry with a result on a judge's card is refused the same way before the class is marked finished (`RESULT_RECORDED`), since deleting it would take the placing with it. **Entering closes earlier than scratching**: a class under way at the gate (`in_progress`) cannot be entered from a phone (`CLASS_UNDER_WAY` — the in-gate and the office take a late entry into a class in the ring), but a horse that has not gone yet can still be scratched from it. And at a live show a **futurity class needs the horse already entered in the futurity** (`FUTURITY_ENTRY_REQUIRED`): the futurity entry prices the class and the futurity step has closed, so an entry without one would bill nothing and leave the desk to chase it. The preview carries `under_way` / `completed` per class and `scratch_locked` per entry, so the screen offers what the endpoints accept: at an `ACTIVE` show `/shows/[id]/register` renders the classes and the bill alone (**My classes**), a locked entry reads *Office only*, a class already started drops out of the picker with a count, and somebody not signed up is sent to the office's contact form. The show hub, My Shows and the dashboard link to it while the show runs.
- The `show_entries` row comes from sign-up, not from class registration. Class registration no longer creates one silently — see the 409 above.
- Association validation (`backend/rules`) runs identically to the secretary entry create path. Association rules skip non-`ENTERED` entries via `DefaultRules.entry_is_active()`, which treats an unset status as ENTERED — validation runs before the entry is flushed, and `Entry.status`'s column default is not applied until flush. Code that builds an unsaved `Entry` for validation should still set `status="ENTERED"` explicitly. AQHA errors block at submit time. Health paperwork does not — the preview endpoint returns each horse's `health` so the picker can mark what is outstanding, and the entry still goes through.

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
  - **NSBA sanction fee** (auto-computed at preview/POST time). Any class whose primary `show_type_code` is `NSBA` or whose `class_associations` include an `NSBA` row carries an additional `max($3, 6% × entry_fee)` charge per entry, matching the official [NSBA sanction-fees rule](https://www.nsba.com/images/documents/Show-Approval-Documents/Sanction-Fees.pdf). The preview endpoint returns `is_nsba_approved` and `nsba_sanction_cents` per class; the form shows the rollup as a separate line item.
  - **Office charge** (`shows.office_charge_cents`, migration 055, default 0), applied on `shows.office_charge_basis`: `per_back_number` charges the exhibitor once however many horses they bring, `per_horse` multiplies by distinct horses entered. Set on the show edit page. Typically covers drug testing and administrative overhead (NSBA World Show uses $75).
  - **Stalls, shavings and camping** from show sign-up — `show_entry_reservations.quantity ×` the fee's rate, which is `early_amount_cents` when the line was booked on or before `early_deadline` and `amount_cents` otherwise (`fee_rate_cents()`). The bill line reports both, plus `is_early_rate`, so My Shows can show what reserving early saved.
  - All four are computed by `build_bill()` in [backend/billing.py](../backend/billing.py), shared by the registration screen, the sign-up screen, and the My Shows bill, so the three cannot quote different totals.
- Exhibitors with no horses on their profile see an empty-state nudging them to add a horse first.
- **Two horses in one pattern class.** A pattern class is judged run by run, so showmanship on two horses is two runs, two scores, and two entry fees — and the backend has always allowed it (`score_type == 'pattern'` is the one case that escapes the once-per-exhibitor 409). On the one-class-at-a-time form this is simply a class that stays on offer after it has been entered, marked `· another horse`, and drops off the moment the last spare horse goes in. Everything else leaves the list on first entry. Totals are per **entry** rather than per class, so the second run carries its own entry fee and NSBA sanction fee. `entries_class_horse_uniq` still stops the same horse going in twice, which is why a horse already in the picked class is not in the horse list; if that empties the list the box is disabled and says so rather than sitting open with nothing in it.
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

- Set in the **Class Fees** box (`ShowChargesEditor`) under *Choose which classes use the fee*. The endpoint refuses a list on a reserved fee (billed from a booked quantity) or a flat price (billed to nobody).
- **Every fee quoted "per class" offers the list, with every class ticked by default** — `per_entry`, `per_judge_per_entry`, and a leftover `per_class_per_horse` row (`billing.PER_CLASS_FEE_UNITS`). **Club-sanctioned and futurity classes are never offered**, and billing leaves them out of both per-class charges, so *Select all* charges exactly what the list shows. The manager narrows a fee by unticking. The list opens as soon as a per-class unit is picked (new fee, or a saved fee's unit changed); a fee that loads already per class starts closed. Every class ticked is saved as no rows, so it keeps covering classes added later; ticking the last unticked box goes back to that. Every class unticked cannot be saved, and stops the step's Next with the error rather than being dropped.
- On `per_entry` and `per_judge_per_entry` the list narrows the charge, and the show bill prints it under a narrowed fee (*Classes 1–3, 7*); a fee on every class prints nothing extra. A leftover `per_class_per_horse` row bills nobody and says so on the row.
- **Boarding Fees no longer offers the per-class units or lists those rows** — they are in the Class Fees box, beside the list that may narrow them.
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

Staff expand an account and record what they took: amount, method (`cash` / `check` / `card` / `other`; a Venmo, Zelle or wire goes under `other`, named in the reference), an optional reference like a check number, the day it was received, and a note. **This records a payment; it does not process one** — no card is handled and no processor is called. Where the show's company takes payments online (GaitDesk Pro, its own Stripe account connected on My Company), an exhibitor can also pay their balance from What I Owe; that payment appears on their account on its own, marked *Paid online* (method `card`, or `transfer` for a bank payment; `transfer` is not offered to the office), with any card fee the exhibitor paid shown beside it and not credited to the bill. See `docs/design/payments.md`.

- The `show_entries` row is created if it does not exist. A secretary can be handed a check before back numbers are assigned, and refusing the payment until the roster catches up would push the record back onto paper.
- **A refund is a negative amount**, entered via "Refund instead" on the same form. It stays on the account as a negative line rather than editing away the original payment, so the day still reconciles against what actually moved.
- **Remove** is for a row typed in error, not for giving money back. It is an inline confirmation, per the project's delete convention.
- Outstanding counts only what is owed. Overpayments are reported separately as credit and are never netted off the arrears figure — one exhibitor paying twice does not reduce what anyone else owes.

### Reports

`/admin/shows/[id]/financials/reports` lists what the registry in [backend/financial_reports.py](../backend/financial_reports.py) can produce: revenue summary, outstanding balances, registrations, payments received, the adjustments log (every credit and charge the office added, with who added it and when — kept off the exhibitor's bill), stalls/shavings/camping sold, and side pot money. Each renders through one generic table with CSV export and print.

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

Single classes created through `CreateClassForm` or the Schedule Builder inherit `score_type` from the selected division's `default_score_type`. APHA/AQHA bulk-imported classes still default to `placement` and need to be flipped per class today.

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
**setup Step 6, Futurities & Side Pots** (side pots are set up on the same step, each declined on its own) and from the **Futurities** tile on the show dashboard —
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

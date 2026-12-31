# Claude.md - GaitDesk

The map for AI-assisted work in this repo. It is loaded on every request, so it holds only what every task needs: what the app is, where things live, the rules that apply everywhere, and which doc to read before touching a subsystem. **Before changing a subsystem, read its file in `docs/design/`** — that is where the rules it keeps, and the reasons behind them, are written down.

## Project Purpose

GaitDesk is a browser-based app for ranch and western pleasure horse shows.

It does:

- Let exhibitors and office staff manage class entries.
- Assign show-level back numbers.
- Let authorized scribes manually enter placings.
- Record a judge's card — maneuver or fence scores and the penalties called — and add it up (migration 122).
- Attach a scribe's photo of the judge's card to its class, which exhibitors read once the class is posted (migration 177) — a Pro feature.
- Publish results live.
- Give every show a public discussion board (migration 183): anybody posts, with an account or as a visitor, and may post anonymously; the show office moderates after the fact, and a profanity filter refuses before anything is saved.
- Read a show's own printed show bill — with its rules sheet or other papers beside it (migration 201) — into a draft show (migration 141) — a **paid feature** (migration 142) — filled in as far as the bill allows, futurities and side pots included, once a person has found its judges and venue in the directories; the read raises no warnings (the office checks the show against the bill on the setup steps), and what the bill tells the office and exhibitors that no field holds becomes its office notes and show notes (migration 189).
- Sell show companies a plan (migrations 168, 169): **GaitDesk Free** staffs a company but sets up no show; **Basic** ($2 per exhibitor registered to a show) runs the show; **Pro** ($4) adds financial reports, the show bill import, association results exports, the Data Export, the Live Boards, online payments from exhibitors and photos of the judge's card; **Pro+** ($1,499 a year) is Pro with unlimited shows and exhibitors, and **renews as Pro+**: while a renewal is unpaid the company sets up no show and its unfinished shows are frozen, sign-ups included, until it pays, picks Basic or Pro (migration 175), or a GaitDesk admin extends the year (264). A company picks Basic or Pro itself and is invoiced after each show, net 30, and **pays for a finished show before it sets up the next one** (migration 173); a company **buys Pro+ up front** on My Organizations. A GaitDesk admin can still start a Pro+ year by hand — paid by check, invoiced later or complimentary — and can set any plan without a payment.
- Take payments online through Stripe (migration 172), and only where Stripe's keys are set: trainers subscribe to Registry Pro by card; a show company pays GaitDesk's invoice by bank or card; and exhibitors pay a show company's own Stripe account, never GaitDesk's.
- Let a GaitDesk admin manage it all at Manage Subscriptions (migration 179): every company's plan and every trainer's Pro, what each owes, a plan given free as a comp or a timed trial, a free upgrade to Pro's features while the company still pays for its own plan (migration 188), and the prices themselves. The prices quoted above are the starting ones: **prices are data now**.
- Track horses, exhibitors, show staff, documents, and association registration data — saddle clubs included, which a rider's profile membership makes them a member of and which a show may score for Saddle Club High Point (migration 193).
- Run a public Trainer Registry: a free Basic listing, and a paid Pro listing ranked nearest-first (migration 165) — a card subscription, or a date a GaitDesk admin records.
- Keep each organization's own division and event lists, added from the own lists of the breed associations and clubs whose shows it puts on, which it says on My Organizations (migration 251; APHA's, AQHA's, NRHA's and NSBA's so far), typed in, or uploaded from a CSV file, and its standard classes in those divisions and events, added from the same lists or its own (migration 248). A new show starts with the ones from the breed associations and clubs checked on its Step 1, and the organization's own, so an Open show has no breed association's (2026-12-29).
- Run a show under as many breed associations as it is put on for, or none (an Open show), with the clubs that sanction it: all picked on Step 1, which starts with the organization's own answers (migration 256, 2026-12-29). Each breed association has its own show number and region, class codes, judges and results file, and nothing is shared between them (the owner, 2026-12-30; migration 257): a division, an event and a class are each one association's, with its code, or open, with none. Riders and horses are asked for a membership and papers with every one. See [docs/design/associations.md](docs/design/associations.md#associations-and-the-ones-a-show-runs-under)
- Start each show with its organization's settings, with the show bill's word over them, and highlight on every setup step what is different from the organization's (2026-12-30). See [docs/design/show-setup.md](docs/design/show-setup.md#what-differs-from-the-organizations-settings)
- Build a show's divisions, events and classes on one step of three tabs, as the organization's own page does, with each class on as many days as it runs, and price each class per entry, exhibitor, horse or judge in Class Fees alone (migration 259, 2026-12-30). See [docs/design/show-setup.md](docs/design/show-setup.md#the-classes-tab) and [docs/design/billing.md](docs/design/billing.md#class-fees)
- Make a show secretary, scribe or gate steward an account from Step 1 by name and email, on the show at once and confirmed by an email (migration 258, 2026-12-30). See [docs/auth.md](docs/auth.md#accounts-the-show-office-makes)
- Offer each body's own class list where it publishes one (migration 239, 2026-12-23): the Classes tab adds classes picked from the list of each breed association a show runs under, or of a club that sanctions it, and a show read off its bill keeps the bill's classes and names and is offered each breed association's code for them. Only a breed association's code goes on a class; a body with no list (WSCA, NBHA, MNSPHC) builds classes as before. An admin corrects a misread class by hand on Class Codes, and loading the file again keeps it (migration 249, 2026-12-27). See [docs/design/associations.md](docs/design/associations.md#the-class-code-catalog).
- Keep each rider's and horse's AQHA Levels as they report them (migration 240, 2026-12-23): Yes or No, class by class and show year, read off AQHA's class codes, on the exhibitor's profile and the horse's (its owner's to report). Registration asks only what nothing on file answers, and a horse's question must be answered; a rider who does not own the horse answers for that show only. Recorded for the office, never checked. See [docs/design/associations.md](docs/design/associations.md#levels-migration-240).
- Enforce only the rules a show organizer turns on (migration 225): an organization sets its Show Rules once — horses per rider and riders per horse, what an entry in a division needs (its rider ages, counted as the organizer chooses, which refuse; a relationship to the owner, a signed statement), the desk's membership and papers checks, and how deep a class is placed and whether ties are broken — every new show starts from a copy, and each show can change its own. No association's rule book is built in; anything left off is the show office's to manage.
- Export a show's results as data, in the columns the office picks, for clubs and show companies to run their own circuit standings and year-end awards (the Data Export, a Pro feature).

It does not:

- Judge classes.
- Decide what a maneuver is worth, or which penalty applies.
- Apply any association's rule book, enforce association judging rules, or replace official association review.

Placings entered by authorized staff are treated as final published results, with audit history for changes. Every number on a judge's card was called by a judge and written down by a scribe; the app only adds it up, and a human can overrule the sum (`judge_cards.override_score`, audited). Why the card is added up at all: [docs/design/results-and-scoring.md](docs/design/results-and-scoring.md).

## Current Stack

| Layer | Technology | Path |
| --- | --- | --- |
| Frontend | Next.js 15, React 19, TypeScript PWA | `frontend/` |
| Backend | FastAPI, async SQLAlchemy | `backend/` |
| Database | PostgreSQL on Neon | `database/` |
| Runtime | Docker Compose for frontend/backend | `docker-compose.yml` |

There is no local Postgres service. The app uses `DATABASE_URL` for Neon.

## Read Before You Change

Each design doc holds that subsystem's data model notes, its rules, the reasons for them, and its key files.

| Before changing… | Read |
| --- | --- |
| Fees, fee units, bills, payments, club sanction fees, financial reports | [docs/design/billing.md](docs/design/billing.md) |
| Side pots and futurities, and how they reach the bill | [docs/design/side-pots-and-futurities.md](docs/design/side-pots-and-futurities.md) |
| Show sign-up, the registration wizard, an exhibitor's class entry, cancelling, back numbers, My Shows, public show pages | [docs/design/registration.md](docs/design/registration.md) |
| The registration desk, paperwork sign-offs, health flags, waivers, merging records | [docs/design/desk.md](docs/design/desk.md) |
| The `shows` row, setup wizard steps, the Classes tab, class order and numbers, the show bill and its import | [docs/design/show-setup.md](docs/design/show-setup.md) |
| Results, scribe screens, the judge's card, card types, posting, patterns, show-record reports | [docs/design/results-and-scoring.md](docs/design/results-and-scoring.md) |
| The in-gate: check-in, no-shows, starting and finishing classes, classes run together | [docs/design/gate.md](docs/design/gate.md) |
| Live boards (results and gate), the marquee, points systems, high-point standings, circuits | [docs/design/live-boards-and-high-point.md](docs/design/live-boards-and-high-point.md) |
| A show's discussion board: posting, anonymity, moderation, the profanity filter | [docs/design/discussion-board.md](docs/design/discussion-board.md) |
| Show companies, office access to a show, plans (Basic / Pro) and paid features, what a plan costs, comps and trials, whose details an office may see, Manage Subscriptions | [docs/design/companies.md](docs/design/companies.md) |
| Anything that takes a payment online: Stripe, the card fee, GaitDesk's invoices to companies, a company's own Stripe account, Trainer Pro subscriptions | [docs/design/payments.md](docs/design/payments.md) |
| What GaitDesk enforces at a show: an organization's Divisions & Events and Show Rules pages, the show's Show Rules step, Horses & Riders, Entry Requirements, Judging & Results | [docs/design/show-rules.md](docs/design/show-rules.md) |
| Rules written for one association, AQHA's first, and what they need of a show under two breed associations (**a plan; no rule is built**) | [docs/design/association-rules.md](docs/design/association-rules.md) |
| Associations, memberships and the card each carries, levels, staff certifications, the association entries export, class-code catalogs | [docs/design/associations.md](docs/design/associations.md) |
| Roles, accounts, `/welcome`, the profile, exhibitor/trainer/judge records, the Trainer Registry and its plans, horses, horse documents | [docs/design/accounts.md](docs/design/accounts.md) |
| A migration, or a release to production | [docs/design/operations.md](docs/design/operations.md) and the `release` skill |

Background and narrative:

| Topic | Doc |
| --- | --- |
| System architecture and request flow | `docs/architecture.md` |
| Auth, roles, headers, registration | `docs/auth.md` |
| Current database model and migrations | `docs/database.md` |
| Frontend route and UI conventions | `docs/frontend.md` |
| Show lifecycle and operational workflow | `docs/show-workflow.md` |
| Setting a show up from its printed show bill | `docs/showbill-import.md` |
| Production deployment, environments, readiness | `docs/deployment.md` |
| Capacity ceilings and what hosting costs at scale | `docs/scaling.md` |
| Historical change log | `IMPROVEMENTS.md` |
| Contributor workflow | `CONTRIBUTING.md` |

## Key Source Files

Core files only; each design doc lists the files for its subsystem.

| Area | File |
| --- | --- |
| FastAPI app setup | `backend/main.py` |
| DB session/engine | `backend/database.py` |
| Does the schema still fit the mappers | `backend/schema_drift.py` |
| Auth guards | `backend/dependencies.py` |
| Who works a show from the office (per-show rows or its company) | `backend/show_access.py` |
| ORM models | `backend/models.py` |
| Pydantic schemas | `backend/schemas.py` |
| Backend routers | `backend/routers/` |
| How an organization's Show Rules reach its shows | `backend/company_show_rules.py` |
| Whose each record on an organization's division, event and class lists is, and which ones a show takes | `backend/company_list_sources.py` |
| Whose shows an organization puts on, and so whose lists, rules and points systems it is offered | `backend/company_associations.py` |
| What an entry in a division needs | `backend/division_requirements.py` |
| All money math | `backend/billing.py` |
| Every call to Stripe | `backend/stripe_gateway.py` |
| NextAuth config | `frontend/auth.ts` |
| Backend proxy helper | `frontend/lib/backend-fetch.ts` |
| Shared frontend API helpers | `frontend/lib/api.ts` |
| App Router pages | `frontend/app/` |
| Next route handlers | `frontend/app/api/` |
| Shared components | `frontend/components/` |
| SQL migrations | `database/migrations/` |

## Roles

- `ADMIN`: everything, including every paid feature; the only role that staffs any show company, sets any company's plan by hand, and starts a Pro+ year.
- `SHOW_MANAGER`: creates and runs shows (the creator gets the `show_managers` row; removing the last manager is a 409). With `SHOW_SECRETARY`, runs their company at My Organizations — creating and deleting more of their own, its details, its staff and its crew of scribes and gate stewards, added directly (migration 169), its show settings (what every new show starts with, migration 217, and its self-cancel cut-off), its payment settings, and its plan and invoices.
- `SHOW_SECRETARY`: runs assigned shows — classes, entries, back numbers, results administration — and, with the two roles above, the registration desk at `/admin/shows/[id]/desk`. With `SHOW_MANAGER`, also does a scribe's work at the shows they work: placings, scores, posting, the judge's card and its photo.
- `SCRIBE`: enters placings and scores for assigned shows; may be on a company's crew, which is a list, not access. Not "Ring Steward" — do not rename it.
- `GATE_STEWARD`: runs the in-gate at `/gate` — order of go, check-in, and each class's gate status.
- `EXHIBITOR`: their own entries, profile and horses; signs up for a show through `shows.entry_deadline`, which may be any day up to its last, the show under way (`ACTIVE`) or not, and enters and scratches their own classes until each class starts — or through a date the office picks (`self_entry_closes_on`, migration 206), or never (the show office makes every class change, `office_only`, migration 185), where `shows.self_entry_closes` says so.
- `TRAINER`: a linked trainer registry profile used on horse records.

New Show Secretary, Show Manager, Trainer and Exhibitor registrations are auto-approved; `users.is_approved` remains as an account lock. Each role in full: [docs/design/accounts.md](docs/design/accounts.md).

## Rules That Apply Everywhere

Each line is the short form; the linked doc has the reason and the history.

- **A migration's compatibility decides the release order.** Backward-compatible (new table, nullable or defaulted column, index): production database first, then the code. Backward-incompatible (`RENAME`, `DROP`, `SET NOT NULL`, a narrowed type): split it into expand / contract releases — there is no safe single step. Development runs on its own Neon branch, and `database/migrate.ps1` refuses production without `-AllowProduction`. Use the `release` skill. → [operations](docs/design/operations.md)
- **Write migrations to survive `create_all`.** Startup runs `Base.metadata.create_all`, which may create a new table before its migration does: use `IF NOT EXISTS`, and state server defaults and SQL-only CHECKs in their own statements. Keep migrations append-only once applied. → [associations](docs/design/associations.md) (migration 114)
- **Money is computed in one place: `backend/billing.py`** (`build_bill`, `charge_lines`, `fee_rate_cents`, `build_account`, `summarize_accounts`). No router, component or SQL `SUM` re-derives a total; every screen quotes it. → [billing](docs/design/billing.md)
- **A GaitDesk price is read from `subscription_prices.py`, never written down** (migration 179): a dated history, loaded once per request with `load_prices`. `PLANS` says what a plan includes, not what it costs. **A show is priced on its first day**, so a change never re-prices a show that has started, and a raise on a company's plan takes 30 days' notice (Terms, section 6). → [companies](docs/design/companies.md)
- **Every Stripe call goes through `backend/stripe_gateway.py`, and every settled payment through one idempotent function in `payment_events.py`.** A card fee is added only to a credit card, read off the card on the server, never from the browser; GaitDesk takes nothing from an exhibitor's payment; **no part of a card number is ever stored in the database** — Stripe holds cards; with no Stripe keys nothing offers to take one. → [payments](docs/design/payments.md)
- **An aggregate screen quotes; it does not compute.** The desk, My Shows and similar one-screen views read the builders above and post to the endpoint that already owns each job. → [desk](docs/design/desk.md)
- **A back number lives on `show_entries.back_number`, or on `show_horse_numbers` at a show that numbers horses, or on `show_pair_numbers` at one that numbers each exhibitor on each horse** (`shows.back_number_per`, migrations 161 and 178). Read it through `backend/backnumbers.back_numbers_for_show` — never `entries.back_number`, a legacy column nothing writes, and never `ShowEntry.back_number` directly. → [registration](docs/design/registration.md)
- **A team class's entry is the rider who entered it, and `entry_team_members` is the rest of the team** (migration 192). Wherever an entry's rider is printed, print the team — `teams.rider_label` / `horse_label` on the backend, `lib/teams.ts` on the frontend — or that screen silently drops the teammates. → [registration](docs/design/registration.md)
- **"On the roster" is `cancellations.is_on_roster`, not `registered_at`.** A cancelled registration keeps its `registered_at`. → [registration](docs/design/registration.md)
- **A show reads the exhibitor through `ShowExhibitorView`, and a registration never writes the profile.** Show data goes to that show's own copy. The one exception is Levels (the owner, 2026-12-23): the profile is their home, so an answer given while entering goes to the rider's own profile, or the horse's when its owner gives it, as well as the show's copy. → [registration](docs/design/registration.md), [associations](docs/design/associations.md#levels-migration-240)
- **The exhibitor permission is an `exhibitors` row, not `users.role`.** Read it with `loadExhibitor()` / `canActAsExhibitor()` (`frontend/lib/exhibitor-access.ts`). → [accounts](docs/design/accounts.md)
- **An office role proves nothing about who somebody is: anybody can sign up as a Show Secretary or Manager and be approved at once.** So a person's private details are read through a show the caller works, never behind `require_admin_or_show_admin` alone; a list of everybody is `require_admin`, and a picker gets a name. → [accounts](docs/design/accounts.md)
- **An exhibitor registers for a published show before its office sees their details, and only at that show** (the owner's rule, and section 5 of the Terms). Somebody the office typed in stays at that show too. **Only a GaitDesk admin merges two records of one person, or is told that one matches.** `backend/exhibitor_reach.py` decides it for every company alike. Every way of bringing somebody to a show asks it first, every office screen reads people through `hidden_at_show`, and `test_exhibitor_reach.py` fails on a new door until somebody decides. → [companies](docs/design/companies.md)
- **Every office access check goes through `backend/show_access.py`**: a per-show row or membership of the show's company. A scribe's work, which the office may also do at its own shows, is `require_scoring_access` there. → [companies](docs/design/companies.md)
- **A show frozen by an unpaid Pro+ renewal refuses its office, gate and scribes** (migration 175), **and every new sign-up and entry** (2026-12-31). `_assert_show_access` refuses it for you; a route under a show checked by role alone takes `Depends(refuse_frozen_show)`. An exhibitor route that adds somebody or something asks `_refuse_while_paused`; one that takes something out doesn't. The public pages are never frozen. → [companies](docs/design/companies.md)
- **A company on GaitDesk Free sets up no show, nor does one with a finished show still to pay for** (migration 173): every path that creates one goes through `show_companies.show_setup_company_for`. A show is priced at the highest plan its company held across its dates (`show_billing_plan`), so every plan change goes through `set_company_plan`, which logs it. → [companies](docs/design/companies.md)
- **A plan change goes through `plan_moves.move_down` before `set_company_plan`** (2026-12-30): a move down from Pro waits while a show is published or in progress, and deletes the drafts made on Pro once they are named and confirmed. Where Pro ends on its own, the ones that haven't started are locked, published or not, take no sign-up or new entry (`signup_paused`), and are never deleted (`show_needs_pro`). Set `made_on_pro` on every new path that creates a show. [companies.md](docs/design/companies.md#moving-down-from-pro)
- **A paid feature is enforced on every endpoint it gates, by the plan of the company whose show it is**, since the show is what is billed: `Depends(require_show_feature(KEY))` at a show, `show_setup_company_for`'s `feature` for one used to set a show up. That another of the caller's companies has it (`require_feature`) is never enough. A page only decides whether to offer the door. → [companies](docs/design/companies.md)
- **Flag what the desk can sort out; refuse only what nobody at the counter can produce.** Health paperwork, memberships and a horse's papers are flags, never entry gates. What refuses is the exhibitor's own missing date of birth, or a placing in a class not yet judged. → [desk](docs/design/desk.md), [registration](docs/design/registration.md)
- **A verified or attested value is never taken from the client.** The backend reads it off the record (paperwork sign-offs, attestation wording). A typed signature is the one exception. → [desk](docs/design/desk.md)
- **Results land in a draft; `classes.results_published_at` makes them public.** Scribe screens autosave into the draft, the bulk save is the only writer of `results`, and the judge's card never writes it. → [results-and-scoring](docs/design/results-and-scoring.md)
- **`classes.class_number` is published identity.** Never renumber to match a view, and never sort a schedule by discipline and division. A show numbered by hand keeps its numbers verbatim (`class_numbers_as_printed`, the Classes tab's *Class numbers* choice; a show read off its bill starts there) and no two classes share one; a Grand & Reserve class has none (`""`) — print numbers through `class_numbers.py` / `lib/class-number.ts`. → [show-setup](docs/design/show-setup.md)
- **`_serialize` in `routers/shows.py` builds the show payload by hand.** A new `shows` column goes into both `ShowOut` and `_serialize`, or it reads back as the default and the next save wipes it. → [show-setup](docs/design/show-setup.md)
- **Affiliations live in `associations`, and a show runs under any number of its breed rows, or none.** Read them with `breed_associations.show_breeds(show)` (`breedCode(show)` and its neighbors on a page), never `show.breed_association` alone, which is only the first (migration 256). No row is an Open show, which has no `associations` row of its own; clubs (NSBA, WSCA) sanction a show, never run it. → [associations](docs/design/associations.md)
- **On a show a division, an event and a class are one association's or nobody's, and a class's two are the same one's.** `association_id` NULL is an open one, never "not said". Make and move them through `backend/whose.py` and `backend/class_association.py`, which name them apart (*Trail (AQHA)*) and look a class's code up; match a name within one association's rows alone. → [associations](docs/design/associations.md#whose-a-class-is)
- **Never build an association's rules into the app.** A rule is an option any organizer can turn on (Show Rules), and no rule, points chart, penalty label, card kind or year-end goes in under an association's name. → [show-rules](docs/design/show-rules.md)
- **GaitDesk records and exports; the show company decides.** Every rule GaitDesk enforces is one the organizer turned on in Show Rules, copied to each new show and changed per show; anything left off is the show office's to manage. Entry Requirements only flag (`EntryOut.association_warnings`); Horses & Riders refuses an online entry and the desk may override; Judging & Results refuses posting a class. Club eligibility — membership-gated points, Championship qualifying — is applied by the club to the Data Export, never built into the app. → [show-rules](docs/design/show-rules.md)
- **AI reading only ever suggests.** A show read off its bill is created as a DRAFT only at a person's press, and creates no shared record from the read alone: a judge or venue is attached on its own only on an exact directory match, and otherwise the person finds it or adds it — a judge with an email or phone, a venue with its full address — and a club is never created. An unset `ANTHROPIC_API_KEY` must never stop anybody setting up a show. → [show-setup](docs/design/show-setup.md)
- **Email is best-effort** (`backend/mailer.py` does nothing without SMTP). Every flow that mails a link also returns it for copy/paste, and nothing depends on delivery. → [accounts](docs/design/accounts.md)
- **An `EXHIBITOR` or `TRAINER` user is created together with its `exhibitors` or `trainers` row.** → [accounts](docs/design/accounts.md)
- **Horse age is derived, not stored**, and deleting a horse sets `entries.horse_id` to NULL so entry history survives.

## Common Feature Recipe

Most data-backed enhancements follow this path:

1. Add a SQL migration in `database/migrations/`.
2. Update `backend/models.py`.
3. Update `backend/schemas.py`.
4. Update or add a FastAPI router in `backend/routers/`.
5. Update or add a Next route handler in `frontend/app/api/`.
6. Update the relevant page/form/component in `frontend/app/` or `frontend/components/`.
7. Run focused validation.

## Commands

Start the app:

```bash
docker-compose up
```

Run frontend checks from `frontend/`:

```bash
npm run type-check
npm run lint
npm test
npm run build
```

Run backend tests. **These must run in Docker** — the host interpreter is Python 3.9 and the backend
needs 3.10+, so `import`ing it on the host fails. `py -m compileall backend` passes anyway because it
byte-compiles without executing, which is why the compile check alone never caught this:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd)/backend:/app" -w /app \
  horse-show-results-app-backend:latest python -m pytest
```

Run everything (backend tests in Docker, then the frontend checks) from repo root:

```bash
bash RUN_TESTS.sh
```

Apply migrations on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File database/migrate.ps1
```

Run the documentation guard manually:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check-docs-updated.ps1
```

## Project Conventions

- Prefer existing router, schema, and component patterns over new abstractions.
- Keep migrations append-only once applied.
- Use `safe_uuid()` for untrusted UUID strings in backend code.
- Use `selectinload` for relationships needed by Pydantic serialization; avoid lazy-load surprises in async routes.
- **`db.get(Model, id, options=[...])` drops the options when the row is already in the session**, and the next relationship read raises `MissingGreenlet` — a 500 with an empty body after the write committed. Re-read with `select(...).options(...).execution_options(populate_existing=True)`. **But a second `populate_existing` in the same request erases the first one's eager loads**, so where two reads share a row, put `lazy="selectin"` on the relationship instead (as `Show.show_type` is). Full story: [docs/design/conventions.md](docs/design/conventions.md).
- Authenticated frontend mutations should usually go through `frontend/app/api/` route handlers.
- Route handlers should preserve backend status codes and use `safeFetchBackend()` when `204` responses are possible.
- Never call `res.json()` on a backend response unguarded — a 500 comes back as plain text and the throw hides the real error behind an opaque parse error. Route handlers use `safeFetchBackend()`; server components use `readJsonBody()`. See `docs/frontend.md`.
- **Never set `detail` straight into a form's error state** — read it through `errorMessage(body, fallback)` (`frontend/lib/api-error.ts`). `detail` is a string from an `HTTPException` and a **list of objects** from a Pydantic 422, and rendering the second threw "Objects are not valid as a React child", taking the page down on the one response whose whole job is to be read. Step 1's date-range 422 is how a manager hit it: moving a show means typing the new start date before the new end date. See `docs/frontend.md`.
- **Never write a hex colour in a component.** Every colour is a CSS custom property in `frontend/app/globals.css`, used through the inline `style` prop (`style={{ color: 'var(--muted)' }}`). The only literals are `viewport.themeColor` in `app/layout.tsx` and `theme_color` in `public/manifest.json`, which must stay in step. See "Colour And Brand" in `docs/frontend.md`.
- **Desktop-only layout goes on the `desktop:` Tailwind variant**, which reads `<html data-layout>` — never a user-agent check, a screen-size test or a `matchMedia` branch. ADMIN, SHOW_MANAGER and SHOW_SECRETARY start on the desktop layout on every device and switch with the Mobile view button; every other role is mobile, always (`lib/layout-mode.ts`). The staff sidebar and the full-width office pages are built on it: "The Desktop Layout And The Staff Sidebar" in `docs/frontend.md`.
- **Print a time of day through `components/LocalTime.tsx`.** A server component formats in the container's zone, which is UTC, so "2:14 PM" is hours out for everybody at the show; `suppressHydrationWarning` only silences the mismatch and keeps the server's wrong text. `LocalTime` prints nothing until the browser has hydrated and then formats in the reader's own zone.
- Admin pages use `Breadcrumbs`.
- Destructive UI actions use inline confirmation, not modal overlays.
- `ConfirmDialog` exists but is no longer the preferred delete pattern.
- Disabled buttons should include a `title` explaining why they are disabled.
- The pre-commit documentation guard blocks staged implementation changes unless related docs are staged too. Bypass once with `DOCS_CHECK_BYPASS=1` only for changes with no documentation impact.

## Keeping This File Small

- **Add a line here only for a rule that applies across subsystems.** A note about one subsystem — a data model detail, a rule and its reason, a gotcha found the hard way — goes under the right heading in that subsystem's `docs/design/` file, one claim per bullet with the claim first. Workflow narrative goes in `docs/show-workflow.md`, `docs/frontend.md` and the other narrative docs.
- **Older comments say "see Claude.md" or "the Sharp Edge in Claude.md".** Those entries now live in `docs/design/`, word for word; search there for the phrase.

## Current Status

Active development. Core user management, show setup, class/entry management, the consolidated registration desk, back numbers, scribe placing entry, exhibitor dashboard/profile, APHA class import/export, AQHA class-code import/picker/validation, horse document workflows, score-driven placings (pattern/time classes), side pot management (divisional jackpots), and show financials (payment recording, balances, and the report registry) are present.

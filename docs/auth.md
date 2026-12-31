# Auth And Roles

Authentication uses NextAuth credentials on the frontend and bcrypt password verification on the FastAPI backend.

## Login Flow

1. User submits credentials on `/login`.
2. `frontend/auth.ts` posts to backend `POST /auth/verify`.
3. Backend verifies email/password and checks `users.is_approved`.
4. NextAuth stores `id` and `role` in the JWT/session.
5. Authenticated Next route handlers forward `X-User-Id` and `X-User-Role` to FastAPI.

```mermaid
sequenceDiagram
    participant Browser
    participant NextAuth as NextAuth / frontend/auth.ts
    participant Backend as FastAPI /auth/verify
    participant DB as Neon PostgreSQL

    Browser->>NextAuth: Submit email/password
    NextAuth->>Backend: POST /auth/verify
    Backend->>DB: Load user and password hash
    DB-->>Backend: User row
    Backend-->>NextAuth: id, role, approval state
    NextAuth-->>Browser: Session cookie/JWT
```

```mermaid
sequenceDiagram
    participant Browser
    participant Route as Next route handler
    participant Auth as getAuthHeaders()
    participant Backend as FastAPI guarded endpoint
    participant Guard as backend/dependencies.py

    Browser->>Route: Authenticated action
    Route->>Auth: Read server-side session
    Auth-->>Route: X-API-Key, X-User-Id, X-User-Role
    Route->>Backend: Forward request with trusted headers
    Backend->>Guard: Validate API key and role/user headers
    Guard-->>Backend: Authorized caller
    Backend-->>Route: Response
    Route-->>Browser: Preserved status/body
```

Codex note: browser code should call local `/api/*` routes for authenticated writes. Do not copy `X-User-Id`, `X-User-Role`, or `X-API-Key` handling into client components.

## Roles

| Role | Purpose |
| --- | --- |
| `ADMIN` | Full system access, user management, venues, configuration, all shows |
| `SHOW_MANAGER` | Requests and manages hosted shows; can assign show secretaries and scribes |
| `SHOW_SECRETARY` | Manages assigned shows, classes, entries, back numbers, and results administration — including a scribe's work at them (placings, scores, posting, the judge's card and its photo), as `SHOW_MANAGER` may |
| `SCRIBE` | Enters placings and scores for assigned shows |
| `GATE_STEWARD` | Runs the warm-up side of the in-gate for assigned shows: per-class order-of-go, checking riders in or marking them no-shows for any class still to run, and starting each class in running order — alone, or alongside the classes in the ring when they run together. Never scratches an entry. Admins, Show Managers, and Show Secretaries can also perform gate functions. See `docs/design/gate.md` |
| `EXHIBITOR` | Views own entries/results and manages profile/horses |
| `TRAINER` | Manages a linked trainer registry profile used on horse records |

## Registration

- Exhibitor registration at `/register` creates both a `users` row and a linked `exhibitors` row. Keep those atomic.
- **Every form where somebody makes their own account requires an *I agree to the Terms of Service and Privacy Policy* box** (migration 220, `components/TermsAgreement.tsx`): `/register`, `/register/show-office`, `/register/trainer` and an invite's `/invite/{token}`. The form sends `accept_terms`; its Next.js route adds `terms_version` from `TERMS_EFFECTIVE` (`lib/legal/acceptance.ts`, overwriting anything the browser sent); `terms_acceptance.terms_acceptance` refuses the account with a 422 without both, before anything is written, and stamps `users.terms_accepted_at` / `terms_version`. Why (the owner's call, 2026-12-04): until then the Terms said using the Service was accepting them, with only a footer link, and a show company's responsibility for the card fee it charges (migration 219) rests on the Terms alone. An account an admin makes for somebody records nothing. A signed-in account joining a company by invite (`/join`) already agreed when it was made.
- Registration endpoints collect `first_name` and `last_name` for users and trainers. `users.full_name` and `trainers.name` are derived display fields retained for existing response shapes.
- Trainer registration at `/register/trainer` creates a `TRAINER` user and links it to the trainer registry row used on horse profiles. Existing unclaimed registry rows are reused by email — rows that exhibitors created from the horse form, before 2026-11-13, by picking "Other" for a trainer who wasn't yet on file, or that an admin added by hand. It then signs in and redirects to `/welcome`, where the trainer sets up their Trainer Registry listing, chooses whether it is public, and picks a plan; the sign-up form itself asks nothing about the registry.
- Trainer accounts use one canonical first/last name shared between `users` and `trainers`. Private email is the login email (`users.email`), private phone is `trainers.private_phone`, and optional public contact fields are `trainers.email` and `trainers.phone`.
- Trainer profiles show horses whose `horses.trainer_id` is linked to the trainer's registry row. A trainer can unlink a wrongly-attributed horse from their own profile via `DELETE /trainers/me/horses/{horse_id}` (clears `horses.trainer_id` and `horses.trainer_name`); only works when the horse is currently linked to the requesting trainer.
- Admin deletion keeps linked trainer users and trainer registry rows together: deleting a linked `TRAINER` user removes the `trainers` row, and deleting a linked trainer from the trainer admin removes the user account. Unclaimed trainer registry rows with no `user_id` can still be deleted independently.
- **A `trainers` row exists only because the trainer signed up** (2026-11-13). A horse form picks its trainer from those with an account (`GET /trainers/names` lists only rows with a `user_id`) and nothing else: there is no "Other — enter trainer details", and the admin's *Add Trainer* and `POST /trainers/` are gone. `_resolve_horse_trainer_fields` in `routers/people.py` refuses the old Other fields (`trainer_first_name` / `trainer_last_name` / `trainer_email` / `trainer_phone`), a newly picked trainer without an account, and new free-text `trainer_name` — on every horse create and `PATCH /horses/{id}`, admins included. **What a horse already names stays**: an edit that re-sends its account-less `trainer_id` or legacy text is accepted, and `TrainerSelect` offers that trainer as *(no GaitDesk account)* so saving the horse for another reason doesn't drop them. Unclaimed rows made before the rule still exist and are claimed by email on sign-up, above.
- Trainer profile (migration 049) carries ad-ready business fields (`business_name`, location, `website`, `bio`, socials), compliance fields (`safesport_completed_at`, `background_check_expires_at`), a self-attested `has_liability_insurance` flag, and an `is_public` toggle gating any future public/ad-listing surface. Compliance dates parallel a staff certification's `completed_on` (migration 225) and are visible to the trainer and admin/secretary only — public views show boolean badges (current / expired), never the raw dates.
- Trainer professional affiliations live in `trainer_registrations` (one row per association) with a `status` field capturing the AQHA Professional Horseman / NRHA Pro / Non Pro distinction.
- Trainer headshots upload as `trainer_documents` rows (`document_type = 'HEADSHOT'`, one per trainer). `GET /trainers/{id}/headshot` serves the image unauthenticated only when `is_public` is true; `GET /trainers/me/headshot` is authenticated and used for self-preview before going public.
- Admin user creation (`POST /users/` and `POST /users/with-password`) and role promotion (`PATCH /users/{id}/role` to `EXHIBITOR` or `TRAINER`) also create the linked profile row in the same transaction. The DB enforces exhibitor 1:1 links via a partial unique index on `exhibitors.user_id`, and trainer 1:1 links via `idx_trainers_user_id_unique`.
- Show-office registration is **one form at `/register/show-office`** with a pick-one choice of **Show Manager** or **Show Secretary**, plus a name, an email, a password and an optional **Company / Organization**; it redirects to `/welcome` once signed in. The choice has no default and is a radio pair, not two checkboxes: an account holds one `users.role`, and neither role is a superset of the other (only a `SHOW_SECRETARY` can be assigned as a show's secretary, or hold an AQHA secretary certification). The form posts to `POST /auth/register/show-manager` or `POST /auth/register/show-secretary` by the choice; both endpoints are unchanged. The old `/register/show-manager` and `/register/show-secretary` pages redirect to it with `?role=manager` / `?role=secretary`, which only preselects the choice.
- **Every show manager and secretary lands in a show company** (migration 143, `show_companies.place_in_company`), because a paid feature can only reach an account through one. The Company / Organization box decides which: **blank** gives them a company of their own, named after them (`show_companies.owner_user_id`); **a name nobody has used** creates that organization with them in it; **a name that already exists** (matched ignoring case and spacing) is a **join request, never a membership** — they get their own company meanwhile, and the organization's page shows them under *Asked to join* for a GaitDesk admin to add or decline — and so does **My Organizations Staff** (`/admin/my-company`), where the company's own managers and secretaries approve it on their side, ask for colleagues to be added by their account's email, and remove them. **The company approves them itself** (since migration 169; from 149 until then a GaitDesk admin approved every addition). That door refuses anybody not already in the company. Joining by typing a name would sell a club's subscription to anybody who knew what it was called. Admin-created accounts and role changes into the show office get their own company through `_ensure_role_profile`.
- `/welcome` is the post-signup questionnaire, and it exists because these questions need a session to answer. It asks which associations the person is certified with — breed registries and clubs in one list, each with an optional ID number — and whether they also compete. Every question is skippable, nothing marks it done, and it can be reopened later.
- Exhibitor registration at `/register` (name, email, password) signs the new account in and lands on `/welcome` too, carrying any `?next=`. For an `EXHIBITOR` it is three skippable steps — details, association memberships, horses — each saved to the profile as it goes, then on to `?next=` or `/shows/upcoming`. A show official who ticks "I also compete" continues into the same three steps.
- **Certifications are recorded, never verified.** `PUT /users/me/certifications` stores what the caller ticked in `show_secretary_certifications` (`GET` reads it back) and refuses nothing but an association id that does not exist. GaitDesk holds no standing with APHA or anyone else, so it cannot tell a real certification from a typo — the same call `exhibitor_registrations` makes about a membership card.
- Both screens previously carried an APHA certification lookup keyed on the email being registered, and the secretary's **blocked submission** without a live hit. That is gone. It refused registrations over a fact this app cannot establish, it turned away secretaries whose email on APHA's list differed from their signup email, and naming one registry on the only screen every new staff member sees misrepresented an app that also serves AQHA, ApHC, FQHR and unaffiliated shows.
- The picker those screens rendered could never work either: it fetched `/api/associations` on mount, which requires a session that somebody creating an account does not have, so it 401'd and rendered an empty list for every person it was shown to. Asking after sign-in is what fixes it.
- **The `exhibitors` row is what grants exhibitor access, not `users.role`.** Ticking "I also compete" calls `POST /exhibitors/me`, which is role-agnostic; the account keeps its `SHOW_MANAGER` or `SHOW_SECRETARY` role. The backend already worked this way — `show_registration._exhibitor_for_user` and `my_shows` both look the row up and 403 without one — so this only brought the frontend into line. Read it through `loadExhibitor()` / `canActAsExhibitor()` in `frontend/lib/exhibitor-access.ts` (memoised per request), never `role === 'EXHIBITOR'`.
- **The session's role is minted at sign-in and re-read on `update()`.** `auth.ts`'s `jwt` callback copies `role` from `/auth/verify` once; on `trigger: 'update'` it asks `GET /users/me` again and takes the role from there, never from the update's payload, since any client can call it. Two routes call it: Log In As (below), and accepting an invite from My Organizations that changed the account's role (`/api/user-invites/by-token/[token]/join`, migration 218 — an exhibitor joining a company's staff), so the next page already treats them as staff.
- Deliberately not a session-token flag: the JWT is minted at sign-in, so somebody who ticked the box mid-session would keep a stale `false` on the very screen they are sent to next.
- **A certification may carry the date its holder completed that body's course for show staff** (`show_secretary_certifications.completed_on`, migration 225), entered beside it on `/welcome` and shown on the organization's staff panel and the admin user page. Nothing checks it: GaitDesk applies no association's staffing rule. It replaced `users.aqha_management_workshop_completed_at`, AQHA's workshop date on the user, which migration 226 dropped.
- New self-registered Show Secretaries, Show Managers, Trainers, and Exhibitors are currently auto-approved. The `is_approved` column remains as an account lock gate.
- Show Managers create shows directly via `/admin/shows/new`. There is no per-show approval gate. `POST /shows/` puts the new show under the company New Show asked for (`shows.company_id`, migration 156), one the caller works for or, for an ADMIN, any, and the company's staff then work it with no per-show row. A call that names none gets the creator's only company, or their one organization when they also kept a company of their own; from somebody in two clubs, or an ADMIN, it makes a show with no company, and only then does the creator get a `show_managers` / `show_secretaries` row.

## Log In As

A GaitDesk admin opens a test account without its password, to see GaitDesk as each role does: **Log In As** at `/admin/login-as` (a button in the top bar, for an ADMIN only), one button per test account under its role. While in one, a bar above the navbar on every page names the role, switches straight to another test account, and goes back to admin.

- **Only an account flagged *Sees testing-only shows* can be opened** (`users.is_tester`, migration 221), never another ADMIN nor a locked account. The flag is an admin's alone to set, so nobody's own account is entered through this. An account that is not a tester answers as one that does not exist. Making a company's staff testers for a demo makes their accounts open to this too, and the switch says so, on the user's page and on their card in Users.
- **The backend decides, from the database.** `POST /login-as` (`backend/routers/login_as.py`) reads the caller's row and wants an unlocked ADMIN; it never reads `X-User-Role`. Any signed-in browser can ask NextAuth to update its session, so `auth.ts` believes nothing in the request: `loginAs: <id>` goes to that endpoint, and `loginAs: null` only returns to the admin id already inside the signed token. A refusal leaves the session as it was.
- **The session becomes the test account's.** `session.user` carries its id, role and email, so every guard, screen and refusal is the real one, and what is done there is saved as that account's. `session.loginAs` (`adminId`, `name`) is there only meanwhile, and only the bar, the root layout and `/api/login-as` read it. Never give it a permission: that would show an admin something the role does not see.
- **Going back re-reads the admin's role**, so somebody who stopped being an admin meanwhile does not come back as one.
- Each switch loads the next page whole, since the navbar, the sidebar and Next's cache were built for the account being left. One browser holds one session, so its other tabs switch too; a private window holds a second.
- Each switch is a line in the backend log, and `last_login_at` is left alone. Google Analytics counts the visit as the admin's.

## Password Reset

Three routes back into an account, in the order a user should meet them.

**1. Security question (self-serve, the normal path).** `/forgot-password` asks for an email, `POST /auth/password-reset/question` returns the question that account set, and `POST /auth/password-reset/answer` takes the answer plus the new password in one request. Both are public and rate-limited — the caller cannot sign in, which is the point.

There is no emailed token because this app cannot depend on email: `mailer.py` returns `None` whenever `SMTP_HOST` is unset and never raises. A mailed-token reset would accept the request, say "check your email", and silently drop it. Every other flow here that mails a link also hands the link back for copy/paste; a reset token is the one thing that must *not* be shown to whoever asked for it, so there is no equivalent fallback.

There is no intermediate token between the two steps either. A token pays for itself when the steps happen in different places — a mailed link, a second device. Here both halves are typed on the same screen a second apart, so a token table would add something to expire, clean up, and secure, and buy nothing.

**2. Current password (fallback).** `POST /auth/reset-password` still takes email + current password + new password. It is a sound check and a useless one for someone who has genuinely forgotten — it stays for accounts with no question set, which is every account created before migration 102.

**3. Admin reset (backstop).** `PATCH /users/{id}/password` on `/admin/users/[id]`, unchanged, for the user who forgot their answer too.

### Setting the question

`GET|PUT|DELETE /users/me/security-question`, surfaced on the profile Account tab. The `PUT` requires `current_password` for the same reason changing the email does: the question is a second way into the account, so an unlocked laptop must not be enough to install one whose answer the attacker knows.

Two refusals worth knowing about: the prompt must end in `?` (a question people can answer, not a label), and the answer may not be the account password — that would put the password into a field which is stored separately, shown unmasked while typing, and guessable with a five-try budget.

Answers are compared **normalized** — trimmed, lowercased, inner whitespace collapsed — then bcrypt-hashed. `Dusty Rose` and `  dusty   rose ` match, because the difference is one the user cannot see and could never debug. Nothing else is stripped.

### Throttling

The question is a single self-written prompt, which at a horse show is often guessable ("first horse's name" is printed on the entry form). Unlimited guesses against a guessable question is not authentication, so `users.security_answer_failed_attempts` counts consecutive misses and `security_answer_locked_until` closes the route for 15 minutes after 5. Per-IP rate limiting sits in front of both, but cannot carry this on its own — it resets when the attacker changes address, and the counter is a property of the account, not of where the guess came from.

While locked, the **question is withheld too**, not just the answer check: the prompt is the half that hints at the answer.

The lock covers the reset route only. Signing in with the password still works and **clears the counter** — someone who remembers their password must never be locked out by a stranger guessing at their question. An admin password reset clears it for the same reason.

### Rate limits

Every unauthenticated endpoint in `backend/routers/auth.py` carries a `@limiter.limit`:

| Endpoint | Limit |
| --- | --- |
| `POST /auth/verify` (login) | 10/minute |
| `POST /auth/password-reset/question` | 10/minute |
| `POST /auth/reset-password` | 5/minute |
| `POST /auth/password-reset/answer` | 5/minute |
| `POST /auth/register` | 5/minute |
| `POST /auth/register/show-secretary` | 5/minute |
| `POST /auth/register/show-manager` | 5/minute |
| `POST /auth/register/trainer` | 5/minute |

**The limits are global, not per-caller.** `Limiter(key_func=get_remote_address)` keys on the remote
address, and every request reaches this API from the Next.js server container rather than from a
browser — so the key is the same one address for everybody. That makes each limit a cap on total
throughput for an endpoint, which bounds how fast anyone can grind credentials or enumerate emails,
but does not isolate an abusive client from legitimate users. Making it per-caller means forwarding
the browser's address from the route handlers and keying on that, which needs its own thought about
spoofing; it has not been done.

The registration endpoints **do** report `409 Email already registered`, which tells an anonymous
caller whether an address has an account. That is deliberate: the alternative is a generic failure
that leaves someone who forgot they already registered with no way forward, and doing it properly
(accept, then email "you already have an account") is impossible here because `mailer.py` no-ops
without SMTP and would swallow the registration. The rate limit is what caps enumeration *speed*,
which is the part that can be fixed without breaking the form.

### Admin view

`GET /users/{id}/security-question` reports `has_question`, `set_at`, `failed_attempts`, and `locked_until` — deliberately **not** the question text. Admins can already reset the password outright, so showing a self-written question (which usually hints at its own answer) would add exposure and no capability. `DELETE` clears it for a user who forgot their answer; the user then sets their own. An admin cannot *set* a replacement, because that would mean knowing the answer to someone else's account.

## Backend Guards

Common guards live in `backend/dependencies.py`:

| Guard | Requires |
| --- | --- |
| `require_api_key` | Valid `X-API-Key` |
| `require_authenticated` | Valid `X-API-Key` and `X-User-Id` |
| `require_admin` | Valid API key and `ADMIN` role |
| `require_admin_or_show_admin` | `ADMIN`, `SHOW_SECRETARY`, or `SHOW_MANAGER` |
| `require_admin_or_show_manager` | `ADMIN` or `SHOW_MANAGER` |

**An office role proves nothing about who somebody is**: anybody can sign up as a Show Secretary or Manager and be approved at once. `require_admin_or_show_admin` alone is for what a stranger may do; a person's private details also take a check that the caller works the show (`_assert_show_access`, `_assert_exhibitor_on_roster`). **And working a show proves nothing about the people on it until they register for it** (2026-12-13), whichever of its company's other shows they registered for: every way of bringing somebody to a show asks `exhibitor_reach.py` first, and anybody on a roster who never registered reads as hidden. See "Whose details an office may see" in [design/companies.md](design/companies.md).

A scribe's work at a show — placings, scores, posting a class, the judge's card and its photo — is guarded by `show_access.require_scoring_access`: `ADMIN` or `SCRIBE` by role, or a `SHOW_MANAGER` / `SHOW_SECRETARY` who works that show (a per-show row or the show's company). It replaced `require_admin_or_scribe`, which let in the first two only.

Show-scoped write access is usually checked with join tables:

- `show_secretaries`
- `show_managers`
- `show_gate_stewards`
- `show_scribes`

### Accounts The Show Office Makes

*Create new*, on New Show's first step and on Basics & Staff, makes a show secretary, scribe or gate steward an account from a name and an email (the owner, 2026-12-30: "I want an email to get sent to the user to confirm their account, but still allow the record to be created by the user"; migration 258, `backend/account_setup.py`).

- **They are on the show at once**, and the office goes on setting it up.
- **The account has no password, so nobody can sign in to it.** The email has a link to choose one and agree to the Terms (`user_invites.confirms_user_id`), good for 14 days. The office can send it again, which stops the link before it.
- **The office is shown the link only when the email did not go**, to pass on by hand, and only while everything the account works is the office's own to see (`reach`). Two organizations may have the same person on their shows, and whoever opens the link sees both.
- **Taken off everything before it is confirmed, the account is deleted** (`discard_unconfirmed`). A mistyped address would otherwise be an account nobody can open, that its owner could never sign up over.
- **An address that has an account is never changed by this.** A show manager or secretary goes on the show with the one they have.
- **Signing up with that address sends the same link again** (`email_taken`), rather than saying only that the address is taken.

### Who Works A Show From The Office

The show office — a `SHOW_MANAGER` or `SHOW_SECRETARY` — works a show through a per-show row for their role (`show_managers` / `show_secretaries`) **or** through membership of the company that runs it (`shows.company_id`, migration 156). ADMIN works every show. `backend/show_access.py` is the one place that is written down (`works_show`, `worked_show_ids` for lists, `show_office_users` for anybody reading the roster), and every office access check reads it: a check that forgot the company would lock a club's own secretary out of one screen of a show they could open everywhere else.

- **Only the two office roles qualify through a company.** Scribes and gate stewards stay per show, even if an admin put one in a company.
- **Leaving the company releases its shows.** `remove_company_member` deletes that person's per-show rows on the company's shows, so somebody who leaves does not keep a club's shows through a row written before the show had a company.
- **Moving a show is for the current company's staff** (or an admin), and only to a company they work for, because moving it changes who works it. A guest on the show — a freelance secretary hired for the weekend — cannot take it to their own club.
- **Deleting a company, or retiring a spare personal one, pins its shows first** (`pin_company_shows`): each office-role member gets a per-show row on each of the company's shows, so nobody loses a show they were working.
- **Adding to the company from setup Step 1 is still a request** an admin approves (migration 149); an admin working Step 1 adds directly. Removing is immediate, and you cannot remove yourself there.
- **The last-manager guard is relaxed**: removing the last `show_managers` row returns 409 only when the show has no company staff to fall back on.

### Horse Documents: Read And Write Split

`backend/routers/horse_documents.py` separates the two, because they answer different questions:

| | Allowed roles | Endpoints |
| --- | --- | --- |
| `_assert_can_view` | `ADMIN`, a `SHOW_SECRETARY` or `SHOW_MANAGER` who can reach the horse (below), or the horse's registered owner | list, download |
| `_assert_can_manage` | `ADMIN` or the horse's registered owner | upload, delete |

Show staff read health paperwork to **verify** it — the secretary at the entry desk and the in-gate both need to see a Coggins. The record itself stays the owner's to maintain, so staff cannot add or remove documents on someone else's horse.

Viewing is **not** scoped to horses entered in a show the user staffs. That rule was considered and rejected: the secretary most needs the Coggins while *creating* the entry, before any row linking horse to show exists, so scoping would hide the document at exactly the moment it is needed. The trade is that any show secretary or manager can read any horse's health documents. That was accepted for roles that already saw every exhibitor's contact details; they no longer do (see "An exhibitor's private details" in [design/accounts.md](design/accounts.md)), and anybody can sign up for one. **So the trade is gone** (2026-12-13): staff read the paperwork of a horse that belongs to somebody they can reach, which still covers creating the entry, and a link to a horse nobody owns doesn't count, since anybody can make one (`exhibitor_reach._horses`).

### Who May See The Money

Financials (`backend/routers/show_financials.py`) is the **show-office tier**: `require_admin_or_show_admin` on the router plus `_assert_show_access` per endpoint, so it is ADMIN, or the `SHOW_SECRETARY` / `SHOW_MANAGER` assigned to *that* show. Covers the overview, the payment endpoints, and the report registry — the report *list* is not sensitive, but nothing under a show should answer to a caller with no rights to that show.

`SCRIBE` and `GATE_STEWARD` are show staff and are deliberately **excluded**. Both work the ring; neither has any reason to read revenue or an exhibitor's balance. "Show staff" is ambiguous in this app — it names roles as well as a general tier — so check which one is meant before widening a money endpoint.

Two things the payment endpoint refuses to take from the client, for the same reason `POST /shows/{id}/verifications` refuses to take a verified value:

- **Who recorded it.** `recorded_by` / `recorded_by_name` come from the caller's headers, so a client cannot attribute a payment to another staff member.
- **Who it is for.** The exhibitor must already be on that show's roster (`_assert_exhibitor_on_roster`, shared with the desk endpoints in `show_office.py`), so staff cannot post a payment against a stranger's account at a show they have nothing to do with.

### Who May Change A Horse

`_check_horse_access` in [backend/routers/people.py](../backend/routers/people.py) is the gate on the horse itself: **`ADMIN`, or the exhibitor in `horses.owner_exhibitor_id`.** Riding a horse, or having added its record, is not the same as owning it. It covers `PATCH /horses/{id}`, the registration endpoints, and both rider endpoints, so two things are the owner's alone:

- **Who rides it.** `exhibitor_horses` decides whose show-registration picker the horse appears in. The owner removes a rider (`DELETE /horses/{id}/riders/{exhibitor_id}`) but no longer adds one: since migration 235 the owner **invites a rider by email**, and the row is written only when the person under that address accepts (`routers/horse_invites.py`, below). `POST /horses/{id}/riders`, which made somebody a rider without asking them, is `ADMIN`'s alone (`403 RIDERS_ARE_INVITED` for anybody else), for the admin horse page.
- **Who trains it.** `trainer_id` and the free-text fallback move only through `PATCH /horses/{id}`. It used to matter beyond the horse's own record, because naming a trainer who wasn't on file **created** a `trainers` row; since 2026-11-13 nothing does (above), and the field only ever points at a trainer who signed up.

Creation follows the same rule rather than sidestepping it — `POST /exhibitors/{id}/created-horses` drops the trainer fields unless the caller is claiming the horse, and routes profile attachment through `horse_access_requests` when the owner named has an account. See the Horse Access section in [show-workflow.md](show-workflow.md).

### Answering A Horse Invite

A horse invite (migration 235) is an owner asking somebody, by email address, to ride their horse or to take it over. **Only the account signed in under that address may accept or decline it** — `horse_invites.addressed_to` compares `users.email`, trimmed and lowercased — from the link (`POST /horse-invites/by-token/{token}/accept|decline`) or in the app (`POST /horse-invites/{id}/accept|decline`), both through `_answer`. Anybody else gets `403 NOT_YOUR_INVITE`, the owner included; an account with no exhibitor profile may decline but not accept (`NOT_AN_EXHIBITOR`).

- **The link finds the invite; the address is the permission.** So the owner may be shown the link to pass on when the email did not go: holding it lets nobody else in. Only its SHA-256 is stored.
- **`GET /horse-invites/by-token/{token}` is readable without a session** (API key only), because the page has to send somebody new to sign up and somebody known to sign in: it says the horse, who sent it, the address, and whether that address has an account. Signed in, it also says whether this is the account it was sent to.
- **Sending never says whether an address has an account**, so the owner's box cannot be used to find out who is on GaitDesk. There is no list of exhibitors for an exhibitor to read: `GET /exhibitors/names` is removed.
- **An invite stops working once the horse has another owner** (`HORSE_CHANGED_HANDS`), and the same rule now guards `horse_access_requests`: a request opened under a former owner can no longer be approved.

### Answering A Horse Access Request

The approval link is **not** the authorization. `/horse-requests/[token]` and both `by-token` endpoints require the caller to be signed in as `approver_exhibitor_id`:

- no session → `401` with `code: SIGN_IN_REQUIRED`, and the page offers sign-in / register carrying `?next=` back to the same request;
- signed in as anyone else → `403` with `code: NOT_YOUR_REQUEST`;
- signed in as the approver → the decision card, and `POST .../respond` goes through `_apply_decision` like the in-app path.

This follows from the mailer being optional. Because the link is handed to the **requester** for copy/paste — so an undelivered email never strands a horse — possession of it proves nothing about whose horse it is. Treating it as consent meant a requester could follow their own link and approve their own request to put someone else's horse on their profile, which is the single outcome `horse_access_requests` exists to prevent. The link still travels by whatever route works and is still single-use with a 30-day TTL; it identifies one request rather than granting anything.

The consequence worth knowing: a `link` request naming an owner with **no user account** is now refused at creation (`400`), because nobody could ever sign in to answer it. The show office can put the horse on an exhibitor's entry at the desk instead. `POST /exhibitors/{id}/created-horses` already worked this way — it only opens a request when the owner it resolved has an account.

Two deliberate exceptions:

- **Show staff at the desk.** `POST /shows/{id}/exhibitors/{exhibitor_id}/horses` creates a horse *owned by the exhibitor standing in front of them*, scoped to that show's roster, with `created_by_user_id` recording the staff member — the owner's instruction typed by staff, not staff acting on their own, and they cannot `PATCH` it afterwards. `StaffHorseCreate` still inherits the trainer fields from the shared base, so the endpoint would accept one; `StaffAddHorseForm` has no trainer input, so nothing sends one today.
- **A trainer disowning a false claim.** `DELETE /trainers/me/horses/{horse_id}` clears `trainer_id` when the horse currently names the calling trainer. It only ever removes an assertion someone else made about them.

### Who May Create An Exhibitor, And Who May Join Two

Creating an exhibitor record used to be `ADMIN` alone (`POST /exhibitors/`, and `_ensure_role_profile` when somebody signs up). Since migration 140 the show office does it too: `POST /shows/{id}/desk/exhibitors/new` is the show-office tier (`ADMIN` / `SHOW_MANAGER` / `SHOW_SECRETARY` assigned to *that* show) and takes a first and last name. It is the same reach as staff creating a horse and taking an emergency contact — granted because the person is standing in front of them at their show, not because of staff rank.

**It creates no `users` row.** A login belongs to the person who will sign in to it, and the office has no business inventing an email address and a password for somebody who has not asked for either. The record carries `created_by_user_id` so it is distinguishable from accountless seed rows, and `email` as a contact detail that is never a credential. It stays at the show it was typed in at: no other show sees it, the same organization's included.

The consequence worth stating, because it is the first thing anybody trips over: **an exhibitor record is not a user, and `/admin/users` will never list one of these people.** That screen is logins and roles. Every exhibitor *record* — with or without an account — is at `/admin/exhibitors` (`GET /exhibitors/registry`, `ADMIN` only), filterable by whether it has a login and whether staff typed it in. Renaming an accountless record is offered there too, since nothing else offers it; a record *with* an account takes its name from `users.first_name`/`last_name` through `_sync_linked_exhibitor_name`, so that rename belongs under Users.

Joining two records of one person ([backend/exhibitor_merge.py](../backend/exhibitor_merge.py)) is **`ADMIN` only** (2026-12-14). Anybody can sign up as show staff, so an office that could merge, or be told that a record matches, would have a way to a profile its owner never opened to it (`backend/exhibitor_reach.py`). It has two doors and one implementation:

- **A show's desk** — `POST /shows/{id}/desk/exhibitors/{id}/merge`, needing **at least one** of the two records on that show's roster. Not both: the case it exists for is an office record from an earlier show meeting the account its owner opened afterwards, and that old record is not on this roster. The desk draws it for an admin only.
- **The registry** — `POST /exhibitors/{id}/merge`, any two records, from `/admin/exhibitors`. Two ways in on that screen: the *On file more than once* section, which lists pairs `GET /exhibitors/duplicates` **spotted** (a shared name or email, never an accountless row nobody claims), and *Join with…* on any two rows of the registry below it — for the pairs nothing spotted, which is most of the interesting ones.

The one behavioural difference between them is deliberate: **the desk refuses two records that both hold a login** (`409 TWO_ACCOUNTS`). That pair is joined in the registry, and the account left holding nothing is then an ordinary one to close from Users. Every list of possible matches is `ADMIN` only too: `GET /exhibitors/duplicates`, `/exhibitors/{id}/merge-candidates`, and the desk's `merge-candidates` and `merge-conflicts`.

Whichever door, **the login moves to the surviving record** if only the removed one had it. A merge that left somebody unable to sign in to their own entries would be worse than the duplicate it fixed.

**Removing a record outright** is `DELETE /exhibitors/{id}`, `ADMIN` only, from *Remove* on the registry — and only for a record with **no login, no show history and no signed waiver** (`409 HAS_ACCOUNT` / `HAS_SHOW_HISTORY` / `HAS_SIGNATURES` otherwise; see [design/desk.md](design/desk.md)). A record holding anything a show keeps is joined, not deleted.

### Paid Features

Some features are sold, and a paid feature is gated **on top of** the role check, not instead of it (migration 142, [backend/show_companies.py](../backend/show_companies.py)). Since migration 168 they come in a plan: **GaitDesk Basic** ($2 per exhibitor registered to a show) runs the show, and **GaitDesk Pro** ($4) adds financial reports, the show bill import, the association results export, the Data Export, the Live Boards and — once built — online card payments. Since 169 a company starts on **GaitDesk Free**, which sets up no show (`show_setup_company_for` refuses it with a 403), and **Pro+** is a prepaid year of Pro with unlimited shows and exhibitors.

- **A company is on a plan, and a plan carries features** (`show_companies.plan`, `PLANS`). A plan is the only way to a feature: the per-feature switches (`show_company_features`) were retired by migration 170.
- **A feature used at a show is the show's company's, not the caller's.** `Depends(require_show_feature(KEY))` reads the show's own company (or, for a show with none, its managers' companies), because that show is what is billed. A freelance secretary from a Pro club does not bring Pro reports to a Basic club's show.
- **The show bill import asks the company the show is for**, since it is used before there is a show: at the upload and again at Create (`show_setup_company_for`'s `feature`). It asked only whether any of the caller's companies had it until 2026-12-29, when the owner found a Basic organization's show bill read because its manager was in a Pro one too. `Depends(require_feature(KEY))` still asks that on each of its doors, to keep out somebody none of whose companies has it; on its own it is never enough where the company is known.

- **A plan is set for a show company** — the club or firm that runs shows — and its features reach every account in `show_company_members`. Not per account, because staff come and go and the business is what paid; not per show, because the show bill import is how a show comes to exist. An account in two companies has at each one's shows what that one has.
- **`ADMIN` has every feature**, without belonging to a company: GaitDesk staff support every customer.
- **A company's own managers and secretaries pick Basic or Pro** (`PUT /my-company/{id}/plan`) — nothing is charged until a show runs — and **add their own people** (migration 169). **Only an `ADMIN` can record a Pro+ year or move a company to Free**, and only an `ADMIN` can add an account to a company (`/show-companies/*`, `require_admin`). The switch stands for a payment the app does not take, so anybody who would benefit from it must not be able to set it.
- **The endpoint enforces; the page offers.** A gated endpoint takes `Depends(require_show_feature(KEY))`, or for the show bill import the check above, which answer `403` naming the feature, the plan that includes it and where to choose it. A page reads `GET /shows/{id}/plan` (`fetchShowPlan` in `frontend/lib/show-companies.ts`) or, before there is a show, the picked organization's `features` on `GET /users/me/show-organizations` (`showBillLock`) only to decide whether to show the door — the same split as every screen lock in this app.
- **Anybody in a company may ask for Pro+; only an `ADMIN` can start it.** `POST /users/me/upgrade-requests` (migration 144) records the company's request and emails GaitDesk's admins, best-effort. It is limited to a company the caller works for (`403` otherwise) because a request on another club's behalf is one that club never made, and it changes nothing a gate reads — Pro+ starts only when an admin records its payment.

## Sharp Edges

- Do not trust client-provided role or user IDs from browser code. Only server-side Next route handlers should attach backend auth headers.
- Any endpoint returning PII or horse ownership data should require auth.
- When changing an `EXHIBITOR` user to another role, the linked exhibitor data is preserved but the exhibitor dashboard no longer applies.
- When changing a `TRAINER` user to another role, the linked trainer registry row is preserved but the trainer profile panel no longer applies.
- `PATCH /users/me` requires `current_password` when changing `email` because email is the login identifier.
- `PUT /users/me/security-question` requires `current_password` for the same reason: it installs a second way into the account.
- A security-answer lockout closes the **reset route**, never the login. Signing in clears the counter, so a stranger guessing at someone's question cannot lock the owner out of their own account.
- The security question is never returned to an admin — only whether one is set. Admins can reset the password outright, so reading a self-written question would add exposure without adding capability.
- Admin user deletion is safer after migration `039_user_delete_set_null_fks.sql`, but deleting users can still affect ownership/audit attribution semantics (`SET NULL` references).

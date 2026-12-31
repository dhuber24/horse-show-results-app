# GaitDesk

A browser-based application for ranch and western pleasure horse shows.

## What This App Does

- Manages shows, classes, entries, exhibitors, horses, and show staff.
- Assigns show-level back numbers.
- Lets authorized scribes manually enter placings.
- Supports score-driven placings for pattern/time classes.
- Supports optional side-pot payouts across class bundles.
- Publishes results live.
- Keeps each organization's own division and event lists, added from the own lists of the breed associations and clubs whose shows it puts on (APHA's, AQHA's, NRHA's and NSBA's so far), typed in, or uploaded from a CSV file, and the standard classes in them, with APHA's and AQHA's codes. Adding a class brings its division and event. A new show starts with the ones from its breed associations and clubs, plus the organization's own.
- Runs a show under one breed association, several, or none (Open), with the clubs that sanction it, starting from what the organization usually puts on. Each class is one association's, with its class code, or an open class.
- Highlights on each setup step what a show has different from its organization's settings, a show bill's word included.
- Enforces only the rules a show organizer turns on: an organization sets its Show Rules once, every new show starts from a copy, and each show can change its own. No association's rule book is built in.
- Loads association class-code catalogs and lets an admin correct them by hand, records association registrations, memberships and the card each carries, staff certifications, and exports a show's entries for any association it runs under.
- Supports trainer registry links with horse-level free-text fallback.
- Supports per-show class templates and schedule-builder tools for quickly creating ordered class lineups.

## What This App Does Not Do

- No judging.
- No maneuver scoring.
- No penalty calculations.
- No judging-rule engine, and no association's rules built in. What the organizer leaves off in Show Rules is managed outside the app.

Placings entered by authorized show staff are final, with audit history for result changes.

## Supported Associations

- AQHA - American Quarter Horse Association
- APHA - American Paint Horse Association
- WSCA - Western Saddle Clubs Association
- NSBA - National Snaffle Bit Association
- ApHC - Appaloosa Horse Club
- FQHR - Foundation Quarter Horse Registry
- OPEN - Open / Unaffiliated

## Roles

- `ADMIN`: full system access.
- `SHOW_MANAGER`: requests and manages hosted shows.
- `SHOW_SECRETARY`: manages assigned shows, entries, classes, back numbers, and result administration.
- `SCRIBE`: enters placings for assigned shows.
- `EXHIBITOR`: views own entries/results and manages profile/horses.
- `TRAINER`: manages a linked trainer registry profile used on horse records.

Show Secretary, Show Manager, Trainer, and Exhibitor accounts are currently auto-approved. Show Manager show hosting requests require admin approval before a draft show is created.

## Tech Stack

- Backend: FastAPI
- Frontend: Next.js PWA
- Database: PostgreSQL on Neon
- Local runtime: Docker Compose

## Getting Started

Copy and fill in environment variables:

```bash
cp .env.example .env
```

Required values include:

- `DATABASE_URL` — point this at the **dev** Neon branch, never the one
  production serves from. See [docs/deployment.md](docs/deployment.md).
- `INTERNAL_API_KEY`
- `NEXTAUTH_SECRET`

Start the app:

```bash
docker-compose up
```

Local services:

- Frontend: http://localhost:3000
- Backend: http://localhost:8000

Apply any unapplied migrations to the dev branch:

```powershell
powershell -ExecutionPolicy Bypass -File database/migrate.ps1
```

Run every check the way CI does:

```bash
bash RUN_TESTS.sh
```

### Faster on Windows: work inside WSL

A checkout on a Windows drive (`C:\...`) is the slow way to run this stack.
Docker's Linux VM reads `./frontend` and `./backend` through a file-sharing
layer that is slow for the thousands of small files `next dev` touches, and
that delivers no file events, so the frontend's watcher has to poll
(`WATCHPACK_POLLING`). A clone inside
WSL's own filesystem has native bind mounts and real events, and so can run
Turbopack, which has no polling mode.

1. From Windows: `wsl --install -d Ubuntu`, and create your Linux user.
2. Docker Desktop → Settings → Resources → WSL integration → switch Ubuntu on.
3. Inside Ubuntu:
   `bash /mnt/c/Users/<you>/projects/horse-show-results-app/scripts/setup-wsl.sh`.
   It installs PowerShell (for the pre-commit docs guard and the `.ps1`
   scripts), the GitHub CLI and Node 24.22.1, points git at Windows' credential
   manager, clones into `~/projects/horse-show-results-app`, copies `.env`
   across with Turbopack on and polling off, and copies Claude Code's project
   memory to the new path. It is safe to run again.
4. `docker compose down` in the Windows checkout (both checkouts use the same
   container names), then `docker compose up -d --build -V` in the WSL one, and
   open it with `code ~/projects/horse-show-results-app`.

Two `.env` switches decide how the frontend dev server watches files; leave
both unset on a Windows-drive checkout:

| Variable | Windows drive (default) | WSL, Linux, macOS |
| --- | --- | --- |
| `NEXT_DEV_FLAGS` | unset (webpack) | `--turbopack` |
| `WATCHPACK_POLLING` | unset (`true`) | `false` |

Turbopack on a Windows-drive checkout compiles, but never sees an edit.

## Environments And Releasing

| | Runs | Database |
| --- | --- | --- |
| dev | `docker-compose up` locally | Neon `dev` branch (local `.env`) |
| production | gaitdesk.com / api.gaitdesk.com on Render | Neon production branch (set only in Render) |

**`git push origin main` is the deploy.** Both Render services are on
`autoDeployTrigger: checksPass`, so a push releases as soon as CI passes. There
is no separate release button and no staging environment.

**A commit carrying a migration is a release, and the order matters.**
Production's database is a different Neon branch that your local migration run
did not touch, and whether the migration goes before or after the deploy is
decided by the migration itself — getting it wrong took the site down once.
Read [.claude/skills/release/SKILL.md](.claude/skills/release/SKILL.md) before
pushing schema.

## Documentation

- AI/developer orientation: [Claude.md](Claude.md)
- Architecture: [docs/architecture.md](docs/architecture.md)
- Auth and roles: [docs/auth.md](docs/auth.md)
- Database and migrations: [docs/database.md](docs/database.md)
- Frontend conventions: [docs/frontend.md](docs/frontend.md)
- Show workflow: [docs/show-workflow.md](docs/show-workflow.md)
- Deployment, environments, releasing, rollback: [docs/deployment.md](docs/deployment.md)
- Contributing and the commit workflow: [CONTRIBUTING.md](CONTRIBUTING.md)
- What GaitDesk enforces at a show (Show Rules): [docs/design/show-rules.md](docs/design/show-rules.md)
- Associations, memberships and class codes: [docs/design/associations.md](docs/design/associations.md)
- Historical improvements: [IMPROVEMENTS.md](IMPROVEMENTS.md)

## Status

Active development.

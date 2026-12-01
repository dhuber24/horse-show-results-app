---
name: release
description: Release a change to production (gaitdesk.com) in the right order relative to its database migration, then verify it. Use when asked to deploy, release, ship, push to production, or when a change includes a migration that production needs. Also use to classify whether a migration is safe to release in one step at all.
---

Production is `gaitdesk.com` (Render service `gaitdesk-web`) and
`api.gaitdesk.com` (`gaitdesk-api`), both on `autoDeployTrigger: checksPass` —
so **`git push` is the deploy**, once CI goes green. There is no release button
and no staging environment. A red CI now holds the deploy rather than arriving
too late to matter, but nothing else about the push changes: an unrelated WIP
commit still ships with it.

The database is a Neon branch the local `.env` does *not* point at; both
migration runners refuse it without `-AllowProduction`.

That makes a release two independent events — code and schema — and **the order
is decided by the migration, not by preference.** Getting it wrong once already
took the site down: migration 133 renamed `show_sanctioning.per_class_fee_cents`
against the database the deployed release was reading from, every class load
500'd (`Class.sanctioning` is `lazy="selectin"`, so that is *every* class load),
and `/health/ready` stayed green because `SELECT 1` touches no mapped column.

## `scripts/release.ps1` runs the sequence

The procedure below is encoded in `scripts/release.ps1`. Use it — the ordering
is the part that gets done wrong by hand, and it is the part a script is
actually good at.

**Commit first.** The script releases what is committed and refuses a dirty
tree, so the commit (via the **git-commit-push** skill, commit only, no push) is
step zero. The script does the push itself.

```powershell
# 1. What would this release do? Touches nothing.
powershell -ExecutionPolicy Bypass -File scripts/release.ps1

# 2. Any release -- code-only, or carrying a migration once .env is set up
powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -Run

# Either of them from the WSL checkout, where PowerShell is pwsh
pwsh -File scripts/release.ps1 -Run
```

**A release carrying a migration gets its credentials from 1Password and makes
its own backup.** Three lines in `.env`, none of them a secret:
`PROD_DATABASE_URL_OP_REF` and `NEON_API_KEY_OP_REF` (`op://` references) and
`NEON_PROJECT_ID`. The script reads both references at the start of the run, so
**warn the user before starting `-Run`**: the first `op read` of a session pops a
Windows Hello dialog that nothing here can dismiss, and the run waits at it. A
code-only release reads neither and asks for nothing. The dry run reports which
of the three are configured without reading any secret.

With them in place it cuts a Neon backup branch (`pre-<migration>-<commit>`,
expiring after `-BackupDays`, default 14) from whichever branch owns the
production endpoint, just before migrating production, and stops without
migrating if Neon refuses. **Do not pass `-BackedUp` when a key is configured** —
it skips the branch, and it is only the fallback for a machine without a key,
where it means the user branched production by hand. Never pass it on the user's
behalf without asking whether they did.

Without the `.env` lines: `$env:PRODUCTION_DATABASE_URL` / `$env:NEON_API_KEY`,
or `-DatabaseUrl "<url>" -BackedUp`. Prefer the environment variable over
`-DatabaseUrl`: a connection string typed as a command-line argument is written
to PSReadLine's on-disk history in clear text, password and all. The URL itself
is never read from `.env`, which points at dev and stays that way.

**The script refuses a target that is not a known production host**, matched by
SHA-256 against `database/production-hosts.sha256` — the inverse of
`migrate.ps1`'s guard, and necessary for the same reason. Handing it the dev URL
would otherwise fail silently in the worst way: the dev migration succeeds, the
ledger check passes because dev has the rows, the health check passes because
production was never touched, and the push goes out. Production then gets code
for a schema it never received.

In order, with `-Run` it: refuses a dirty tree or a stale `main`, lists the
commits and the migrations they carry, scans each migration and **refuses
anything backward-incompatible**, runs `RUN_TESTS.sh`, migrates dev, checks
production is healthy *before* touching it, backs production up to a Neon
branch, migrates production, confirms every
migration reached production's `_migrations` ledger, **checks production is
still serving before pushing**, pushes, and then samples for five minutes.

That before-pushing health check is the migration-133 detector: at that moment
production is running the old code against the new schema, which is exactly the
state that broke the site. If it finds breakage it stops and does **not** push —
deploying into a live outage is a decision, not a retry.

**Never run with `-Run` unless the user asked for this specific release.** The
production migration is the one irreversible step in the procedure.

## Step 1: classify the migration — this decides everything

The script scans for this and refuses on a match, but the scanner is a guard,
not the judgment. **Read the actual SQL.**

**Backward-compatible** — the *currently deployed* code keeps working after it
runs:

- `CREATE TABLE`
- `ADD COLUMN` that is nullable, or has a `DEFAULT`
- `CREATE INDEX`, `COMMENT ON`, adding a value to a `CHECK` list
- backfills that only write

**Backward-incompatible** — the deployed code breaks the moment it runs:

- `RENAME COLUMN` / `RENAME TABLE`
- `DROP COLUMN` / `DROP TABLE` / `DROP VIEW`
- `SET NOT NULL`, or `ADD COLUMN ... NOT NULL` with no default
- narrowing a type, or removing a value from a `CHECK` list

If you are unsure, it is backward-incompatible. Guessing wrong in that direction
costs a wasted release; guessing wrong in the other direction costs an outage.

To classify without releasing anything — useful while the migration is still
being written:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/release.ps1 `
    -Classify database/migrations/138_my_migration.sql
```

It also reports whether the migration writes its own `_migrations` row, and
whether that row names the right file.

**What the scanner cannot see**, so you have to:

- A value **removed** from a `CHECK` list. Adding one is safe, removing one
  rejects rows the deployed code still writes, and both look like the same
  `DROP CONSTRAINT` / `ADD CONSTRAINT` pair.
- A backfill that is wrong rather than merely destructive.
- Anything assembled as a string and `EXECUTE`d inside a `DO` block.
- Whether the *application code* in the same commit actually matches the schema.

**`CREATE TABLE` is the dangerous member of the safe list.** It is genuinely
backward-compatible, but it is the one case where **readiness will not catch you
getting the order wrong** — see Step 3. `create_all` builds the table from the
models at boot, so a deploy that lands ahead of its migration comes up green with
a table that has no server defaults, no unique indexes and no CHECK constraints.
The script's ledger check is what covers this; nothing else does.

## Step 2a: backward-compatible — migrate production, then deploy

This is what `-Run` does. By hand, it is:

```powershell
# 1. dev first, always — this is free and reversible
powershell -ExecutionPolicy Bypass -File database/migrate.ps1
```

Run the tests (`bash RUN_TESTS.sh`). Then branch production — the script does
this through Neon's API; by hand it is the Neon console's **Branches > New
branch**, named for the release. It is instant, costs little, and is the only
backup step there is. Then:

```powershell
# 2. production schema, ahead of the code that needs it
powershell -ExecutionPolicy Bypass -File database/migrate.ps1 `
    -AllowProduction -DatabaseUrl "<production connection string>"
```

`-DatabaseUrl` is how production is reached: `.env` points at dev and is not
edited. Setting `$env:DATABASE_URL` works too — the environment now beats `.env`
— but the flag is one line and leaves nothing behind in the shell. The runner
prints the target host **and where the URL came from** before doing anything;
read that line. If it names the dev host, stop, because nothing you are about to
do is the release you think it is.

Neon's SQL editor against the production branch is the other supported route and
is often easier for one migration — see `database/README.md`, which lists the two
things to flatten first. If you use it, make sure the migration carries its own
`INSERT INTO _migrations`, or the ledger row is never written.

This is safe *because* `schema_drift.py` treats a column the database has and
the build does not map as **not** drift — the running release ignores it. Verify
production is still healthy before going further (Step 3), then push.

Deploying first instead is *usually safe but unsuccessful*: the new code maps a
column that does not exist, readiness returns 503, and Render declines to promote
it. Nothing breaks — the old version keeps serving — but you are stuck until you
migrate anyway.

**That protection only covers `ADD COLUMN`.** Deploy a `CREATE TABLE` migration's
code first and readiness stays green over a table `create_all` improvised from
the models, missing its defaults, indexes and constraints (Step 1). Migrate-first
is therefore not merely preferable, it is the only ordering with a safety net at
all — and for `CREATE TABLE` even that net is absent, so check the ledger
afterwards rather than trusting the probe.

## Step 2b: backward-incompatible — do NOT release it in one step

**The script refuses these**, and that refusal is the point. There is no
ordering that works: migrating first breaks the running release; deploying first
fails readiness and never promotes. Split it into releases that are each
backward-compatible (expand / contract). For a rename:

1. **Expand.** Migration adds the new column. Code writes **both** and reads the
   old one. Release by Step 2a.
2. **Move.** Migration backfills the new column from the old. Code reads the new
   one, still writes both. Release by Step 2a.
3. **Contract.** Code stops referencing the old column — **deploy this first**,
   so nothing maps it any more. Then the migration drops it.

Only step 3 inverts the order, and only because dropping a column nothing maps
is itself backward-compatible by then. **Do the contract step by hand**: the
script only knows migrate-first, and the drop will trip its scanner. Release the
code alone with `-Run`, confirm it is live, then run `migrate.ps1
-AllowProduction -DatabaseUrl ...` separately.

If the user insists on a single-step rename, say plainly that it means a
deliberate outage window, get that confirmed, and do it at a quiet time.
`-AcceptIncompatible` overrides the refusal. Do not present it as routine, and
do not reach for it to get past a scanner hit you have not read the SQL behind.

Under `-AcceptIncompatible` the pre-push health check **reports the breakage and
pushes anyway**, because that is the accepted window and the code that closes it
is the thing being pushed — halting there would leave production down with the
fix sitting on the local machine. Without the flag the same check stops the
release, because a migration that broke production after being cleared as safe
means the assumption behind the release was wrong.

## Step 3: verify production

The script does this at three points — before migrating, after migrating and
before pushing, and for five minutes after. By hand, both of these, every time.
Neither alone is sufficient.

```bash
# Reached Render at all? (an rndr-id header means yes; Cloudflare errors have none)
curl -sD- https://api.gaitdesk.com/health/ready | head -5

# The app's own read path, which is what actually broke last time
curl -s -o /dev/null -w '%{http_code}\n' https://api.gaitdesk.com/shows/
curl -s -o /dev/null -w '%{http_code}\n' https://gaitdesk.com/
```

Want: `{"status":"ok","database":"ok","schema":"ok"}` and `200` from both reads.

**`"schema":"drifted"` names the offending columns in `missing_columns`** — that
is the whole diagnosis, and it means code and schema are out of step in the
direction where the code is ahead.

**`schema: ok` does not prove the migration ran.** Drift compares mapped
**columns** only, and deliberately ignores an absent table because `create_all`
creates one moments later. So it catches a missing `ADD COLUMN` and is blind to a
missing `CREATE TABLE`: every column is present, readiness is green, and the
table is missing its defaults, indexes and constraints. Confirm the ledger
instead — which is what the script does:

```sql
SELECT name, applied_at FROM _migrations ORDER BY name DESC LIMIT 5;
```

**Allow up to 60s for readiness to catch up.** `schema_drift` caches its answer
for `SCHEMA_CHECK_INTERVAL_SECONDS` (60), so immediately after migrating
production the probe may still report the previous state. The script waits 65s
before its pre-push check for exactly this reason. A stale green is why the read
paths get checked too, not just the probe.

## Confirming it shipped, and why the script does this itself

These used to be two gaps left to a human with a browser, and on **11 Sep 2026**
both of them bit at once. The `frontend` CI job had been failing since before
that day's work — the `res.json()` guard's allow-list had never been told about
the show-bill streaming route — and `autoDeployTrigger: checksPass` means a red
check does not merely report, it **blocks**. gaitdesk.com served the previous
afternoon's build while three pushed commits queued behind the red tick, every
health probe stayed green throughout (the old build was fine), and it was found
by a person clicking around the app wondering where their change had gone.

So `release.ps1` now checks both after the push, and fails the release rather
than reporting a green watch:

- **CI.** `Wait-ForChecks` polls GitHub's check-runs API for the pushed SHA
  (`gh` is still not installed; this is plain REST and needs no auth, though
  `GITHUB_TOKEN` lifts the 60/hour limit). A failed job is named and the script
  exits 1, saying in as many words that the deploy is blocked, not merely
  reported. **The pushed commits are not lost** and must not be re-pushed —
  fixing the job and pushing again deploys the lot.

  **A single unreadable response is not an answer.** The call goes out to the
  open internet, so a DNS blip or the 25s timeout is ordinary; the poll retries
  and only reports `unknown` after `$CheckErrorLimit` (5) consecutive failures,
  naming the actual error rather than guessing at a cause. It used to give up on
  the first one and blame the rate limit — on the migration-138 release that
  fired with 59 of 60 anonymous requests still available, so the advice it
  printed was wrong as well as premature. When the state really is `unknown`,
  the closing summary says CI was **not** read rather than claiming it went
  green, which is the one run where that claim matters most.

  **Both lines of that summary report, they do not assert.** The build-swap line
  had the same defect and was caught by the release that fixed the CI one: the
  script printed "Nothing to confirm -- this release touched neither frontend/
  nor backend/" and then closed by claiming "the new build is serving -- what
  production returns actually changed". `$buildConfirmed` is set only where a
  fingerprint actually moved, so the summary now distinguishes a confirmed swap
  from nothing to confirm from **a swap that was expected and never seen** —
  that last being the case where Render silently did not deploy, which is the
  whole reason the check exists.
- **That the new build is actually serving.** `Get-WebFingerprint` hashes the
  content-addressed `/_next/static/…` assets the home page references plus
  `sw.js`'s `Last-Modified`; `Get-ApiFingerprint` hashes `openapi.json`. Both
  are captured *before* the push and compared after, so "production moved" is
  something the script observes rather than assumes.

Each fingerprint is only held against a release that could change it —
`frontend/` for the web one, `backend/` for the API one — because a Next build
is deterministic and a backend-only release leaves the frontend's hashes
byte-identical. An unchanged fingerprint on a release that *should* have moved
it is reported as **could not confirm**, pointing at the Render dashboard;
never as proof of failure, since a slow build looks the same from outside.

The health watch that follows is still looking for **breakage** rather than for
success — but it is now watching a build already known to be live, which is the
part that used to be guesswork.

## Gotchas

- **From the WSL checkout, run the script with `pwsh`** (`scripts/setup-wsl.sh` installs it). It starts `migrate.ps1` with that same `pwsh`, since WSL has no `powershell`. It reads 1Password through the Windows CLI, found as `op.exe` on Windows' PATH, so the Windows Hello prompt still appears on the Windows desktop. It reads a 503's body from `ErrorDetails`, because PowerShell 7's response has no `GetResponseStream()`. Until 2026-11-08 a WSL run broke at the test step, where `Join-Path` threw on the empty `$env:ProgramFiles`, and a migration release could not find `op` or `powershell` at all.
- **On Windows the script runs `RUN_TESTS.sh` through Git Bash by name, not through PATH.** On Windows `bash` is `C:\WINDOWS\system32\bash.exe` -- the WSL launcher -- and the backend suite runs in Docker Desktop's *Windows* CLI. Inside WSL `docker` is the Linux client talking to `/var/run/docker.sock`, which is absent unless that distro has Docker Desktop's WSL integration switched on; it reports the backend image as missing and the release stops on a suite that passes perfectly well from Git Bash. The failure names the image, so it reads as a stale build rather than as the wrong shell. If Git Bash is absent the script falls back to PATH and says so. From WSL it uses bash on PATH without a word: there the checkout, Docker's client and the suite are all on the Linux side, so that bash is the right one.
- **A 403 with a "Just a moment..." body is Cloudflare's bot challenge, not an
  outage.** Cloudflare challenges a browser-like User-Agent it cannot run
  JavaScript in, and PowerShell's default one starts `Mozilla/5.0`; on
  2026-12-01 that stopped a release at "production is not healthy" while curl
  got 200. The script now sends `gaitdesk-release/1.0` on every
  `Invoke-WebRequest`. If it comes back, compare with
  `curl -s https://api.gaitdesk.com/health/ready` before believing it.
- **`git push` deploys, once CI is green.** There is no separate release button
  and no staging environment. A push with an unrelated WIP commit ships that too.
- **Reach production with `-DatabaseUrl`, never by editing `.env`.** The local
  `.env` points at dev and has no production credentials, which is deliberate.
  Do not "temporarily" repoint it — that is the exact configuration the branch
  split exists to prevent, and it is how migration 133 took the site down.
- **Read the two lines the runner prints.** It reports the target host *and*
  whether the URL came from `-DatabaseUrl`, the environment or `.env`. That
  second line exists because `.env` used to overwrite the environment
  unconditionally, so `-AllowProduction` silently migrated dev while reporting
  nothing wrong.
- **The guard needs no configuration.** Both runners match known production
  hosts by SHA-256 from `database/production-hosts.sha256`, so a Codespace, a
  fresh clone and CI are protected equally, and `migrate.sh` is no longer the
  unguarded back door it was. `PRODUCTION_DATABASE_HOST` adds a host; it cannot
  remove one. If a runner ever reaches production unasked, the hash list is out
  of date — add the new host's hash rather than relying on an env var.
- **Migrations are append-only and idempotent here.** Re-running is the check:
  every migration must report `applying:` or `skipped:`, ending in `Migrations
  complete.`
- **`create_all` runs on every backend boot** and will create a missing *table*
  from the models — so a migration that adds a table may report as already
  applied, and readiness stays green whether or not it ran. It never adds a
  missing *column*, which is the gap the drift probe covers. This is why every
  migration states its defaults, indexes and CHECKs as separate statements
  rather than inside the `CREATE TABLE`.
- **A migration must record itself.** Production schema is often applied by hand
  in Neon's SQL editor, which writes no ledger row, so each migration ends with
  `INSERT INTO _migrations (name) VALUES ('NNN_name.sql') ON CONFLICT DO
  NOTHING`. `-Classify` checks this. Migrations 123–133 predate the rule;
  `database/maintenance/reconcile_migrations.sql` backfills their rows gated on
  schema evidence, and was run against production on 2026-09-10 with nothing
  needing backfill.
- **Never `-AllowProduction` without being asked for this specific release.**
  It is the one irreversible step in the procedure, and `-Run` with a
  `-DatabaseUrl` is the same thing wearing a different flag.

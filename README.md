# Carrom — Public Server

A standalone, publicly deployable version of the **Carrom Real Platform**: the
full game app (Carrom only, player accounts, topup/withdraw with bKash/Nagad,
referrals, and the admin panel) backed by **one shared SQLite database**, so a
topup request submitted by a player on any phone appears in the admin panel
immediately, and approving it credits that player's real balance.

This is a rebuild of the Muse-hosted space `ludo-carrom-real-platform` (v4) as a
plain Node server. Same 30 actions, same rules, same Bangla messages — no Muse
runtime needed.

## How it works

```
Player's phone ─┐
                ├─►  POST /actions  ─►  Node 24 + Express  ─►  SQLite (data/app.db)
Admin's phone ──┘         (one JSON API)        (all 30 actions)   (one shared DB)
```

- **Server**: `server.js` + `src/actions.js` — Express serves the built client
  from `public/` and implements `POST /actions` with the exact envelope the
  client expects: request `{action, args, actionCallId}`, success
  `{data: ...}`, error `{error: "<message>"}`.
- **Database**: SQLite file, WAL mode. Default location `./data/app.db`
  (override with `DATA_DIR`). The DB starts **empty** — no demo users, no
  copied data. Tables match the original schema exactly (`users`, `sessions`,
  `topup_requests`, `withdraw_requests`, `ledger`, `referrals`,
  `password_resets`, `admin_auth`, `admin_sessions`) plus a `settings`
  key/value table for the admin's receiver numbers and a `matches` table
  for entry-fee matches (see "Entry-fee matches" below).
- **Client**: `public/index.html` is the player UI, adapted from the user's
  v11 single-file HTML game (see "Rebuilding the player UI" below) and wired
  to the server API — accounts, coins, topup/withdraw and matches all go
  through `/actions`; nothing is stored in the browser's localStorage
  anymore. It is a single self-contained page (no build step, no framework).
  The old React sources in `client/` are kept in the repo for reference only
  and are **not** served.
- **Admin page**: `public/admin.html` is a small standalone admin page
  (inline CSS/JS, no framework) served by an explicit `GET /admin` route in
  `server.js`, before the SPA fallback. It calls the same `/actions` admin
  endpoints (login, overview, topup/withdraw lists + resolve, users,
  manual coins, ban, history, settings). **Admin access**: the admin panel has NO
  button or link anywhere in the player UI. It opens only at the `/admin`
  path (e.g. `https://site/admin`); the login screen and the profile/settings
  menus show no trace of it. The admin page has a "গেমে ফিরুন" link back
  to `/`.
- **Receiver numbers**: the topup popups show the admin's real bKash/Nagad
  numbers from `getSettings` (public action, returns `null` until set) —
  no DEMO tag and no masked demo number anywhere. The admin sets them in
  the admin page's **সেটিংস** tab (`adminSetSettings`, admin token
  required; each number must be 11 digits starting with 01; an empty
  field clears that number). Until a number is set, the popup shows a
  Bangla "number not set yet" note and Submit stays disabled.

## Rules (same as the original)

- Player code `LC{1000+id}` (LC1001, LC1002, …); refer code `LC` + 6 chars.
- Passwords: SHA-256 of `salt:password`. Sessions: 24-byte hex tokens.
- Min topup **300** coins, min withdraw **500** coins. Coins are virtual only.
- Topup coins are **never** auto-added — an admin approves in the panel.
- Withdraw deducts immediately; admin marks **paid** (money sent) or
  **reject** (coins refunded automatically).
- Referral bonus **150**: paid at once if the referrer is already active
  (has an approved topup), otherwise pending until the referrer's own first
  approved topup — which then releases all waiting bonuses.
- **No free entry, no free coins.** Every Carrom match requires an
  entry fee (20–5000, see below) — there is no free-match path in the
  UI or the server; the only way onto the board is `startMatch` after
  picking an entry. A newly registered account starts at **0 coins**
  with no signup or welcome bonus of any kind (the `register` action
  inserts no coins; the DB default is 0).
- **Turnover rule (deposit + 100, per topup).** EVERY approved topup
  adds (deposit + 100) to the account's turnover target — a 300 deposit
  needs 400 of bets before any withdraw, a 500 deposit needs 600, a
  1000 deposit needs 1100. Every `startMatch` adds its entry to the
  account's `wagered` total (win, loss or draw — the bet was placed).
  Until `wagered >= target`, no withdraw may leave the account:
  `submitWithdraw` refuses with
  "Withdraw-er age {target} takar bet khelte hobe — ekhono {wagered}/{target}",
  and `adminResolveWithdraw` re-checks the same rule when the admin
  marks a request paid (rejecting, which refunds, stays allowed). `me`
  returns `turnoverTarget` (null = no requirement) and `wagered`, and
  the UI shows the progress in Profile and on the Withdraw screen
  ("Turnover X/Y — withdraw khulbe Y bet khelle"); while unmet, the
  Withdraw submit shows why it is blocked. Accounts that already had
  an approved topup before this rule existed keep a NULL target — no
  retroactive requirement. A second topup never resets the target or
  the wagered total — it ADDS (amount + 100) to the target. The 150
  referral bonus on an approved 300+ topup is unchanged.
- **First-deposit bonus (tiered, fixed).** Only the FIRST approved
  topup on an account credits a bonus — 300 → +100, 500 → +200,
  1000 → +500. Any other first-deposit amount gets no bonus, and
  every later topup gets none. A rejected topup does not consume the
  first deposit (the next approved one is still the first). The bonus
  is recorded as its own ledger row (kind `bonus`) and stored on the
  approved topup row, so the history shows deposit and bonus
  separately. The bonus does NOT add to the turnover target. The
  topup popup shows the bonus preview (deposit + bonus = total) before
  submit — the line hides when there is no bonus — and the admin
  Topup section shows the bonus per request (0 when none).
- **Spin wheel.** 1 free spin per **2000** taka wagered (spins
  accumulate: wagered 4000 → 2 spins; `spinStatus` reports earned /
  used / available). The wheel has 8 EQUAL-sized segments — 10000
  (grand), 5000, 100, 50, 20, 15, 10, 0 — and the prize is drawn on
  the server with a genuine weighted random (`spin` action, crypto
  randomness): the two grand prizes are 1 in 10,000 spins each, the
  rest of the weight spreads over the small prizes (0 most common).
  The client never decides the prize; it only animates to the segment
  the server returned. The prize is credited immediately (ledger kind
  `spin`, 0-prize spins are recorded too) and the odds table is shown
  on the wheel screen. Entry point: a Spin card on Home.
- **Live winners ticker.** Between the Carrom card and the Spin Wheel
  card on Home, a small gold/green pill cycles one recent event every
  4 seconds (re-polled every 30 s). REAL DATA ONLY: `recentEvents`
  returns only finished match wins (prize = 2× entry) and admin-paid
  withdraws (money actually sent) — losses, draws, pending and rejected
  withdraws never appear, and no event is ever invented. Numbers are
  masked server-side (first 3 digits + `*****` + last 2, e.g.
  `017*****75`); the client never sees a full number. With no real
  events yet the ticker stays completely hidden.
- Level = floor(XP / 200) + 1; win +30 XP, loss/draw +12 XP.
- **Entry-fee matches.** Every Carrom match has a coin entry, chosen
  before "Find a match": **20, 40, 100, 200, 500, 1000 or 5000** coins.
  `startMatch {entry}` deducts the entry immediately and opens a pending
  match (entry must be one of the seven amounts; balance below the entry
  is refused with "এই এন্ট্রির জন্য যথেষ্ট কয়েন নেই"). `recordMatch
  {matchId, result}` settles it server-side — the client never decides
  coins: **win** pays 2× entry (entry back + the same amount as winnings)
  +30 XP; **loss** keeps the entry +12 XP; **draw** refunds the entry
  +12 XP. A match must exist, belong to the player and still be pending —
  settling twice or settling someone else's match is refused.
  `recordMatch` without a `matchId` still works XP-only (backwards
  compatibility with old clients). `myActivity` lists the player's
  matches (entry, status, result) and the History tab shows them as
  "ম্যাচ" entries with the coin delta. Quitting mid-match forfeits it
  as a loss. There is no free/XP-only match anymore; the minimum entry
  is 20 coins.
- Ban blocks login and kills the account's live sessions at once; unban
  restores it.
- **Admin panel has only a login form.** The very first login sets the admin
  password — the password you type the first time *becomes* the admin
  password. There is no reset for it, so pick something memorable and keep
  it secret.
- Password reset: `requestPasswordReset` issues a 6-digit code (10-minute
  expiry, one use), but the player UI **does not display the code anywhere**
  — the v11 file's on-screen demo code box was removed on purpose. Until SMS
  delivery exists, a player cannot complete a reset (the server still issues
  the code, but nothing shows it). Do not re-add a visible code without
  being asked.

## Run locally

```bash
npm install
npm start            # listens on http://localhost:3000
npm test             # full end-to-end check (60 checks, temp database)
```

Environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Folder holding `app.db` |
| `RATE_LIMIT_PER_MIN` | `600` | Per-IP request limit (`0` = off) |

Open `http://localhost:3000` — register a player, submit a topup, then open
`http://localhost:3000/admin` and log in to approve it. (There is no admin
button in the player UI — the panel opens only at `/admin`.)

## Deploy on Railway (recommended)

Railway is the easiest host for this app because it has persistent volumes
on every plan. The database **must** live on a volume — without one, every
redeploy wipes all accounts, balances and requests.

1. **Push this folder to GitHub** (new repo, e.g. `ludo-carrom-server`).
2. **Railway → New Project → Deploy from GitHub repo** → pick the repo.
   Railway detects Node and runs `npm ci` + `node server.js` (see
   `railway.json`; health check is `GET /healthz`).
3. **Add a volume** — service → Settings → Volumes → New Volume,
   mount path `/app/data`. (This is the step that keeps the database alive
   across deploys.)
4. **Variables** — set `DATA_DIR=/app/data`. (`PORT` is set by Railway
   automatically.)
5. **Deploy**, then open the public URL Railway gives you (Settings →
   Domains → Generate Domain). The game opens there for everyone.
6. **Set the admin password first**: open `<public-url>/admin` and type
   the password you want — that first login *creates* the admin password.
   Do this before sharing the link, so nobody else can claim the admin
   account. (The admin panel is not linked anywhere in the player UI; it
   opens only at `/admin`.)

To update later: push to GitHub → Railway redeploys automatically, and the
volume keeps the database.

## Deploy on Render (alternative)

1. Push to GitHub, then Render → New → Blueprint → pick the repo
   (`render.yaml` is included).
2. **Note:** Render persistent disks need a paid instance type (Starter or
   above). On the free tier there is no disk, so the database would be wiped
   on every deploy — that is why Railway is recommended.

## Deploy with Docker

```bash
docker build -t ludo-carrom-server .
docker run -d -p 3000:3000 -v ludo-carrom-data:/app/data ludo-carrom-server
```

## Honest limits

- **No SMS.** The forgot-password code is issued by the server but never
  shown on screen — until SMS delivery is added, a player who forgot their
  password cannot complete a reset. The admin can still help by other means;
  there is no admin password-reset action.
- **bKash/Nagad are manual.** Players send money to your number and submit
  the Transaction ID; *you* verify it (bKash/Nagad app or SMS) before
  approving. The server never touches real money and cannot check payments
  automatically.
- **One server, one database file.** This fits a small community. For heavy
  traffic you would move the SQLite file to Postgres — the action logic is
  isolated in `src/actions.js` for exactly that reason.
- **No admin password reset.** If the admin password is lost, the only
  recovery is deleting the `admin_auth` row in the database (stop the
  server, `sqlite3 data/app.db "DELETE FROM admin_auth;"`, restart, then
  log in once to set a new password).
- **Sessions never expire** (same as the original). Log out to end a session.

## Project layout

```
server.js            Express app: static client + POST /actions + /healthz
src/
  db.js              SQLite open, WAL, schema, transaction helper
  actions.js         All 30 actions + zod schemas + exact original rules
client/              React client sources (kept for reference only — NOT served)
  src/               App, auth, player, admin, games, theme
public/              Player UI (adapted v11 file) + standalone admin.html
work/                v11 UI adaptation: pristine v11 copy + bridge/auth/
                     withdraw fragments + adapt.py (rebuilds public/index.html)
test/e2e.mjs         End-to-end test: boots the server, runs 60 checks
Dockerfile           Node 24 image (no native build deps)
railway.json         Railway build/deploy config
render.yaml          Render blueprint (needs a paid plan for the disk)
```

## Rebuilding the player UI from the v11 file

The player UI (`public/index.html`) is **not** built from `client/` — it is
the user's v11 single-file HTML game, adapted to call the server API
instead of localStorage. The source of truth is the v11 file the user
uploaded; the adaptation lives in `work/`:

- `work/v11-original.html` — pristine copy of the user's upload (never edit
  the original upload itself, which lives outside this repo).
- `work/bridge.html` — inserted before the first game script: a `window.LC_API`
  fetch wrapper for `POST /actions` (token in sessionStorage), the
  per-device avatar colour/photo display preference, and `applyProfile` /
  `refreshMe` / `refreshActivity` that fill the game state from `me()` and
  `myActivity()`.
- `work/auth-server.html` — full replacement auth script (register / login /
  logout / forgot-password via the server; the demo reset-code box is
  removed — the code is never shown on screen).
- `work/withdraw-server.html` — full replacement withdraw script
  (`savePayout` + `submitWithdraw`, request list from `myActivity`).
- `work/bkash-overlay.html` — bKash send-money overlay mirroring the v11
  Nagad one, plus its submit handler (calls `submitTopup`).
- `work/adapt.py` — the transformation that produces `public/index.html`
  from `work/v11-original.html` + the fragments above. Every replacement
  asserts an exactly-once match and fails loudly otherwise, so a change in
  the v11 source that no longer matches is caught instead of silently
  skipped.

Rebuild with:

```bash
python3 work/adapt.py   # writes public/index.html (also re-verifies the
                         # forbidden patterns are gone: lc_accounts_v1,
                         # LC_onDeposit, fgDemoCode, demo-code-box)
npm test                 # full end-to-end check (101 checks, temp database)
node test/bot-smoke.mjs  # headless bot check: shot picks + Monte-Carlo
                         # make/foul rates on fixed boards (real page physics)
```

What the adaptation changes vs. the original v11 file (visuals untouched):

- **Entry-fee matches (no free matches).** v11 deducted a 20-coin entry at
  match start and awarded +40 coins for a win (refund 20 on a draw). Now
  the player picks the entry first — 20, 40, 100, 200, 500, 1000 or 5000
  coins, with the balance shown and unaffordable options disabled — and
  the match modal shows the chosen entry ("Entry 500 · জিতলে +1000
  কয়েন"). Settlement is server-side (`startMatch` / `recordMatch` with
  a `matchId`): win pays 2× entry +30 XP, loss keeps the entry +12 XP,
  draw refunds the entry +12 XP; quitting forfeits as a loss. The game
  card reads "Entry 20–5000 · জিতলে দ্বিগুণ কয়েন".
- **One advanced bot — no difficulty levels.** The old bot picked the
  straightest line with a random angle error. The new bot (`botChooseShot`
  in `public/index.html`, step 20 of `work/adapt.py`) evaluates every
  pocketable coin for every pocket — direct shots plus 1-cushion banks
  (the mirror aim is stretched 1/0.82 because the cushion scales only
  the normal velocity component) — and scores each by value (red +10
  priority, pocketing earns another turn), make probability from the real
  cut angle and distances, foul risk from a simulated striker
  follow-through, and what the shot might gift the player. Power is
  solved backwards from the contact speed the coin needs, through
  friction and the cushion. Execution error is Gaussian, scaled by the
  shot's difficulty — the bot misses hard shots sometimes, never on
  purpose. There is no easy/medium setting anywhere, no outcome
  scripting and no forced wins or losses: the bot wins by playing well,
  and a skilled player using the aim guide can beat it. Smoke-tested
  headlessly in `test/bot-smoke.mjs` against the page's real physics
  (easy shots ~90–100%, medium cuts ~90%, banks ~80–95%, striker
  fouls 0% in the test positions).
- **Carrom only — Ludo is removed.** The v11 file had both games; this UI
  keeps only Carrom. The Ludo home card, the Ludo help section, the Ludo
  game view + canvas + engine, the dice CSS and every visible "Ludo"
  label are removed by `work/adapt.py` (step 18), so rebuilding from the
  pristine v11 copy stays Ludo-free. The server's `recordMatch` action
  still accepts the old XP-only shape (`game` + `won`, both games, for
  API compatibility with old clients), but this UI only ever plays
  Carrom and settles matches with `matchId` + `result`.
- **Level scale is /200**, not v11's /100 (`levelOf`, profile + welcome
  banner), matching the server's `floor(xp/200)+1`.
- **Auth / coins / history are server data.** Login, register, logout,
  forgot-password, topup submit (bKash + Nagad, min 300), withdraw (min
  500, deducts immediately), referral stats and the coin ledger all come
  from `/actions`; the server's Bangla errors are shown verbatim.
- **Avatar colour/photo** is a per-device local display preference; name
  and flag are saved to the server.
- **Referral friend list** shows one summary row (the server reports counts
  only, not per-friend rows).
- **No admin entry** anywhere in the player UI. The admin lives only in
  `public/admin.html`, served at `/admin` by an explicit route in
  `server.js` (before the SPA fallback). Edit that file directly — it has
  no build step.

If the v11 UI needs an action that does not exist in `src/actions.js`, do
not invent one — say so and deliver the closest faithful alternative.

# Ludo & Carrom — Public Server

A standalone, publicly deployable version of the **Ludo & Carrom Real Platform**: the
full game app (Ludo + Carrom, player accounts, topup/withdraw with bKash/Nagad,
referrals, and the admin panel) backed by **one shared SQLite database**, so a
topup request submitted by a player on any phone appears in the admin panel
immediately, and approving it credits that player's real balance.

This is a rebuild of the Muse-hosted space `ludo-carrom-real-platform` (v4) as a
plain Node server. Same 25 actions, same rules, same Bangla messages — no Muse
runtime needed.

## How it works

```
Player's phone ─┐
                ├─►  POST /actions  ─►  Node 24 + Express  ─►  SQLite (data/app.db)
Admin's phone ──┘         (one JSON API)        (all 25 actions)   (one shared DB)
```

- **Server**: `server.js` + `src/actions.js` — Express serves the built client
  from `public/` and implements `POST /actions` with the exact envelope the
  client expects: request `{action, args, actionCallId}`, success
  `{data: ...}`, error `{error: "<message>"}`.
- **Database**: SQLite file, WAL mode. Default location `./data/app.db`
  (override with `DATA_DIR`). The DB starts **empty** — no demo users, no
  copied data. Tables match the original schema exactly (`users`, `sessions`,
  `topup_requests`, `withdraw_requests`, `ledger`, `referrals`,
  `password_resets`, `admin_auth`, `admin_sessions`).
- **Client**: `public/` is the built React app (verbatim copy of the v4 build
  from the original space). It only talks to `./actions`, so it works
  unchanged against this server.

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
- Level = floor(XP / 200) + 1; win +30 XP, loss +12 XP.
- Ban blocks login and kills the account's live sessions at once; unban
  restores it.
- **Admin panel has only a login form.** The very first login sets the admin
  password — the password you type the first time *becomes* the admin
  password. There is no reset for it, so pick something memorable and keep
  it secret.
- Password reset returns the 6-digit code on screen (demo behaviour — there
  is no SMS). Codes expire after 10 minutes and work once.

## Run locally

```bash
npm install
npm start            # listens on http://localhost:3000
npm test             # full end-to-end check (53 steps, temp database)
```

Environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Folder holding `app.db` |
| `RATE_LIMIT_PER_MIN` | `600` | Per-IP request limit (`0` = off) |

Open `http://localhost:3000` — register a player, submit a topup, then open
the **অ্যাডমিন প্যানেল** button on the login screen and log in to approve it.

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
6. **Set the admin password first**: open the app, tap **অ্যাডমিন প্যানেল**,
   type the password you want — that first login *creates* the admin
   password. Do this before sharing the link, so nobody else can claim the
   admin account.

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

- **No SMS.** The forgot-password code shows on screen — fine for a small
  setup, not for production use.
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
  actions.js         All 25 actions + zod schemas + exact original rules
public/              Built React client (v4 bundle, served as static files)
test/e2e.mjs         End-to-end test: boots the server, runs 53 checks
Dockerfile           Node 24 image (no native build deps)
railway.json         Railway build/deploy config
render.yaml          Render blueprint (needs a paid plan for the disk)
```

## Rebuilding the client from source (future work)

`public/` is a frozen copy of the v4 bundle. The server API is stable, so
the bundle keeps working as-is. If you ever need to rebuild it from the
original `client/src`, three small adaptations are needed (the original is
tied to the Muse space SDK): replace `createActionClient` with a plain
`fetch` wrapper posting `{action, args}` to `/actions`; replace
`spaceQueryClient` with `new QueryClient()`; and replace the Bun-macro
`actionFields` imports with static field metadata. Nothing on the server
side changes.

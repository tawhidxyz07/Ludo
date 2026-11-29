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
- **Client**: `public/` is the built React app, rebuilt from the sources in
  `client/src/` with `npm run build:client` (see "Rebuilding the client"
  below). It only talks to `/actions`, so it works unchanged against this
  server.
- **Admin access**: the admin panel has NO button or link anywhere in the
  player UI. It opens only at the `/admin` path
  (e.g. `https://site/admin`); the login screen and the profile/settings
  menus show no trace of it. The admin view has a "গেমে ফিরুন" link back
  to `/`.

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
npm test             # full end-to-end check (54 steps, temp database)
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
client/              React client sources (adapted from the original space)
  src/               App, auth, player, admin, games, theme
  build.mjs          Rebuilds the client into public/ (npm run build:client)
  index.template.html  Shell template; build injects the hashed assets
public/              Built React client (generated by npm run build:client)
test/e2e.mjs         End-to-end test: boots the server, runs 54 checks
Dockerfile           Node 24 image (no native build deps)
railway.json         Railway build/deploy config
render.yaml          Render blueprint (needs a paid plan for the disk)
```

## Rebuilding the client from source

The client sources live in `client/src/` (adapted from the original space's
`client/src/`). The original was tied to the Muse space SDK, so three
adaptations were made, plus the admin-visibility rule:

- `client/src/api.ts` — replaces the SDK's `createActionClient` with a
  plain `fetch` wrapper posting `{action, args, actionCallId}` to
  `/actions`, with the same `{data}` / `{error}` envelope and the same
  user-facing error wording (short Bangla refusals verbatim, everything
  else the generic notice).
- `client/src/main.tsx` — replaces the SDK's shared `spaceQueryClient`
  with a local `new QueryClient()` (retry off, 30s stale time, no refetch
  on window focus — the same effective defaults).
- `client/src/fields.ts` — static form-input attributes generated verbatim
  from the server's zod request schemas (the same values the SDK's
  `actionFields` Bun macro used to inline). Regenerate with
  `bun /tmp/dump-fields.ts` from the space root + `node /tmp/gen-fields.mjs`
  if the schemas ever change.
- `client/src/safe-area.tsx` + `sdk-styles.css` — local copies of the SDK's
  top safe-area scrim and container styles, so layout is unchanged.
- **Admin visibility (the /admin rule)**: `client/src/App.tsx` shows the
  admin view ONLY when the URL path starts with `/admin`; the login screen
  (`auth.tsx`), profile "More" section and settings menu (`player.tsx`)
  have no admin button or link at all. An admin token left in
  sessionStorage does not switch the app to admin mode on a normal visit.
  Leaving the admin view navigates back to `/`, and the admin login form
  has a "গেমে ফিরুন" link to `/`.

Rebuild with:

```bash
npm run build:client   # type-checks, compiles Tailwind, bundles with esbuild
npm test               # full end-to-end check (54 steps, temp database)
```

The build writes hashed assets to `public/assets/` and regenerates
`public/index.html` from `client/index.template.html`. `server.js` serves
the same app shell for `/admin` via its SPA fallback, so no server change
is needed for the `/admin` path.

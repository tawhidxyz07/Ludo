// SQLite storage for the standalone Ludo & Carrom Real Platform server.
//
// Same tables as the original space's schema.ts / drizzle migrations
// (0002_platform_tables.sql + 0003_add_banned_flag_to_users.sql), stored in
// a single file under DATA_DIR (default ./data/app.db), WAL mode so readers
// never block the writer. The DB starts EMPTY on first boot — no demo users,
// no copied data. Timestamps are epoch-millisecond integers, exactly like
// drizzle's timestamp_ms columns.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DATA_DIR = process.env.DATA_DIR || "./data";

mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, "app.db"));

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 5000;");

// Final schema (drizzle 0002 + 0003 merged). Column names, types and
// defaults match the original migrations byte-for-byte in meaning.
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '😀',
  flag TEXT NOT NULL DEFAULT '🇧🇩',
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  wagered INTEGER NOT NULL DEFAULT 0,
  turnover_target INTEGER,
  spins_used INTEGER NOT NULL DEFAULT 0,
  refer_code TEXT NOT NULL UNIQUE,
  referred_by_id INTEGER,
  has_deposited INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  payout_method TEXT,
  payout_number TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS topup_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  sender_number TEXT NOT NULL,
  txn_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  bonus INTEGER,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS withdraw_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL,
  referred_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  code TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_auth (
  id INTEGER PRIMARY KEY,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  entry INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
`);

// Turnover rule (see src/actions.js): EVERY approved topup adds
// (deposit + 100) to the account's turnover target; every startMatch
// adds its entry to `wagered`. The first-deposit bonus does not add to
// the target. Existing databases (e.g. the live volume) get the
// columns via this boot migration — NULL target means no requirement,
// so accounts that already deposited before this change are unaffected.
// Spin wheel (see src/spin.js): 1 free spin per 2000 wagered;
// `spins_used` counts how many the player has already taken, so
// spinsAvailable = floor(wagered / 2000) - spins_used. Existing
// databases get the column via this boot migration — 0 used means
// every 2000 already wagered counts toward spins immediately.
for (const [col, ddl] of [
  ["wagered", "ALTER TABLE users ADD COLUMN wagered INTEGER NOT NULL DEFAULT 0"],
  ["turnover_target", "ALTER TABLE users ADD COLUMN turnover_target INTEGER"],
  ["spins_used", "ALTER TABLE users ADD COLUMN spins_used INTEGER NOT NULL DEFAULT 0"],
]) {
  const has = db
    .prepare("SELECT COUNT(*) AS n FROM pragma_table_info('users') WHERE name = ?")
    .get(col).n;
  if (!has) db.exec(ddl);
}

// First-deposit bonus (see src/actions.js): the bonus actually credited
// is stored on the approved topup_requests row, so the admin/player
// lists show what was paid instead of recomputing it. Existing
// databases get the column via this boot migration — NULL means "no
// bonus recorded" (rows approved before this change).
if (
  !db
    .prepare(
      "SELECT COUNT(*) AS n FROM pragma_table_info('topup_requests') WHERE name = 'bonus'",
    )
    .get().n
) {
  db.exec("ALTER TABLE topup_requests ADD COLUMN bonus INTEGER");
}

/** Run fn inside one write transaction; rollback on any throw. */
export function withTransaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw err;
  }
}

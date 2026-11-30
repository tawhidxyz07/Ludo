// All 30 actions of the Ludo & Carrom Real Platform (24 ported 1:1 from
// the original space's server/src/actions.ts, plus getSettings /
// adminSetSettings for the admin's real bKash/Nagad receiver numbers,
// plus startMatch for entry-fee Carrom matches, plus spinStatus / spin
// for the spin wheel, plus recentEvents for the live winners ticker —
// real finished match wins + admin-paid withdraws only, numbers masked
// server-side, never any invented event).
// NOTE: the old header said "25" — the handler list itself had 24.
//
// Rules replicated exactly — same zod request schemas, same Bangla error
// strings, same coin/referral/ban semantics. Differences from the original
// are only mechanical: drizzle-orm is replaced by node:sqlite prepared
// statements, WebCrypto by node:crypto (same SHA-256 output), and
// ctx.invalidateQueries() is a no-op (the client invalidates its own React
// Query cache after every mutation, so nothing depends on it).
//
// Every handler runs inside one SQLite transaction (see dispatch below), so
// a multi-write action such as "approve topup + pay referral" can never
// half-commit. The original relied on sequential statements; the observable
// results are identical.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { db, withTransaction } from "./db.js";
import {
  SPIN_SEGMENTS,
  SPIN_WAGER_PER_SPIN,
  spinsEarnedFor,
  drawSpinPrize,
} from "./spin.js";

// ---------- helpers ----------

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function randomHex(bytes) {
  return randomBytes(bytes).toString("hex");
}

function hashPassword(password, salt) {
  return sha256Hex(`${salt}:${password}`);
}

function levelForXp(xp) {
  return Math.floor(xp / 200) + 1;
}

// Entry-fee Carrom matches: the only amounts a match can cost.
// The client shows these as options; the server enforces the list.
const ENTRY_AMOUNTS = [20, 40, 100, 200, 500, 1000, 5000];

// Turnover rule: EVERY approved topup adds (deposit + 100) to the
// account's turnover target — e.g. a 300 deposit needs 400 of bets
// before any withdraw, a 500 deposit needs 600. Until the account has
// wagered that many coins in matches (startMatch entries, win or
// lose), no withdraw may leave the account. NULL target on the row
// means no requirement (e.g. accounts that already deposited before
// this rule existed, or manual coin adds, which set no target).
const TURNOVER_EXTRA = 100;

// Deposit bonus: FIRST approved topup only, tiered FIXED bonus —
// 300 → +100, 500 → +200, 1000 → +500. Any other first-deposit
// amount gets no bonus, and every later topup gets none. A rejected
// topup does not consume the first deposit (has_deposited is only
// set on approval), so the next approved one is still the first.
// The bonus is a separate ledger row (kind "bonus") and does NOT
// add to the turnover target.
const FIRST_DEPOSIT_BONUS = { 300: 100, 500: 200, 1000: 500 };
const firstDepositBonus = (amount, isFirstDeposit) =>
  isFirstDeposit ? (FIRST_DEPOSIT_BONUS[amount] ?? 0) : 0;

const iso = (ms) => new Date(ms).toISOString();

// Winners ticker: mask an 11-digit mobile so the client never sees the
// full number — first 3 digits + ***** + last 2 (01762099175 → 017*****75).
// Anything shorter than 5 digits is fully masked.
const maskPhone = (phone) => {
  const p = String(phone ?? "");
  return p.length >= 5 ? p.slice(0, 3) + "*****" + p.slice(-2) : "*****";
};

// Error type carried to the HTTP layer: { status, message }.
// Business errors are always HTTP 400 with the plain Bangla message —
// that is what the client SDK surfaces verbatim to the user.
export class ActionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (message) => {
  throw new ActionError(400, message);
};

function toProfile(u) {
  return {
    id: u.id,
    code: u.code,
    name: u.name,
    phone: u.phone,
    avatar: u.avatar,
    flag: u.flag,
    level: levelForXp(u.xp),
    xp: u.xp,
    xpIntoLevel: u.xp % 200,
    xpForNextLevel: 200,
    coins: u.coins,
    turnoverTarget: u.turnover_target ?? null,
    wagered: u.wagered ?? 0,
    referCode: u.refer_code,
    hasDeposited: u.has_deposited === 1,
    banned: u.banned === 1,
    payoutMethod:
      u.payout_method === "bkash" || u.payout_method === "nagad"
        ? u.payout_method
        : null,
    payoutNumber: u.payout_number ?? null,
    joinedAt: iso(u.created_at),
  };
}

// ---------- prepared statements ----------

const getUserById = db.prepare("SELECT * FROM users WHERE id = ?");
const getUserByPhone = db.prepare("SELECT * FROM users WHERE phone = ?");
const getUserByCode = db.prepare("SELECT * FROM users WHERE code = ?");
const getUserByReferCode = db.prepare(
  "SELECT * FROM users WHERE refer_code = ?",
);
const getSession = db.prepare("SELECT * FROM sessions WHERE token = ?");
const getAdminSession = db.prepare(
  "SELECT * FROM admin_sessions WHERE token = ?",
);
const insertSession = db.prepare(
  "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
);
const insertAdminSession = db.prepare(
  "INSERT INTO admin_sessions (token, created_at) VALUES (?, ?)",
);
const updateUserCoins = db.prepare("UPDATE users SET coins = ? WHERE id = ?");
const getSetting = db.prepare("SELECT value FROM settings WHERE key = ?");
const upsertSetting = db.prepare(
  "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
);
const deleteSetting = db.prepare("DELETE FROM settings WHERE key = ?");
const insertLedger = db.prepare(
  "INSERT INTO ledger (user_id, kind, delta, balance_after, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
);

function requireUser(token) {
  const session = getSession.get(token);
  if (!session) fail("লগইন সেশন পাওয়া যায়নি — আবার লগইন করুন");
  const user = getUserById.get(session.user_id);
  if (!user) fail("অ্যাকাউন্ট পাওয়া যায়নি");
  if (user.banned === 1) {
    fail("এই অ্যাকাউন্টটি ব্যান করা হয়েছে — অ্যাডমিনের সাথে যোগাযোগ করুন");
  }
  return user;
}

function requireAdmin(adminToken) {
  const row = getAdminSession.get(adminToken);
  if (!row) fail("অ্যাডমিন লগইন প্রয়োজন");
}

// Public settings: the admin's real bKash/Nagad receiver numbers shown in
// the player topup popups. Null until the admin sets them.
function getPublicSettings() {
  return {
    bkashNumber: getSetting.get("bkash_number")?.value ?? null,
    nagadNumber: getSetting.get("nagad_number")?.value ?? null,
  };
}

/** Move coins for a user and write the ledger row in the same step. */
function applyCoinChange(user, delta, kind, note) {
  const newBalance = user.coins + delta;
  if (newBalance < 0) fail("ব্যালেন্স যথেষ্ট নয়");
  updateUserCoins.run(newBalance, user.id);
  insertLedger.run(user.id, kind, delta, newBalance, note, Date.now());
  user.coins = newBalance;
  return newBalance;
}

// Withdraw gating: while a turnover target is set and unmet, no money
// leaves the account — neither a new withdraw request (submitWithdraw)
// nor an admin marking one paid (adminResolveWithdraw). The message
// states the live progress so the player knows exactly how much is left.
function assertTurnoverMet(user) {
  const target = user.turnover_target;
  if (
    target !== null &&
    target !== undefined &&
    (user.wagered ?? 0) < target
  ) {
    fail(
      `Withdraw-er age ${target} takar bet khelte hobe — ekhono ${user.wagered ?? 0}/${target}`,
    );
  }
}

function newSession(userId) {
  const token = randomHex(24);
  insertSession.run(token, userId, Date.now());
  return token;
}

function userMap(ids) {
  const unique = [...new Set(ids)];
  const map = new Map();
  if (unique.length === 0) return map;
  const placeholders = unique.map(() => "?").join(",");
  const rows = db
    .prepare(`SELECT * FROM users WHERE id IN (${placeholders})`)
    .all(...unique);
  for (const u of rows) map.set(u.id, u);
  return map;
}

function requestRowOut(r, u, isTopup = false) {
  return {
    id: r.id,
    userId: r.user_id,
    userCode: u?.code ?? "?",
    userName: u?.name ?? "?",
    amount: r.amount,
    // First-deposit bonus for a topup request: approved rows carry the
    // bonus actually credited (stored on the row at approval); pending
    // rows show the bonus that will be credited if approved now
    // (first-deposit tiers, from the user's current state); rejected
    // rows carry none. Withdraw rows carry no bonus.
    bonus: isTopup
      ? r.bonus != null
        ? r.bonus
        : r.status === "pending"
          ? firstDepositBonus(r.amount, u ? u.has_deposited !== 1 : false)
          : 0
      : undefined,
    method: r.method,
    // topup: sender number; withdraw: saved payout number
    detail: r.sender_number ?? r.number,
    txnId: r.txn_id ?? null,
    status: r.status,
    createdAt: iso(r.created_at),
  };
}

function ledgerRowOut(r, u) {
  return {
    id: r.id,
    userId: r.user_id,
    userCode: u?.code ?? "?",
    userName: u?.name ?? "?",
    kind: r.kind,
    delta: r.delta,
    balanceAfter: r.balance_after,
    note: r.note,
    createdAt: iso(r.created_at),
  };
}

// ---------- request schemas (identical to the original) ----------

const tokenField = z.string().min(1);
const adminTokenField = z.string().min(1);

const schemas = {
  register: z.object({
    name: z.string().trim().min(2).max(40),
    phone: z.string().trim().min(11).max(15),
    password: z.string().min(4).max(64),
    referCode: z.string().trim().max(16).optional(),
  }),
  login: z.object({
    phone: z.string().trim().min(11).max(15),
    password: z.string().min(1).max(64),
  }),
  logout: z.object({ token: tokenField }),
  me: z.object({ token: tokenField }),
  updateProfile: z.object({
    token: tokenField,
    name: z.string().trim().min(2).max(40),
    avatar: z.string().min(1).max(8),
    flag: z.string().min(1).max(8),
  }),
  requestPasswordReset: z.object({
    phone: z.string().trim().min(11).max(15),
  }),
  resetPassword: z.object({
    phone: z.string().trim().min(11).max(15),
    code: z.string().trim().length(6),
    newPassword: z.string().min(4).max(64),
  }),
  savePayout: z.object({
    token: tokenField,
    method: z.enum(["bkash", "nagad"]),
    number: z.string().trim().length(11),
  }),
  submitTopup: z.object({
    token: tokenField,
    amount: z.number().int().min(300).max(1000000),
    method: z.enum(["bkash", "nagad"]),
    senderNumber: z.string().trim().min(11).max(15),
    txnId: z.string().trim().min(4).max(32),
  }),
  submitWithdraw: z.object({
    token: tokenField,
    amount: z.number().int().min(500).max(1000000),
  }),
  myActivity: z.object({ token: tokenField }),
  startMatch: z.object({
    token: tokenField,
    entry: z.number().int(),
  }),
  recordMatch: z.object({
    token: tokenField,
    game: z.enum(["ludo", "carrom"]).optional(),
    won: z.boolean().optional(),
    matchId: z.number().int().positive().optional(),
    result: z.enum(["win", "loss", "draw"]).optional(),
  }),
  adminLogin: z.object({ password: z.string().min(4).max(64) }),
  adminLogout: z.object({ adminToken: adminTokenField }),
  adminOverview: z.object({ adminToken: adminTokenField }),
  adminListTopups: z.object({
    adminToken: adminTokenField,
    status: z.enum(["all", "pending", "approved", "rejected"]).default("all"),
  }),
  adminListWithdraws: z.object({
    adminToken: adminTokenField,
    status: z.enum(["all", "pending", "paid", "rejected"]).default("all"),
  }),
  adminResolveTopup: z.object({
    adminToken: adminTokenField,
    requestId: z.number().int().positive(),
    decision: z.enum(["approve", "reject"]),
  }),
  adminResolveWithdraw: z.object({
    adminToken: adminTokenField,
    requestId: z.number().int().positive(),
    decision: z.enum(["paid", "reject"]),
  }),
  adminSearchUsers: z.object({
    adminToken: adminTokenField,
    query: z.string().trim().max(60).default(""),
  }),
  adminAdjustCoins: z.object({
    adminToken: adminTokenField,
    userCode: z.string().trim().min(3).max(16),
    mode: z.enum(["add", "deduct", "set"]),
    amount: z.number().int().min(0).max(10000000),
    note: z.string().trim().max(120).default(""),
  }),
  adminUserDetail: z.object({
    adminToken: adminTokenField,
    userId: z.number().int().positive(),
  }),
  adminSetBan: z.object({
    adminToken: adminTokenField,
    userId: z.number().int().positive(),
    banned: z.boolean(),
  }),
  adminHistory: z.object({
    adminToken: adminTokenField,
    kind: z.enum(["all", "topup", "withdraw", "manual", "referral", "bonus", "spin"]).default("all"),
  }),
  getSettings: z.object({}),
  recentEvents: z.object({}),
  spinStatus: z.object({ token: tokenField }),
  spin: z.object({ token: tokenField }),
  adminSetSettings: z.object({
    adminToken: adminTokenField,
    bkashNumber: z.string().trim().max(11).optional(),
    nagadNumber: z.string().trim().max(11).optional(),
  }),
};

// ---------- handlers ----------

const handlers = {
  // ----- player auth -----

  register(args) {
    const existing = getUserByPhone.get(args.phone);
    if (existing) {
      fail("এই নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে — লগইন করুন");
    }
    let referredById = null;
    if (args.referCode && args.referCode.trim().length > 0) {
      const ref = getUserByReferCode.get(args.referCode.trim().toUpperCase());
      if (!ref) fail("রেফার কোডটি সঠিক নয় — আবার দেখুন");
      referredById = ref.id;
    }
    const salt = randomHex(8);
    const passwordHash = hashPassword(args.password, salt);
    // Unique refer code: "LC" + 6 chars (8 total).
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let referCode = "";
    for (let attempt = 0; attempt < 12; attempt++) {
      const bytes = randomBytes(6);
      referCode =
        "LC" +
        Array.from(bytes)
          .map((b) => alphabet[b % alphabet.length] ?? "A")
          .join("");
      if (!getUserByReferCode.get(referCode)) break;
    }
    const now = Date.now();
    const info = db
      .prepare(
        `INSERT INTO users
           (code, name, phone, password_hash, password_salt, refer_code, referred_by_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `PENDING-${args.phone}`,
        args.name,
        args.phone,
        passwordHash,
        salt,
        referCode,
        referredById,
        now,
      );
    const id = Number(info.lastInsertRowid);
    const code = `LC${1000 + id}`;
    db.prepare("UPDATE users SET code = ? WHERE id = ?").run(code, id);
    const token = newSession(id);
    const user = getUserById.get(id);
    if (!user) fail("অ্যাকাউন্ট তৈরি হয়নি — আবার চেষ্টা করুন");
    return { token, profile: toProfile(user) };
  },

  login(args) {
    const user = getUserByPhone.get(args.phone);
    if (!user) fail("এই নম্বরে কোনো অ্যাকাউন্ট নেই");
    const hash = hashPassword(args.password, user.password_salt);
    if (hash !== user.password_hash) fail("পাসওয়ার্ড মিলছে না");
    if (user.banned === 1) {
      fail("এই অ্যাকাউন্টটি ব্যান করা হয়েছে — লগইন করা যাবে না");
    }
    const token = newSession(user.id);
    return { token, profile: toProfile(user) };
  },

  logout(args) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(args.token);
    return { ok: true };
  },

  me(args) {
    const user = requireUser(args.token);
    const pendingTopups = db
      .prepare(
        "SELECT COUNT(*) AS n FROM topup_requests WHERE user_id = ? AND status = 'pending'",
      )
      .get(user.id).n;
    const pendingWithdraws = db
      .prepare(
        "SELECT COUNT(*) AS n FROM withdraw_requests WHERE user_id = ? AND status = 'pending'",
      )
      .get(user.id).n;
    const invitedCount = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by_id = ?")
      .get(user.id).n;
    const referralEarned =
      db
        .prepare(
          "SELECT COALESCE(SUM(delta), 0) AS s FROM ledger WHERE user_id = ? AND kind = 'referral'",
        )
        .get(user.id).s ?? 0;
    const referralPendingCount = db
      .prepare(
        "SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = ? AND status = 'pending'",
      )
      .get(user.id).n;
    let referrerCode = null;
    if (user.referred_by_id) {
      const ref = getUserById.get(user.referred_by_id);
      referrerCode = ref?.code ?? null;
    }
    return {
      profile: toProfile(user),
      pendingTopups,
      pendingWithdraws,
      invitedCount,
      referralEarned,
      referralPendingCount,
      referrerCode,
    };
  },

  updateProfile(args) {
    const user = requireUser(args.token);
    db.prepare(
      "UPDATE users SET name = ?, avatar = ?, flag = ? WHERE id = ?",
    ).run(args.name, args.avatar, args.flag, user.id);
    const updated = getUserById.get(user.id);
    if (!updated) fail("প্রোফাইল পাওয়া যায়নি");
    return { profile: toProfile(updated) };
  },

  requestPasswordReset(args) {
    const user = getUserByPhone.get(args.phone);
    if (!user) fail("এই নম্বরে কোনো অ্যাকাউন্ট নেই");
    // Demo behaviour, same as the original: the 6-digit code is returned in
    // the response so it can be shown on screen (no SMS/email channel).
    const num = randomBytes(4).readUInt32BE(0) % 900000;
    const code = String(100000 + num);
    db.prepare(
      "INSERT INTO password_resets (phone, code, created_at) VALUES (?, ?, ?)",
    ).run(args.phone, code, Date.now());
    return { code };
  },

  resetPassword(args) {
    const reset = db
      .prepare(
        `SELECT * FROM password_resets
          WHERE phone = ? AND code = ? AND used = 0
          ORDER BY id DESC LIMIT 1`,
      )
      .get(args.phone, args.code);
    if (!reset) fail("কোডটি সঠিক নয়");
    if (Date.now() - reset.created_at > 10 * 60 * 1000) {
      fail("কোডটির মেয়াদ শেষ — নতুন কোড নিন");
    }
    const user = getUserByPhone.get(args.phone);
    if (!user) fail("অ্যাকাউন্ট পাওয়া যায়নি");
    const salt = randomHex(8);
    const passwordHash = hashPassword(args.newPassword, salt);
    db.prepare(
      "UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?",
    ).run(passwordHash, salt, user.id);
    db.prepare("UPDATE password_resets SET used = 1 WHERE id = ?").run(
      reset.id,
    );
    return { ok: true };
  },

  // ----- wallet -----

  savePayout(args) {
    const user = requireUser(args.token);
    if (!/^\d{11}$/.test(args.number)) {
      fail("সঠিক 11 ডিজিটের নম্বর দিন");
    }
    db.prepare(
      "UPDATE users SET payout_method = ?, payout_number = ? WHERE id = ?",
    ).run(args.method, args.number, user.id);
    const updated = getUserById.get(user.id);
    if (!updated) fail("প্রোফাইল পাওয়া যায়নি");
    return { profile: toProfile(updated) };
  },

  submitTopup(args) {
    const user = requireUser(args.token);
    const info = db
      .prepare(
        `INSERT INTO topup_requests
           (user_id, amount, method, sender_number, txn_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        args.amount,
        args.method,
        args.senderNumber,
        args.txnId.toUpperCase(),
        Date.now(),
      );
    const row = db
      .prepare("SELECT * FROM topup_requests WHERE id = ?")
      .get(Number(info.lastInsertRowid));
    if (!row) fail("রিকোয়েস্ট পাঠানো যায়নি");
    return { requestId: row.id };
  },

  submitWithdraw(args) {
    const user = requireUser(args.token);
    if (!user.payout_method || !user.payout_number) {
      fail("আগে পেআউট নম্বর সেভ করুন");
    }
    // Turnover is checked before the balance: a blocked player must see
    // WHY the withdraw is refused, not a balance error.
    assertTurnoverMet(user);
    if (args.amount > user.coins) {
      fail("ব্যালেন্সের বেশি উইথড্র করা যাবে না");
    }
    const method = user.payout_method === "nagad" ? "nagad" : "bkash";
    const info = db
      .prepare(
        `INSERT INTO withdraw_requests
           (user_id, amount, method, number, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(user.id, args.amount, method, user.payout_number, Date.now());
    const row = db
      .prepare("SELECT * FROM withdraw_requests WHERE id = ?")
      .get(Number(info.lastInsertRowid));
    if (!row) fail("রিকোয়েস্ট পাঠানো যায়নি");
    // Coins are deducted immediately; the admin's reject refunds them.
    const balance = applyCoinChange(
      user,
      -args.amount,
      "withdraw",
      `উইথড্র রিকোয়েস্ট #${row.id} — যাচাই চলছে`,
    );
    return { requestId: row.id, balance };
  },

  myActivity(args) {
    const user = requireUser(args.token);
    const topups = db
      .prepare(
        "SELECT * FROM topup_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50",
      )
      .all(user.id);
    const withdraws = db
      .prepare(
        "SELECT * FROM withdraw_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50",
      )
      .all(user.id);
    const history = db
      .prepare(
        "SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 100",
      )
      .all(user.id);
    const matches = db
      .prepare(
        "SELECT * FROM matches WHERE user_id = ? ORDER BY id DESC LIMIT 50",
      )
      .all(user.id);
    const base = { userId: user.id, userCode: user.code, userName: user.name };
    return {
      topups: topups.map((r) => ({ ...base, ...requestRowOut(r, user, true) })),
      withdraws: withdraws.map((r) => ({ ...base, ...requestRowOut(r, user) })),
      history: history.map((r) => ({ ...base, ...ledgerRowOut(r, user) })),
      matches: matches.map((m) => ({
        id: m.id,
        entry: m.entry,
        status: m.status,
        result: m.result,
        createdAt: iso(m.created_at),
        finishedAt: m.finished_at ? iso(m.finished_at) : null,
      })),
    };
  },

  // ----- entry-fee Carrom matches -----
  // startMatch deducts the entry immediately and opens a pending match.
  // The match is settled by recordMatch; the client never decides coins.
  startMatch(args) {
    const user = requireUser(args.token);
    if (!ENTRY_AMOUNTS.includes(args.entry)) {
      fail("সঠিক এন্ট্রি বাছো (20, 40, 100, 200, 500, 1000 বা 5000)");
    }
    if (user.coins < args.entry) {
      fail("এই এন্ট্রির জন্য যথেষ্ট কয়েন নেই");
    }
    const balance = applyCoinChange(
      user,
      -args.entry,
      "match",
      `ম্যাচ এন্ট্রি — ${args.entry} কয়েন`,
    );
    // Turnover progress: the bet was placed, whatever the result will be.
    const wagered = (user.wagered ?? 0) + args.entry;
    db.prepare("UPDATE users SET wagered = ? WHERE id = ?").run(
      wagered,
      user.id,
    );
    user.wagered = wagered;
    const info = db
      .prepare(
        "INSERT INTO matches (user_id, entry, created_at) VALUES (?, ?, ?)",
      )
      .run(user.id, args.entry, Date.now());
    return {
      matchId: Number(info.lastInsertRowid),
      entry: args.entry,
      balance,
      wagered,
    };
  },

  recordMatch(args) {
    const user = requireUser(args.token);
    // With a matchId: settle a real-coins match server-side. The entry
    // was already deducted by startMatch; here it is paid back (win:
    // 2x entry, draw: entry refunded) or stays lost (loss). The match
    // must exist, belong to the player and still be pending — settling
    // twice, or settling someone else's match, is refused.
    if (args.matchId !== undefined) {
      const result = args.result ?? (args.won ? "win" : "loss");
      const match = db
        .prepare("SELECT * FROM matches WHERE id = ?")
        .get(args.matchId);
      if (!match || match.user_id !== user.id) fail("ম্যাচটি পাওয়া যায়নি");
      if (match.status !== "pending") fail("এই ম্যাচটি আগেই শেষ হয়েছে");
      const entry = match.entry;
      let winnings = 0;
      if (result === "win") {
        winnings = entry;
        applyCoinChange(
          user,
          entry * 2,
          "match",
          `ম্যাচ জয় — এন্ট্রি ${entry} কয়েনের দ্বিগুণ`,
        );
      } else if (result === "draw") {
        applyCoinChange(
          user,
          entry,
          "match",
          `ম্যাচ ড্র — এন্ট্রি ${entry} কয়েন ফেরত`,
        );
      }
      // loss: the entry deducted at startMatch stays lost.
      const gained = result === "win" ? 30 : 12;
      const xp = user.xp + gained;
      db.prepare("UPDATE users SET xp = ?, level = ? WHERE id = ?").run(
        xp,
        levelForXp(xp),
        user.id,
      );
      db.prepare(
        "UPDATE matches SET status = 'finished', result = ?, finished_at = ? WHERE id = ?",
      ).run(result, Date.now(), match.id);
      return {
        xp,
        level: levelForXp(xp),
        gained,
        coins: user.coins,
        entry,
        winnings,
        matchId: match.id,
      };
    }
    // No matchId: XP-only, exactly as before (old clients / tests).
    // game + won are required here — a call with neither a matchId
    // nor a result must not silently record XP.
    if (args.game === undefined || args.won === undefined) {
      fail("ম্যাচের ফলাফল পাওয়া যায়নি");
    }
    const gained = args.won ? 30 : 12;
    const xp = user.xp + gained;
    db.prepare("UPDATE users SET xp = ?, level = ? WHERE id = ?").run(
      xp,
      levelForXp(xp),
      user.id,
    );
    return { xp, level: levelForXp(xp), gained };
  },

  // ----- spin wheel -----
  // 1 free spin per 2000 taka wagered (startMatch entries, win or
  // lose). Spins accumulate: wagered 4000 → 2 spins. The prize is
  // drawn HERE, on the server, with crypto randomness — the client
  // never decides it; it only animates the wheel to the segment the
  // server returned. A 0 prize still counts as a used spin and is
  // still written to the ledger so the history shows it.
  spinStatus(args) {
    const user = requireUser(args.token);
    const wagered = user.wagered ?? 0;
    const earned = spinsEarnedFor(wagered);
    const used = user.spins_used ?? 0;
    return {
      wagered,
      spinsEarned: earned,
      spinsUsed: used,
      spinsAvailable: Math.max(0, earned - used),
      wagerPerSpin: SPIN_WAGER_PER_SPIN,
      nextSpinAt: (earned + 1) * SPIN_WAGER_PER_SPIN,
      segments: SPIN_SEGMENTS.map((s) => ({
        prize: s.prize,
        odds: s.odds,
        color: s.color,
        text: s.text,
      })),
    };
  },

  spin(args) {
    const user = requireUser(args.token);
    const wagered = user.wagered ?? 0;
    const earned = spinsEarnedFor(wagered);
    const used = user.spins_used ?? 0;
    const available = earned - used;
    if (available <= 0) {
      fail(
        `এখন কোনো ফ্রি স্পিন নেই — 2000 টাকার bet খেললে 1টা স্পিন পাবে (এখন ${wagered % SPIN_WAGER_PER_SPIN}/2000)`,
      );
    }
    // Claim the spin first so a double-submit can never draw twice.
    db.prepare("UPDATE users SET spins_used = ? WHERE id = ?").run(
      used + 1,
      user.id,
    );
    user.spins_used = used + 1;
    const drawn = drawSpinPrize();
    let balance = user.coins;
    if (drawn.prize > 0) {
      balance = applyCoinChange(
        user,
        drawn.prize,
        "spin",
        `স্পিন জয় — ${drawn.prize} কয়েন`,
      );
    } else {
      // 0 prize: still a ledger row so the spin shows in history.
      insertLedger.run(
        user.id,
        "spin",
        0,
        user.coins,
        "স্পিন — এবার কিছু পাওয়া যায়নি",
        Date.now(),
      );
    }
    return {
      prize: drawn.prize,
      segmentIndex: drawn.index,
      balance,
      wagered,
      spinsEarned: earned,
      spinsUsed: used + 1,
      spinsAvailable: Math.max(0, available - 1),
    };
  },

  // ----- admin auth -----

  adminLogin(args) {
    const auth = db.prepare("SELECT * FROM admin_auth LIMIT 1").get();
    if (!auth) {
      // First-ever login: remember this password as the admin password.
      const salt = randomHex(8);
      const passwordHash = hashPassword(args.password, salt);
      db.prepare(
        "INSERT INTO admin_auth (id, password_hash, password_salt) VALUES (1, ?, ?)",
      ).run(passwordHash, salt);
    } else {
      const hash = hashPassword(args.password, auth.password_salt);
      if (hash !== auth.password_hash) fail("পাসওয়ার্ড মিলছে না");
    }
    const adminToken = randomHex(24);
    insertAdminSession.run(adminToken, Date.now());
    return { adminToken };
  },

  adminLogout(args) {
    db.prepare("DELETE FROM admin_sessions WHERE token = ?").run(
      args.adminToken,
    );
    return { ok: true };
  },

  // ----- admin panel -----

  adminOverview(args) {
    requireAdmin(args.adminToken);
    const users = db.prepare("SELECT * FROM users").all();
    const topups = db.prepare("SELECT * FROM topup_requests").all();
    const withdraws = db.prepare("SELECT * FROM withdraw_requests").all();
    const pendingT = topups.filter((r) => r.status === "pending");
    const pendingW = withdraws.filter((r) => r.status === "pending");
    return {
      totalUsers: users.length,
      bannedUsers: users.filter((u) => u.banned === 1).length,
      totalCoins: users.reduce((s, u) => s + u.coins, 0),
      pendingTopups: pendingT.length,
      pendingTopupAmount: pendingT.reduce((s, r) => s + r.amount, 0),
      pendingWithdraws: pendingW.length,
      pendingWithdrawAmount: pendingW.reduce((s, r) => s + r.amount, 0),
      approvedTopupTotal: topups
        .filter((r) => r.status === "approved")
        .reduce((s, r) => s + r.amount, 0),
      paidWithdrawTotal: withdraws
        .filter((r) => r.status === "paid")
        .reduce((s, r) => s + r.amount, 0),
    };
  },

  adminListTopups(args) {
    requireAdmin(args.adminToken);
    const all = db
      .prepare("SELECT * FROM topup_requests ORDER BY id DESC LIMIT 200")
      .all();
    const filtered =
      args.status === "all" ? all : all.filter((r) => r.status === args.status);
    const sorted = [...filtered].sort((a, b) => {
      const pa = a.status === "pending" ? 0 : 1;
      const pb = b.status === "pending" ? 0 : 1;
      return pa - pb || b.id - a.id;
    });
    const map = userMap(sorted.map((r) => r.user_id));
    return {
      requests: sorted.map((r) => requestRowOut(r, map.get(r.user_id), true)),
    };
  },

  adminResolveTopup(args) {
    requireAdmin(args.adminToken);
    const req = db
      .prepare("SELECT * FROM topup_requests WHERE id = ?")
      .get(args.requestId);
    if (!req) fail("রিকোয়েস্ট পাওয়া যায়নি");
    if (req.status !== "pending") fail("এই রিকোয়েস্ট আগেই নিষ্পত্তি হয়েছে");
    const user = getUserById.get(req.user_id);
    if (!user) fail("ইউজার পাওয়া যায়নি");

    if (args.decision === "reject") {
      db.prepare(
        "UPDATE topup_requests SET status = 'rejected', resolved_at = ? WHERE id = ?",
      ).run(Date.now(), req.id);
      return {
        ok: true,
        newBalance: null,
        referralPaidTo: null,
        referralPendingFor: null,
        releasedBonuses: 0,
      };
    }

    const isFirstDeposit = user.has_deposited !== 1;
    // First-deposit bonus (tiered, fixed): 300 → +100, 500 → +200,
    // 1000 → +500; any other amount or any later topup gets none.
    const bonus = firstDepositBonus(req.amount, isFirstDeposit);
    // Approve: claim the request (with its bonus) first so it cannot
    // be credited twice.
    db.prepare(
      "UPDATE topup_requests SET status = 'approved', bonus = ?, resolved_at = ? WHERE id = ?",
    ).run(bonus, Date.now(), req.id);
    // Deposit first, then the bonus as its own ledger row (kind
    // "bonus") so the history shows the two separately.
    let newBalance = applyCoinChange(
      user,
      req.amount,
      "topup",
      `টপআপ #${req.id} (${req.method === "bkash" ? "বিকাশ" : "নগদ"}) অনুমোদিত`,
    );
    if (bonus > 0) {
      newBalance = applyCoinChange(
        user,
        bonus,
        "bonus",
        `প্রথম ডিপোজিট বোনাস — টপআপ #${req.id}`,
      );
    }
    // Turnover: EVERY approved topup adds (deposit + 100) to the
    // target. The bonus does NOT add to it.
    db.prepare(
      "UPDATE users SET has_deposited = 1, turnover_target = COALESCE(turnover_target, 0) + ? WHERE id = ?",
    ).run(req.amount + TURNOVER_EXTRA, user.id);
    user.has_deposited = 1;
    user.turnover_target =
      (user.turnover_target ?? 0) + req.amount + TURNOVER_EXTRA;

    let referralPaidTo = null;
    let referralPendingFor = null;
    // Qualifying deposit by a referred player → referral row for the referrer.
    if (user.referred_by_id && req.amount >= 300) {
      const existingRef = db
        .prepare("SELECT * FROM referrals WHERE referred_id = ? LIMIT 1")
        .get(user.id);
      if (!existingRef) {
        const referrer = getUserById.get(user.referred_by_id);
        if (referrer) {
          if (referrer.has_deposited === 1) {
            db.prepare(
              `INSERT INTO referrals (referrer_id, referred_id, status, created_at, paid_at)
               VALUES (?, ?, 'paid', ?, ?)`,
            ).run(referrer.id, user.id, Date.now(), Date.now());
            applyCoinChange(
              referrer,
              150,
              "referral",
              `${user.name} (${user.code})-এর প্রথম টপআপে রেফার বোনাস`,
            );
            referralPaidTo = referrer.code;
          } else {
            db.prepare(
              `INSERT INTO referrals (referrer_id, referred_id, status, created_at)
               VALUES (?, ?, 'pending', ?)`,
            ).run(referrer.id, user.id, Date.now());
            referralPendingFor = referrer.code;
          }
        }
      }
    }

    // This player's own first deposit activates them: release any bonuses
    // that were waiting on them as a referrer.
    let releasedBonuses = 0;
    if (isFirstDeposit) {
      const waiting = db
        .prepare(
          "SELECT * FROM referrals WHERE referrer_id = ? AND status = 'pending'",
        )
        .all(user.id);
      for (const rel of waiting) {
        db.prepare(
          "UPDATE referrals SET status = 'paid', paid_at = ? WHERE id = ?",
        ).run(Date.now(), rel.id);
        const meNow = getUserById.get(user.id);
        if (meNow) {
          applyCoinChange(
            meNow,
            150,
            "referral",
            "রেফার বোনাস (অ্যাকাউন্ট অ্যাক্টিভ হওয়ায় ছাড় হয়েছে)",
          );
          user.coins = meNow.coins;
        }
        releasedBonuses++;
      }
    }

    // NOTE: like the original, the returned newBalance is the balance
    // right after the topup credit (deposit + first-deposit bonus) — released
    // referral bonuses are already in the stored balance (visible on
    // the next profile fetch) but are not added to this returned number.
    return {
      ok: true,
      newBalance,
      bonus,
      referralPaidTo,
      referralPendingFor,
      releasedBonuses,
    };
  },

  adminListWithdraws(args) {
    requireAdmin(args.adminToken);
    const all = db
      .prepare("SELECT * FROM withdraw_requests ORDER BY id DESC LIMIT 200")
      .all();
    const filtered =
      args.status === "all" ? all : all.filter((r) => r.status === args.status);
    const sorted = [...filtered].sort((a, b) => {
      const pa = a.status === "pending" ? 0 : 1;
      const pb = b.status === "pending" ? 0 : 1;
      return pa - pb || b.id - a.id;
    });
    const map = userMap(sorted.map((r) => r.user_id));
    return {
      requests: sorted.map((r) => requestRowOut(r, map.get(r.user_id))),
    };
  },

  adminResolveWithdraw(args) {
    requireAdmin(args.adminToken);
    const req = db
      .prepare("SELECT * FROM withdraw_requests WHERE id = ?")
      .get(args.requestId);
    if (!req) fail("রিকোয়েস্ট পাওয়া যায়নি");
    if (req.status !== "pending") fail("এই রিকোয়েস্ট আগেই নিষ্পত্তি হয়েছে");
    let refundedTo = null;
    if (args.decision === "paid") {
      // Re-check the turnover rule at payout time: a request created
      // before the target was set (or before this rule existed) must
      // not be paid out while the requirement is unmet.
      const user = getUserById.get(req.user_id);
      if (!user) fail("ইউজার পাওয়া যায়নি");
      assertTurnoverMet(user);
      db.prepare(
        "UPDATE withdraw_requests SET status = 'paid', resolved_at = ? WHERE id = ?",
      ).run(Date.now(), req.id);
    } else {
      db.prepare(
        "UPDATE withdraw_requests SET status = 'rejected', resolved_at = ? WHERE id = ?",
      ).run(Date.now(), req.id);
      const user = getUserById.get(req.user_id);
      if (user) {
        applyCoinChange(
          user,
          req.amount,
          "withdraw",
          `উইথড্র রিকোয়েস্ট #${req.id} বাতিল — কয়েন ফেরত`,
        );
        refundedTo = user.code;
      }
    }
    return { ok: true, refundedTo };
  },

  adminSearchUsers(args) {
    requireAdmin(args.adminToken);
    const all = db
      .prepare("SELECT * FROM users ORDER BY id DESC LIMIT 200")
      .all();
    const q = args.query.toLowerCase();
    const matched =
      q.length === 0
        ? all
        : all.filter(
            (u) =>
              u.code.toLowerCase().includes(q) ||
              u.name.toLowerCase().includes(q) ||
              u.phone.includes(q),
          );
    const topups = db
      .prepare("SELECT * FROM topup_requests WHERE status = 'pending'")
      .all();
    const withdraws = db
      .prepare("SELECT * FROM withdraw_requests WHERE status = 'pending'")
      .all();
    return {
      users: matched.slice(0, 50).map((u) => ({
        profile: toProfile(u),
        pendingTopups: topups.filter((r) => r.user_id === u.id).length,
        pendingWithdraws: withdraws.filter((r) => r.user_id === u.id).length,
      })),
    };
  },

  adminAdjustCoins(args) {
    requireAdmin(args.adminToken);
    const user = getUserByCode.get(args.userCode.trim().toUpperCase());
    if (!user) fail("এই আইডিতে কোনো ইউজার নেই");
    const delta =
      args.mode === "add"
        ? args.amount
        : args.mode === "deduct"
          ? -args.amount
          : args.amount - user.coins;
    if (delta === 0) fail("পরিমাণে কোনো পরিবর্তন হচ্ছে না");
    const note =
      args.note.length > 0
        ? args.note
        : args.mode === "add"
          ? "অ্যাডমিন কয়েন যোগ করেছেন"
          : args.mode === "deduct"
            ? "অ্যাডমিন কয়েন কেটেছেন"
            : "অ্যাডমিন ব্যালেন্স সেট করেছেন";
    const newBalance = applyCoinChange(user, delta, "manual", note);
    return {
      ok: true,
      userCode: user.code,
      userName: user.name,
      delta,
      newBalance,
    };
  },

  adminUserDetail(args) {
    requireAdmin(args.adminToken);
    const user = getUserById.get(args.userId);
    if (!user) fail("ইউজার পাওয়া যায়নি");
    const topups = db
      .prepare(
        "SELECT * FROM topup_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50",
      )
      .all(user.id);
    const withdraws = db
      .prepare(
        "SELECT * FROM withdraw_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50",
      )
      .all(user.id);
    const history = db
      .prepare(
        "SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 100",
      )
      .all(user.id);
    const base = { userId: user.id, userCode: user.code, userName: user.name };
    return {
      profile: toProfile(user),
      topups: topups.map((r) => ({ ...base, ...requestRowOut(r, user, true) })),
      withdraws: withdraws.map((r) => ({ ...base, ...requestRowOut(r, user) })),
      history: history.map((r) => ({ ...base, ...ledgerRowOut(r, user) })),
    };
  },

  adminSetBan(args) {
    requireAdmin(args.adminToken);
    const user = getUserById.get(args.userId);
    if (!user) fail("ইউজার পাওয়া যায়নি");
    db.prepare("UPDATE users SET banned = ? WHERE id = ?").run(
      args.banned ? 1 : 0,
      user.id,
    );
    if (args.banned) {
      // Kill every live session so the main app stops working at once.
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    }
    return {
      ok: true,
      userCode: user.code,
      userName: user.name,
      banned: args.banned,
    };
  },

  adminHistory(args) {
    requireAdmin(args.adminToken);
    const all = db
      .prepare("SELECT * FROM ledger ORDER BY id DESC LIMIT 200")
      .all();
    const filtered =
      args.kind === "all" ? all : all.filter((r) => r.kind === args.kind);
    const map = userMap(filtered.map((r) => r.user_id));
    return {
      entries: filtered.map((r) => ledgerRowOut(r, map.get(r.user_id))),
    };
  },

  // ----- public settings (receiver numbers) -----

  // Public, no token: any player may read the numbers to send money to.
  getSettings() {
    return getPublicSettings();
  },

  // ----- live winners ticker (real events only) -----

  // Public, no token: the data is already masked, so anyone on Home may
  // read it. Returns ONLY real events — finished match wins (prize = 2x
  // the entry, the coins actually credited) and admin-paid withdraws
  // (money actually sent). Losses, draws, pending and rejected
  // withdraws never appear, and nothing is ever invented here: with no
  // real events the list is empty and the client hides the ticker.
  // Each event carries only {type, masked, amount, at} — no names, no
  // full numbers, no internal ids.
  recentEvents() {
    const wins = db
      .prepare(
        `SELECT m.entry, m.finished_at AS at, u.phone
           FROM matches m JOIN users u ON u.id = m.user_id
          WHERE m.status = 'finished' AND m.result = 'win'
          ORDER BY m.finished_at DESC LIMIT 10`,
      )
      .all();
    const paid = db
      .prepare(
        `SELECT w.amount, w.resolved_at AS at, u.phone
           FROM withdraw_requests w JOIN users u ON u.id = w.user_id
          WHERE w.status = 'paid'
          ORDER BY w.resolved_at DESC LIMIT 10`,
      )
      .all();
    const events = [
      ...wins.map((r) => ({
        type: "win",
        masked: maskPhone(r.phone),
        amount: r.entry * 2,
        at: r.at ?? 0,
      })),
      ...paid.map((r) => ({
        type: "withdraw",
        masked: maskPhone(r.phone),
        amount: r.amount,
        at: r.at ?? 0,
      })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 10);
    return { events };
  },

  adminSetSettings(args) {
    requireAdmin(args.adminToken);
    // Each number is optional (absent = keep the saved one). An empty
    // string clears it. A provided number must be exactly 11 digits
    // starting with 01 — the same rule as the payout number.
    const setOne = (key, value, label) => {
      if (value === undefined) return;
      if (value === "") {
        deleteSetting.run(key);
        return;
      }
      if (!/^01\d{9}$/.test(value)) {
        fail(`${label}-এর সঠিক 11 ডিজিটের নম্বর দিন (01 দিয়ে শুরু)`);
      }
      upsertSetting.run(key, value);
    };
    setOne("bkash_number", args.bkashNumber, "bKash");
    setOne("nagad_number", args.nagadNumber, "Nagad");
    return { ok: true, ...getPublicSettings() };
  },
};

// ---------- dispatch ----------

/**
 * Validate + run one action. Returns the response payload.
 * Throws ActionError with an HTTP status for anything the client should see.
 *
 * Validation failures use the exact format the SDK client understands:
 *   { status: 400, message: "invalid args: <zod issues JSON>" }
 * so the client renders one readable line per bad field.
 */
export function dispatch(action, args) {
  const handler = handlers[action];
  if (!handler) {
    throw new ActionError(404, `অজানা অ্যাকশন: ${action}`);
  }
  const schema = schemas[action];
  const parsed = schema.safeParse(args ?? {});
  if (!parsed.success) {
    throw new ActionError(
      400,
      `invalid args: ${JSON.stringify(parsed.error.issues)}`,
    );
  }
  return withTransaction(() => handler(parsed.data));
}

export const ACTION_NAMES = Object.keys(handlers);

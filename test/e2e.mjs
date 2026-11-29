// End-to-end test for the standalone Ludo & Carrom server.
//
// Boots the real server on a throwaway port with a temp DATA_DIR, then
// drives POST /actions with the exact envelope the client SDK sends
// ({action, args, actionCallId}) through the full business story:
// register → refer → topup → admin approve → referral (pending AND paid
// paths) → withdraw paid → withdraw rejected+refunded → manual adjust →
// ban/unban → password reset → error cases. Prints PASS/FAIL per step with
// the observed values. Exits non-zero if anything fails.
//
// Usage:  npm test        (or: node test/e2e.mjs)

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = mkdtempSync(join(tmpdir(), "lc-e2e-"));

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function call(action, args) {
  const res = await fetch(`${BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action,
      args,
      actionCallId: `e2e-${Math.random().toString(36).slice(2)}`,
    }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const ok = (r) => r.status === 200 && r.body && r.body.data !== undefined;
const errMsg = (r) =>
  r.body && typeof r.body.error === "string" ? r.body.error : "";

async function waitForHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function main() {
  const server = spawn("node", ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  try {
    check("server boots + /healthz", await waitForHealth());

    // ---- static frontend ----
    // Player UI is the adapted v11 HTML file (single self-contained page,
    // no build step, no React bundle). The admin page is a separate file.
    const home = await fetch(`${BASE}/`);
    const homeText = await home.text();
    check(
      "GET / serves the v11 player shell",
      home.status === 200 &&
        homeText.includes("Ludo &amp; Carrom — Full HTML File") &&
        homeText.includes('id="ludoCanvas"') &&
        homeText.includes('id="carromCanvas"') &&
        homeText.includes('id="bottomNav"') &&
        homeText.includes("LC_API") &&
        !homeText.includes("assets/index-"),
      `status=${home.status}`,
    );
    // /admin is a standalone admin page (not the player shell).
    const adminPage = await fetch(`${BASE}/admin`);
    const adminText = await adminPage.text();
    check(
      "GET /admin serves the admin page",
      adminPage.status === 200 &&
        adminText !== homeText &&
        adminText.includes("অ্যাডমিন প্যানেল") &&
        adminText.includes('id="adminPass"') &&
        adminText.includes('id="setBkash"') &&
        adminText.includes('id="setNagad"') &&
        !adminText.includes("ludoCanvas"),
      `status=${adminPage.status}`,
    );
    // Topup overlays must show the real receiver number, never the demo one.
    check(
      "player shell has no demo number or DEMO tag",
      !homeText.includes("018*******") &&
        !homeText.includes("demo-tag") &&
        !homeText.includes("DEMO") &&
        homeText.includes('id="bkashRecvNum"') &&
        homeText.includes('id="nagadRecvNum"') &&
        homeText.includes('id="bkashRecvNote"') &&
        homeText.includes('id="nagadRecvNote"') &&
        homeText.includes("loadReceiverNumbers"),
    );
    // getSettings is public; on a fresh DB both numbers are null.
    const settings0 = await call("getSettings", {});
    check(
      "getSettings returns nulls on fresh DB",
      ok(settings0) &&
        settings0.body.data.bkashNumber === null &&
        settings0.body.data.nagadNumber === null,
      JSON.stringify(settings0.body.data),
    );

    // ---- 1. register player A ----
    const regA = await call("register", {
      name: "Tawhid",
      phone: "01867111111",
      password: "pass1234",
    });
    check(
      "register A → LC1001 + refer code",
      ok(regA) &&
        regA.body.data.profile.code === "LC1001" &&
        /^LC[A-Z2-9]{6}$/.test(regA.body.data.profile.referCode) &&
        /^[0-9a-f]{48}$/.test(regA.body.data.token),
      `code=${regA.body.data?.profile?.code} refer=${regA.body.data?.profile?.referCode}`,
    );
    const tokenA = regA.body.data.token;
    const referA = regA.body.data.profile.referCode;

    // ---- 2. register B with A's refer code; 3. C with B's code ----
    const regB = await call("register", {
      name: "Rahim",
      phone: "01867222222",
      password: "pass1234",
      referCode: referA,
    });
    check(
      "register B with A's refer code",
      ok(regB) && regB.body.data.profile.code === "LC1002",
      `code=${regB.body.data?.profile?.code}`,
    );
    const tokenB = regB.body.data.token;
    const referB = regB.body.data.profile.referCode;

    const regC = await call("register", {
      name: "Karim",
      phone: "01867333333",
      password: "pass1234",
      referCode: referB,
    });
    check(
      "register C with B's refer code",
      ok(regC) && regC.body.data.profile.code === "LC1003",
      `code=${regC.body.data?.profile?.code}`,
    );
    const tokenC = regC.body.data.token;

    // ---- error cases: duplicate phone, wrong password ----
    const dup = await call("register", {
      name: "Dup",
      phone: "01867111111",
      password: "pass1234",
    });
    check(
      "duplicate phone refused",
      dup.status === 400 &&
        errMsg(dup) ===
          "এই নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে — লগইন করুন",
      `status=${dup.status} err=${errMsg(dup)}`,
    );
    const wrongPw = await call("login", {
      phone: "01867111111",
      password: "nope1234",
    });
    check(
      "wrong password refused",
      wrongPw.status === 400 && errMsg(wrongPw) === "পাসওয়ার্ড মিলছে না",
      `status=${wrongPw.status} err=${errMsg(wrongPw)}`,
    );
    const badRef = await call("register", {
      name: "Bad",
      phone: "01867444444",
      password: "pass1234",
      referCode: "LCXXXXXX",
    });
    check(
      "bad refer code refused",
      badRef.status === 400 &&
        errMsg(badRef) === "রেফার কোডটি সঠিক নয় — আবার দেখুন",
      `err=${errMsg(badRef)}`,
    );

    // ---- 4. A submits a bkash topup (500) ----
    const topA = await call("submitTopup", {
      token: tokenA,
      amount: 500,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "txnabc123",
    });
    check(
      "A submits bkash topup 500",
      ok(topA) && topA.body.data.requestId === 1,
      `requestId=${topA.body.data?.requestId}`,
    );
    const lowTop = await call("submitTopup", {
      token: tokenA,
      amount: 200,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNLOW1",
    });
    check(
      "topup below min 300 rejected (invalid args)",
      lowTop.status === 400 && errMsg(lowTop).startsWith("invalid args:"),
      `status=${lowTop.status}`,
    );

    // ---- 5. admin first login sets the password ----
    const adm1 = await call("adminLogin", { password: "admin-secret-1" });
    check(
      "admin first login sets password",
      ok(adm1) && /^[0-9a-f]{48}$/.test(adm1.body.data.adminToken),
      `token present=${!!adm1.body.data?.adminToken}`,
    );
    const adminToken = adm1.body.data.adminToken;
    const admWrong = await call("adminLogin", { password: "wrong-pass" });
    check(
      "admin wrong password refused",
      admWrong.status === 400 && errMsg(admWrong) === "পাসওয়ার্ড মিলছে না",
      `err=${errMsg(admWrong)}`,
    );
    const admNoToken = await call("adminOverview", { adminToken: "00" });
    check(
      "admin action without login refused",
      admNoToken.status === 400 &&
        errMsg(admNoToken) === "অ্যাডমিন লগইন প্রয়োজন",
      `err=${errMsg(admNoToken)}`,
    );

    // ---- 5b. receiver-number settings ----
    const setNoToken = await call("adminSetSettings", {
      adminToken: "00",
      bkashNumber: "01867123456",
    });
    check(
      "adminSetSettings without login refused",
      setNoToken.status === 400 &&
        errMsg(setNoToken) === "অ্যাডমিন লগইন প্রয়োজন",
      `err=${errMsg(setNoToken)}`,
    );
    const setBad = await call("adminSetSettings", {
      adminToken,
      bkashNumber: "12345",
    });
    check(
      "adminSetSettings invalid number refused",
      setBad.status === 400 &&
        errMsg(setBad) === "bKash-এর সঠিক 11 ডিজিটের নম্বর দিন (01 দিয়ে শুরু)",
      `err=${errMsg(setBad)}`,
    );
    const setOk = await call("adminSetSettings", {
      adminToken,
      bkashNumber: "01867123456",
      nagadNumber: "01987654321",
    });
    check(
      "adminSetSettings saves numbers",
      ok(setOk) &&
        setOk.body.data.bkashNumber === "01867123456" &&
        setOk.body.data.nagadNumber === "01987654321",
      JSON.stringify(setOk.body.data),
    );
    const settings1 = await call("getSettings", {});
    check(
      "getSettings returns saved numbers",
      ok(settings1) &&
        settings1.body.data.bkashNumber === "01867123456" &&
        settings1.body.data.nagadNumber === "01987654321",
      JSON.stringify(settings1.body.data),
    );
    const setClear = await call("adminSetSettings", {
      adminToken,
      bkashNumber: "",
    });
    check(
      "adminSetSettings empty string clears a number",
      ok(setClear) &&
        setClear.body.data.bkashNumber === null &&
        setClear.body.data.nagadNumber === "01987654321",
      JSON.stringify(setClear.body.data),
    );
    // Re-set bKash so the DB ends with both numbers saved.
    await call("adminSetSettings", { adminToken, bkashNumber: "01867123456" });

    // ---- 6. admin lists pending topups, approves A's ----
    const list1 = await call("adminListTopups", {
      adminToken,
      status: "pending",
    });
    const reqA = list1.body.data?.requests?.[0];
    check(
      "admin sees A's pending topup",
      ok(list1) &&
        list1.body.data.requests.length === 1 &&
        reqA.userCode === "LC1001" &&
        reqA.amount === 500 &&
        reqA.method === "bkash" &&
        reqA.detail === "01867000000" &&
        reqA.txnId === "TXNABC123",
      `user=${reqA?.userCode} amt=${reqA?.amount} txn=${reqA?.txnId}`,
    );
    const apprA = await call("adminResolveTopup", {
      adminToken,
      requestId: 1,
      decision: "approve",
    });
    check(
      "approve A's topup → balance 500",
      ok(apprA) &&
        apprA.body.data.newBalance === 500 &&
        apprA.body.data.referralPaidTo === null &&
        apprA.body.data.referralPendingFor === null &&
        apprA.body.data.releasedBonuses === 0,
      `newBalance=${apprA.body.data?.newBalance}`,
    );
    const meA1 = await call("me", { token: tokenA });
    check(
      "A balance 500, now active",
      ok(meA1) &&
        meA1.body.data.profile.coins === 500 &&
        meA1.body.data.profile.hasDeposited === true,
      `coins=${meA1.body.data?.profile?.coins}`,
    );
    const apprAgain = await call("adminResolveTopup", {
      adminToken,
      requestId: 1,
      decision: "approve",
    });
    check(
      "double-approve refused",
      apprAgain.status === 400 &&
        errMsg(apprAgain) === "এই রিকোয়েস্ট আগেই নিষ্পত্তি হয়েছে",
      `err=${errMsg(apprAgain)}`,
    );

    // ---- 7. C's first topup: referrer B is inactive → referral PENDING ----
    await call("submitTopup", {
      token: tokenC,
      amount: 300,
      method: "nagad",
      senderNumber: "01867000001",
      txnId: "TXNC0001",
    });
    const apprC = await call("adminResolveTopup", {
      adminToken,
      requestId: 2,
      decision: "approve",
    });
    check(
      "C topup approved, referral pending for inactive B",
      ok(apprC) &&
        apprC.body.data.newBalance === 300 &&
        apprC.body.data.referralPendingFor === "LC1002",
      `referralPendingFor=${apprC.body.data?.referralPendingFor}`,
    );
    const meB0 = await call("me", { token: tokenB });
    check(
      "B sees 1 pending referral",
      ok(meB0) && meB0.body.data.referralPendingCount === 1,
      `pending=${meB0.body.data?.referralPendingCount}`,
    );

    // ---- 8. B's first topup: A is active → 150 paid to A at once;
    //        B's own activation releases C's pending 150 to B ----
    await call("submitTopup", {
      token: tokenB,
      amount: 300,
      method: "bkash",
      senderNumber: "01867000002",
      txnId: "TXNB0001",
    });
    const apprB = await call("adminResolveTopup", {
      adminToken,
      requestId: 3,
      decision: "approve",
    });
    check(
      "B topup approved: 150 paid to active A, 1 bonus released",
      ok(apprB) &&
        apprB.body.data.referralPaidTo === "LC1001" &&
        apprB.body.data.releasedBonuses === 1 &&
        apprB.body.data.newBalance === 300,
      `paidTo=${apprB.body.data?.referralPaidTo} released=${apprB.body.data?.releasedBonuses} newBalance=${apprB.body.data?.newBalance}`,
    );
    const meA2 = await call("me", { token: tokenA });
    check(
      "A balance 650 (500 + 150 referral)",
      ok(meA2) &&
        meA2.body.data.profile.coins === 650 &&
        meA2.body.data.referralEarned === 150,
      `coins=${meA2.body.data?.profile?.coins} earned=${meA2.body.data?.referralEarned}`,
    );
    const meB1 = await call("me", { token: tokenB });
    check(
      "B balance 450 (300 + 150 released bonus)",
      ok(meB1) &&
        meB1.body.data.profile.coins === 450 &&
        meB1.body.data.referralEarned === 150,
      `coins=${meB1.body.data?.profile?.coins}`,
    );

    // ---- 9. withdraw: deducts immediately, admin marks paid ----
    // (min withdraw is 500 — same as the original schema)
    const payout = await call("savePayout", {
      token: tokenA,
      method: "bkash",
      number: "01867111111",
    });
    check(
      "A saves bkash payout number",
      ok(payout) && payout.body.data.profile.payoutMethod === "bkash",
      `method=${payout.body.data?.profile?.payoutMethod}`,
    );
    const wd1 = await call("submitWithdraw", { token: tokenA, amount: 500 });
    check(
      "A withdraw 500 → balance 150 immediately",
      ok(wd1) && wd1.body.data.balance === 150,
      `balance=${wd1.body.data?.balance} requestId=${wd1.body.data?.requestId}`,
    );
    const overWd = await call("submitWithdraw", {
      token: tokenA,
      amount: 99999,
    });
    check(
      "withdraw over balance refused",
      overWd.status === 400 &&
        errMsg(overWd) === "ব্যালেন্সের বেশি উইথড্র করা যাবে না",
      `err=${errMsg(overWd)}`,
    );
    const listW = await call("adminListWithdraws", {
      adminToken,
      status: "pending",
    });
    check(
      "admin sees pending withdraw",
      ok(listW) &&
        listW.body.data.requests.length === 1 &&
        listW.body.data.requests[0].amount === 500 &&
        listW.body.data.requests[0].detail === "01867111111",
      `count=${listW.body.data?.requests?.length}`,
    );
    const paidW = await call("adminResolveWithdraw", {
      adminToken,
      requestId: 1,
      decision: "paid",
    });
    check(
      "admin marks withdraw paid",
      ok(paidW) && paidW.body.data.refundedTo === null,
      `ok=${paidW.body.data?.ok}`,
    );
    const meA3 = await call("me", { token: tokenA });
    check(
      "A balance stays 150 after paid withdraw",
      ok(meA3) && meA3.body.data.profile.coins === 150,
      `coins=${meA3.body.data?.profile?.coins}`,
    );

    // ---- 10. withdraw reject refunds (top A up again first) ----
    await call("submitTopup", {
      token: tokenA,
      amount: 500,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNA0002",
    });
    const apprA2 = await call("adminResolveTopup", {
      adminToken,
      requestId: 4,
      decision: "approve",
    });
    check(
      "A second topup approved → balance 650",
      ok(apprA2) && apprA2.body.data.newBalance === 650,
      `newBalance=${apprA2.body.data?.newBalance}`,
    );
    const wd2 = await call("submitWithdraw", { token: tokenA, amount: 500 });
    check(
      "A withdraw 500 → balance 150",
      ok(wd2) && wd2.body.data.balance === 150,
      `balance=${wd2.body.data?.balance}`,
    );
    const rejW = await call("adminResolveWithdraw", {
      adminToken,
      requestId: 2,
      decision: "reject",
    });
    check(
      "admin rejects withdraw → refund to LC1001",
      ok(rejW) && rejW.body.data.refundedTo === "LC1001",
      `refundedTo=${rejW.body.data?.refundedTo}`,
    );
    const meA4 = await call("me", { token: tokenA });
    check(
      "A balance back to 650 after refund",
      ok(meA4) && meA4.body.data.profile.coins === 650,
      `coins=${meA4.body.data?.profile?.coins}`,
    );

    // ---- 11. manual coin adjust (add / deduct / set) ----
    const adjAdd = await call("adminAdjustCoins", {
      adminToken,
      userCode: "LC1001",
      mode: "add",
      amount: 50,
    });
    check(
      "admin manual add 50 → 700",
      ok(adjAdd) &&
        adjAdd.body.data.newBalance === 700 &&
        adjAdd.body.data.delta === 50,
      `newBalance=${adjAdd.body.data?.newBalance}`,
    );
    const adjDeduct = await call("adminAdjustCoins", {
      adminToken,
      userCode: "LC1001",
      mode: "deduct",
      amount: 20,
    });
    check(
      "admin manual deduct 20 → 680",
      ok(adjDeduct) &&
        adjDeduct.body.data.newBalance === 680 &&
        adjDeduct.body.data.delta === -20,
      `newBalance=${adjDeduct.body.data?.newBalance}`,
    );
    const adjSet = await call("adminAdjustCoins", {
      adminToken,
      userCode: "lc1001",
      mode: "set",
      amount: 1000,
    });
    check(
      "admin manual set 1000 (lowercase code ok)",
      ok(adjSet) &&
        adjSet.body.data.newBalance === 1000 &&
        adjSet.body.data.delta === 320,
      `newBalance=${adjSet.body.data?.newBalance} delta=${adjSet.body.data?.delta}`,
    );

    // ---- 12. record match XP ----
    const match = await call("recordMatch", {
      token: tokenA,
      game: "ludo",
      won: true,
    });
    check(
      "recordMatch win → +30 XP",
      ok(match) &&
        match.body.data.xp === 30 &&
        match.body.data.level === 1 &&
        match.body.data.gained === 30,
      `xp=${match.body.data?.xp}`,
    );

    // ---- 13. ban blocks login + kills live session; unban restores ----
    const ban = await call("adminSetBan", {
      adminToken,
      userId: 2,
      banned: true,
    });
    check(
      "admin bans B",
      ok(ban) && ban.body.data.banned === true,
      `banned=${ban.body.data?.banned}`,
    );
    const meBanned = await call("me", { token: tokenB });
    // Ban deletes B's sessions, so the session lookup fails first — the
    // same order as the original requireUser (session → user → banned).
    check(
      "B's live session dies on ban",
      meBanned.status === 400 &&
        errMsg(meBanned) === "লগইন সেশন পাওয়া যায়নি — আবার লগইন করুন",
      `err=${errMsg(meBanned)}`,
    );
    const loginBanned = await call("login", {
      phone: "01867222222",
      password: "pass1234",
    });
    check(
      "banned B cannot log in",
      loginBanned.status === 400 &&
        errMsg(loginBanned) ===
          "এই অ্যাকাউন্টটি ব্যান করা হয়েছে — লগইন করা যাবে না",
      `err=${errMsg(loginBanned)}`,
    );
    await call("adminSetBan", { adminToken, userId: 2, banned: false });
    const loginBack = await call("login", {
      phone: "01867222222",
      password: "pass1234",
    });
    check(
      "unban restores B login",
      ok(loginBack) && loginBack.body.data.profile.code === "LC1002",
      `code=${loginBack.body.data?.profile?.code}`,
    );

    // ---- 14. password reset flow ----
    const reqReset = await call("requestPasswordReset", {
      phone: "01867111111",
    });
    const code = reqReset.body.data?.code;
    check(
      "reset code issued (6 digits, server-issued)",
      ok(reqReset) && /^\d{6}$/.test(code),
      `code=${code}`,
    );
    const doReset = await call("resetPassword", {
      phone: "01867111111",
      code,
      newPassword: "newpass99",
    });
    check("reset password with code", ok(doReset), `ok=${doReset.body.data?.ok}`);
    const loginNew = await call("login", {
      phone: "01867111111",
      password: "newpass99",
    });
    check(
      "login works with new password",
      ok(loginNew),
      `code=${loginNew.body.data?.profile?.code}`,
    );
    const reuseCode = await call("resetPassword", {
      phone: "01867111111",
      code,
      newPassword: "another99",
    });
    check(
      "used reset code cannot be reused",
      reuseCode.status === 400 && errMsg(reuseCode) === "কোডটি সঠিক নয়",
      `err=${errMsg(reuseCode)}`,
    );

    // ---- 15. admin reads: overview, search, detail, history, activity ----
    const ov = await call("adminOverview", { adminToken });
    // Coins: A 1000 + B 450 + C 300 = 1750. Approved topups: 500+300+300+500
    // = 1600. Paid withdraws: 500.
    check(
      "admin overview totals",
      ok(ov) &&
        ov.body.data.totalUsers === 3 &&
        ov.body.data.totalCoins === 1750 &&
        ov.body.data.pendingTopups === 0 &&
        ov.body.data.approvedTopupTotal === 1600 &&
        ov.body.data.paidWithdrawTotal === 500,
      `users=${ov.body.data?.totalUsers} coins=${ov.body.data?.totalCoins} approvedTopup=${ov.body.data?.approvedTopupTotal} paidWd=${ov.body.data?.paidWithdrawTotal}`,
    );
    const search = await call("adminSearchUsers", {
      adminToken,
      query: "LC100",
    });
    check(
      "admin search finds 3 users",
      ok(search) && search.body.data.users.length === 3,
      `count=${search.body.data?.users?.length}`,
    );
    const detail = await call("adminUserDetail", { adminToken, userId: 1 });
    check(
      "admin user detail for A",
      ok(detail) &&
        detail.body.data.profile.code === "LC1001" &&
        detail.body.data.topups.length === 2 &&
        detail.body.data.withdraws.length === 2 &&
        detail.body.data.history.length >= 8,
      `topups=${detail.body.data?.topups?.length} withdraws=${detail.body.data?.withdraws?.length} history=${detail.body.data?.history?.length}`,
    );
    const hist = await call("adminHistory", { adminToken, kind: "referral" });
    check(
      "admin history (referral) has 2 entries",
      ok(hist) && hist.body.data.entries.length === 2,
      `count=${hist.body.data?.entries?.length}`,
    );
    const actToken = loginNew.body.data.token;
    const act2 = await call("myActivity", { token: actToken });
    check(
      "myActivity for A",
      ok(act2) &&
        act2.body.data.topups.length === 2 &&
        act2.body.data.withdraws.length === 2 &&
        act2.body.data.history.length >= 8,
      `topups=${act2.body.data?.topups?.length} history=${act2.body.data?.history?.length}`,
    );

    // ---- 16. protocol edges ----
    const unknown = await call("noSuchAction", {});
    check(
      "unknown action → 404",
      unknown.status === 404,
      `status=${unknown.status} err=${errMsg(unknown)}`,
    );
    const badArgs = await call("register", { name: "X" });
    check(
      "missing fields → invalid args",
      badArgs.status === 400 && errMsg(badArgs).startsWith("invalid args:"),
      `status=${badArgs.status}`,
    );
    const noToken = await call("me", { token: "deadbeef" });
    check(
      "bad session token refused",
      noToken.status === 400 &&
        errMsg(noToken) === "লগইন সেশন পাওয়া যায়নি — আবার লগইন করুন",
      `err=${errMsg(noToken)}`,
    );
  } finally {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((r) => server.once("exit", r)),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
    rmSync(DATA_DIR, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log("Failures:", failures.join(", "));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("E2E crashed:", err);
  process.exit(1);
});

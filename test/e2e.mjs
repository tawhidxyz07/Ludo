// End-to-end test for the standalone Carrom server.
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
// The spin draw is a pure function (no DB): import it directly for the
// Monte-Carlo odds check — the server's own draw, not a re-implementation.
import {
  drawSpinPrize,
  SPIN_SEGMENTS,
  SPIN_TOTAL_WEIGHT,
} from "../src/spin.js";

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

    // The winners ticker has nothing to show on a fresh empty DB — no
    // real wins or paid withdraws exist yet, so the list must be empty.
    // The card itself is always visible (step 38) with an honest
    // empty-state line. No demo/fake events, ever.
    const evEmpty = await call("recentEvents", {});
    check(
      "recentEvents on an empty DB returns no events",
      ok(evEmpty) &&
        Array.isArray(evEmpty.body.data.events) &&
        evEmpty.body.data.events.length === 0,
      `events=${JSON.stringify(evEmpty.body.data?.events)}`,
    );

    // ---- static frontend ----
    // Player UI is the adapted v11 HTML file (single self-contained page,
    // no build step, no React bundle). The admin page is a separate file.
    const home = await fetch(`${BASE}/`);
    const homeText = await home.text();
    check(
      "GET / serves the Carrom-only player shell",
      home.status === 200 &&
        homeText.includes("Carrom — Play Online") &&
        homeText.includes('property="og:title" content="Carrom — Play Online"') &&
        homeText.includes('property="og:description"') &&
        homeText.includes('property="og:type" content="website"') &&
        homeText.includes('property="og:image" content="/og-image.png"') &&
        homeText.includes('id="carromCanvas"') &&
        homeText.includes('id="bottomNav"') &&
        homeText.includes('id="view-spin"') &&
        homeText.includes('id="spinCanvas"') &&
        homeText.includes('id="spinBtn"') &&
        homeText.includes('id="spinLockedNote"') &&
        homeText.includes('id="bannerCarousel"') &&
        homeText.includes('id="winnersTicker"') &&
        // Step 36: the marked sections are gone — no odds table or
        // recent spins on the spin screen, no greeting card on Home.
        !homeText.includes('id="spinOddsTable"') &&
        !homeText.includes('id="spinRecentList"') &&
        !homeText.includes("পুরস্কার ও সম্ভাবনা") &&
        !homeText.includes("তোমার সাম্প্রতিক স্পিন") &&
        !homeText.includes('class="welcome"') &&
        !homeText.includes('id="welcomeName"') &&
        !homeText.includes("renderSpinRecent") &&
        // Step 37: the currency word is "taka"/"টাকা" everywhere — no
        // visible "coin"/"কয়েন" may remain in the shell (internal
        // identifiers like S.coins / COIN_R / coin-ic are untouched).
        !homeText.includes("কয়েন") &&
        !homeText.includes("<h2>Add Coins</h2>") &&
        !homeText.includes("Add Coins চাপলে") &&
        !homeText.includes("Coin Top Up") &&
        !homeText.includes("Coins</h3>") &&
        !homeText.includes(" coins · ") &&
        !homeText.includes("coins-এর") &&
        !homeText.includes('" coins"') &&
        !homeText.includes(" tk ") &&
        homeText.includes("জিতলে টাকা দ্বিগুণ") &&
        homeText.includes("টাকা হিস্ট্রি") &&
        homeText.includes("<h2>Add Taka</h2>") &&
        homeText.includes("নিজের রঙের গুটি") &&
        homeText.includes("LC_API") &&
        !homeText.toLowerCase().includes("ludo") &&
        !homeText.includes("assets/index-"),
      `status=${home.status}`,
    );
    // The OG image is a real PNG the link-preview crawlers can fetch.
    const ogImg = await fetch(`${BASE}/og-image.png`);
    const ogBuf = Buffer.from(await ogImg.arrayBuffer());
    check(
      "GET /og-image.png serves the link-preview cover",
      ogImg.status === 200 &&
        ogBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      `status=${ogImg.status} bytes=${ogBuf.length}`,
    );
    // /admin is a standalone admin page (not the player shell).
    const adminPage = await fetch(`${BASE}/admin`);
    const adminText = await adminPage.text();
    check(
      "GET /admin serves the admin page",
      adminPage.status === 200 &&
        adminText !== homeText &&
        adminText.includes("অ্যাডমিন প্যানেল") &&
        adminText.includes("ডিপোজিট বোনাস") &&
        adminText.includes('id="adminPass"') &&
        adminText.includes('id="setBkash"') &&
        adminText.includes('id="setNagad"') &&
        // Step 37: the admin page also says "টাকা", never "কয়েন".
        adminText.includes("মোট টাকা") &&
        !adminText.includes("কয়েন") &&
        !adminText.toLowerCase().includes("ludo") &&
        !adminText.includes("ludoCanvas"),
      `status=${adminPage.status}`,
    );
    // First-deposit bonus preview + random first turn are in the player shell.
    check(
      "player shell shows the first-deposit bonus preview + random first turn",
      homeText.includes('id="nagadBonus"') &&
        homeText.includes('id="bkashBonus"') &&
        homeText.includes('id="nagadTotal"') &&
        homeText.includes('id="bkashTotal"') &&
        homeText.includes("firstDepositBonus") &&
        homeText.includes("S.hasDeposited") &&
        homeText.includes("ডিপোজিট বোনাস") &&
        homeText.includes('Math.random() < 0.5 ? "you" : "opp"') &&
        !homeText.includes("Math.ceil(amt * 0.15)") &&
        !homeText.includes("0/700"),
      "bonus + first-turn markers present",
    );
    // Home banner carousel: 3 slides (first-deposit bonus with the user's
    // own tiers, Refer & Earn, Spin Wheel), 3 dots, auto-advance JS — and
    // never the reference banner's "100% / 25000" numbers.
    check(
      "player shell has the home banner carousel (3 slides, user tiers only)",
      homeText.includes('id="bannerCarousel"') &&
        homeText.includes('id="bannerTrack"') &&
        homeText.includes('id="bannerDots"') &&
        (homeText.match(/class="banner-slide /g) || []).length === 3 &&
        (homeText.match(/class="banner-dot( |")/g) || []).length === 3 &&
        homeText.includes("৩০০ → +১০০") &&
        homeText.includes("৫০০ → +২০০") &&
        homeText.includes("১০০০ → +৫০০") &&
        homeText.includes("১৫০ বোনাস") &&
        homeText.includes("গ্র্যান্ড প্রাইজ ১০০০০") &&
        homeText.includes("bannerGo") &&
        homeText.includes("BANNER_MS") &&
        !homeText.includes("১০০%") &&
        !homeText.includes("২৫০০০") &&
        !homeText.includes("100% বোনাস"),
      "carousel markers present",
    );
    // Live winners ticker: the pill lives between the Carrom card and
    // the Spin Wheel card, fetches real events only (recentEvents), and
    // carries no hardcoded example number — a fake "017*****08" must
    // never appear in the shell. Step 38: the card is always visible
    // (no .show gate) with the honest empty-state line as its text.
    check(
      "player shell has the winners ticker (real events only, no fake numbers)",
      homeText.includes('id="winnersTicker"') &&
        homeText.includes('id="winnersText"') &&
        homeText.includes("refreshWinners") &&
        homeText.includes("recentEvents") &&
        homeText.includes("TICKER_MS") &&
        homeText.includes("এখনো win হয়নি") &&
        homeText.includes(".winners-ticker { display: flex;") &&
        !homeText.includes(".winners-ticker.show") &&
        !homeText.includes("017*****08") &&
        !homeText.includes("018*****76") &&
        !homeText.includes("01762099175"),
      "ticker markers present",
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
        reqA.bonus === 200 &&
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
      "approve A's topup → balance 700 (500 + 200 first-deposit bonus)",
      ok(apprA) &&
        apprA.body.data.newBalance === 700 &&
        apprA.body.data.bonus === 200 &&
        apprA.body.data.referralPaidTo === null &&
        apprA.body.data.referralPendingFor === null &&
        apprA.body.data.releasedBonuses === 0,
      `newBalance=${apprA.body.data?.newBalance}`,
    );
    const meA1 = await call("me", { token: tokenA });
    check(
      "A balance 700, now active",
      ok(meA1) &&
        meA1.body.data.profile.coins === 700 &&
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
        apprC.body.data.newBalance === 400 &&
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
        apprB.body.data.newBalance === 400,
      `paidTo=${apprB.body.data?.referralPaidTo} released=${apprB.body.data?.releasedBonuses} newBalance=${apprB.body.data?.newBalance}`,
    );
    const meA2 = await call("me", { token: tokenA });
    check(
      "A balance 850 (700 + 150 referral)",
      ok(meA2) &&
        meA2.body.data.profile.coins === 850 &&
        meA2.body.data.referralEarned === 150,
      `coins=${meA2.body.data?.profile?.coins} earned=${meA2.body.data?.referralEarned}`,
    );
    const meB1 = await call("me", { token: tokenB });
    check(
      "B balance 550 (400 + 150 released bonus)",
      ok(meB1) &&
        meB1.body.data.profile.coins === 550 &&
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
    // A's topup (500) set a 600 turnover target (500+100), and A
    // has wagered nothing yet — so A must bet 600 before any withdraw.
    // Win one 500
    // match and lose one 500 match: wagered 1000, balance unchanged.
    const aw1 = await call("startMatch", { token: tokenA, entry: 500 });
    await call("recordMatch", {
      token: tokenA,
      matchId: aw1.body.data.matchId,
      result: "win",
    });
    const aw2 = await call("startMatch", { token: tokenA, entry: 500 });
    await call("recordMatch", {
      token: tokenA,
      matchId: aw2.body.data.matchId,
      result: "loss",
    });
    const meA2b = await call("me", { token: tokenA });
    check(
      "A wagered 1000 (500 win + 500 loss), balance still 850",
      ok(meA2b) &&
        meA2b.body.data.profile.coins === 850 &&
        meA2b.body.data.profile.wagered === 1000 &&
        meA2b.body.data.profile.turnoverTarget === 600,
      `coins=${meA2b.body.data?.profile?.coins} wagered=${meA2b.body.data?.profile?.wagered}`,
    );
    const wd1 = await call("submitWithdraw", { token: tokenA, amount: 500 });
    check(
      "A withdraw 500 → balance 350 immediately",
      ok(wd1) && wd1.body.data.balance === 350,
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
      "A balance stays 350 after paid withdraw",
      ok(meA3) && meA3.body.data.profile.coins === 350,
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
      "A second topup approved → balance 850 (350 + 500, no bonus on second topup)",
      ok(apprA2) &&
        apprA2.body.data.newBalance === 850 &&
        apprA2.body.data.bonus === 0,
      `newBalance=${apprA2.body.data?.newBalance} bonus=${apprA2.body.data?.bonus}`,
    );
    const meA2c = await call("me", { token: tokenA });
    check(
      "A target is 1200 after second topup (600 + 600)",
      ok(meA2c) && meA2c.body.data.profile.turnoverTarget === 1200,
      `target=${meA2c.body.data?.profile?.turnoverTarget}`,
    );
    // Second topup raised the target to 1200, but A has only wagered
    // 1000 — the withdraw is refused until 200 more is bet.
    const wd2a = await call("submitWithdraw", { token: tokenA, amount: 500 });
    check(
      "A withdraw refused after second topup (1000/1200)",
      wd2a.status === 400 &&
        errMsg(wd2a) ===
          "Withdraw-er age 1200 takar bet khelte hobe — ekhono 1000/1200",
      `err=${errMsg(wd2a)}`,
    );
    const am3 = await call("startMatch", { token: tokenA, entry: 200 });
    await call("recordMatch", {
      token: tokenA,
      matchId: am3.body.data.matchId,
      result: "loss",
    });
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
    // The server still accepts recordMatch for "ludo" (API compatibility
    // with old clients), even though the Carrom-only UI never sends it.
    // A already has +54 XP: +42 from the two turnover matches in
    // step 9 (500 win +30, 500 loss +12) and +12 from the step-10 loss
    // match, so this win takes XP 54 → 84.
    const match = await call("recordMatch", {
      token: tokenA,
      game: "ludo",
      won: true,
    });
    check(
      "recordMatch win → +30 XP",
      ok(match) &&
        match.body.data.xp === 84 &&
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
    // Coins: A 1000 + B 550 + C 400 = 1950. Approved topups: 500+300+300+500
    // = 1600 (request amounts, bonuses excluded). Paid withdraws: 500.
    check(
      "admin overview totals",
      ok(ov) &&
        ov.body.data.totalUsers === 3 &&
        ov.body.data.totalCoins === 1950 &&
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
    // ---- 17. entry-fee matches: startMatch / recordMatch / history ----
    // Player C has 400 coins (300 + 100 first-deposit bonus) and 0 XP at this point (steps 7 + 15).
    check(
      "player shell has the entry picker",
      homeText.includes('id="entryOverlay"') &&
        homeText.includes('data-entry="5000"') &&
        homeText.includes('id="mmEntryLine"') &&
        homeText.includes("ENTRY_OPTIONS"),
      "entry UI markers present",
    );
    const badEntry = await call("startMatch", { token: tokenC, entry: 30 });
    check(
      "startMatch rejects an entry that is not offered",
      badEntry.status === 400 &&
        errMsg(badEntry) ===
          "সঠিক এন্ট্রি বাছো (20, 40, 100, 200, 500, 1000 বা 5000)",
      `err=${errMsg(badEntry)}`,
    );
    const poorEntry = await call("startMatch", { token: tokenC, entry: 500 });
    check(
      "startMatch refuses an entry above the balance",
      poorEntry.status === 400 &&
        errMsg(poorEntry) === "এই এন্ট্রির জন্য যথেষ্ট টাকা নেই",
      `err=${errMsg(poorEntry)}`,
    );
    const m1 = await call("startMatch", { token: tokenC, entry: 200 });
    const id1 = m1.body.data?.matchId;
    check(
      "startMatch 200 deducts the entry at once",
      ok(m1) && typeof id1 === "number" && m1.body.data.balance === 200,
      `matchId=${id1} balance=${m1.body.data?.balance}`,
    );
    const win1 = await call("recordMatch", {
      token: tokenC,
      matchId: id1,
      result: "win",
    });
    check(
      "recordMatch win pays 2x entry (400 → 600, +200 profit)",
      ok(win1) &&
        win1.body.data.coins === 600 &&
        win1.body.data.winnings === 200 &&
        win1.body.data.entry === 200 &&
        win1.body.data.xp === 30 &&
        win1.body.data.gained === 30,
      `coins=${win1.body.data?.coins} winnings=${win1.body.data?.winnings} xp=${win1.body.data?.xp}`,
    );
    const settleAgain = await call("recordMatch", {
      token: tokenC,
      matchId: id1,
      result: "win",
    });
    check(
      "a finished match cannot be settled again",
      settleAgain.status === 400 &&
        errMsg(settleAgain) === "এই ম্যাচটি আগেই শেষ হয়েছে",
      `err=${errMsg(settleAgain)}`,
    );
    const unknownMatch = await call("recordMatch", {
      token: tokenC,
      matchId: 9999,
      result: "win",
    });
    check(
      "an unknown matchId is refused",
      unknownMatch.status === 400 &&
        errMsg(unknownMatch) === "ম্যাচটি পাওয়া যায়নি",
      `err=${errMsg(unknownMatch)}`,
    );
    const m2 = await call("startMatch", { token: tokenC, entry: 100 });
    const id2 = m2.body.data?.matchId;
    check(
      "startMatch 100 → balance 500",
      ok(m2) && typeof id2 === "number" && m2.body.data.balance === 500,
      `matchId=${id2} balance=${m2.body.data?.balance}`,
    );
    const loss2 = await call("recordMatch", {
      token: tokenC,
      matchId: id2,
      result: "loss",
    });
    check(
      "recordMatch loss keeps the entry deducted",
      ok(loss2) &&
        loss2.body.data.coins === 500 &&
        loss2.body.data.winnings === 0 &&
        loss2.body.data.xp === 42 &&
        loss2.body.data.gained === 12,
      `coins=${loss2.body.data?.coins} xp=${loss2.body.data?.xp}`,
    );
    const m3 = await call("startMatch", { token: tokenC, entry: 100 });
    const id3 = m3.body.data?.matchId;
    check(
      "startMatch 100 again → balance 400",
      ok(m3) && typeof id3 === "number" && m3.body.data.balance === 400,
      `matchId=${id3} balance=${m3.body.data?.balance}`,
    );
    const draw3 = await call("recordMatch", {
      token: tokenC,
      matchId: id3,
      result: "draw",
    });
    check(
      "recordMatch draw refunds the entry",
      ok(draw3) &&
        draw3.body.data.coins === 500 &&
        draw3.body.data.winnings === 0 &&
        draw3.body.data.xp === 54 &&
        draw3.body.data.gained === 12,
      `coins=${draw3.body.data?.coins} xp=${draw3.body.data?.xp}`,
    );
    const xpOnly = await call("recordMatch", {
      token: tokenC,
      game: "carrom",
      won: true,
    });
    check(
      "recordMatch without matchId stays XP-only",
      ok(xpOnly) &&
        xpOnly.body.data.xp === 84 &&
        xpOnly.body.data.gained === 30 &&
        xpOnly.body.data.coins === undefined,
      `xp=${xpOnly.body.data?.xp} coins=${xpOnly.body.data?.coins}`,
    );
    const actC = await call("myActivity", { token: tokenC });
    const cMatches = actC.body.data?.matches || [];
    check(
      "myActivity shows C's 3 matches with entries + results",
      ok(actC) &&
        cMatches.length === 3 &&
        cMatches.every((m) => m.status === "finished") &&
        cMatches.map((m) => m.entry).join(",") === "100,100,200" &&
        cMatches.map((m) => m.result).join(",") === "draw,loss,win",
      `matches=${JSON.stringify(cMatches.map((m) => [m.entry, m.result]))}`,
    );
    // ---- 18. turnover rule (deposit + 100) + first-deposit bonus (tiered, fixed) ----
    // A new account starts at 0 coins with NO signup bonus and NO
    // turnover target. Every approved topup adds (deposit + 100) to the
    // target. The FIRST approved topup also credits a tiered fixed
    // bonus (300 → +100, 500 → +200, 1000 → +500); any other first
    // amount and every later topup get no bonus. Every startMatch
    // entry adds to wagered; withdraw is gated until wagered >= target
    // (both at submit and at admin payout).
    const meC0 = await call("me", { token: tokenC });
    const codeC = meC0.body.data?.profile?.referCode;
    const regD = await call("register", {
      name: "Dipu",
      phone: "01867444444",
      password: "pass1234",
      referCode: codeC,
    });
    check(
      "new account D starts at 0 coins, no turnover target",
      ok(regD) &&
        regD.body.data.profile.coins === 0 &&
        regD.body.data.profile.turnoverTarget === null &&
        regD.body.data.profile.wagered === 0,
      `coins=${regD.body.data?.profile?.coins} target=${regD.body.data?.profile?.turnoverTarget} wagered=${regD.body.data?.profile?.wagered}`,
    );
    const tokenD = regD.body.data.token;
    const meD0 = await call("me", { token: tokenD });
    check(
      "me for D confirms 0 coins + no target",
      ok(meD0) &&
        meD0.body.data.profile.coins === 0 &&
        meD0.body.data.profile.turnoverTarget === null &&
        meD0.body.data.profile.wagered === 0,
      `coins=${meD0.body.data?.profile?.coins}`,
    );
    await call("savePayout", {
      token: tokenD,
      method: "bkash",
      number: "01867444444",
    });
    const topD1 = await call("submitTopup", {
      token: tokenD,
      amount: 300,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXND0001",
    });
    const apprD1 = await call("adminResolveTopup", {
      adminToken,
      requestId: topD1.body.data.requestId,
      decision: "approve",
    });
    check(
      "D first topup approved → 400 (300 + 100 first-deposit bonus; referral paid to active C)",
      ok(apprD1) &&
        apprD1.body.data.newBalance === 400 &&
        apprD1.body.data.bonus === 100 &&
        apprD1.body.data.referralPaidTo === "LC1003",
      `newBalance=${apprD1.body.data?.newBalance} referralPaidTo=${apprD1.body.data?.referralPaidTo}`,
    );
    const meD1 = await call("me", { token: tokenD });
    check(
      "first approved topup sets turnover target 400, wagered 0",
      ok(meD1) &&
        meD1.body.data.profile.coins === 400 &&
        meD1.body.data.profile.turnoverTarget === 400 &&
        meD1.body.data.profile.wagered === 0,
      `coins=${meD1.body.data?.profile?.coins} target=${meD1.body.data?.profile?.turnoverTarget} wagered=${meD1.body.data?.profile?.wagered}`,
    );
    const meC1 = await call("me", { token: tokenC });
    check(
      "referral bonus unchanged: C gets +150 → 650",
      ok(meC1) && meC1.body.data.profile.coins === 650,
      `coins=${meC1.body.data?.profile?.coins}`,
    );
    const wdD0 = await call("submitWithdraw", { token: tokenD, amount: 500 });
    check(
      "withdraw refused while turnover unmet (0/400)",
      wdD0.status === 400 &&
        errMsg(wdD0) ===
          "Withdraw-er age 400 takar bet khelte hobe — ekhono 0/400",
      `err=${errMsg(wdD0)}`,
    );
    const dm1 = await call("startMatch", { token: tokenD, entry: 200 });
    check(
      "D startMatch 200 → balance 200, wagered 200",
      ok(dm1) && dm1.body.data.balance === 200 && dm1.body.data.wagered === 200,
      `balance=${dm1.body.data?.balance} wagered=${dm1.body.data?.wagered}`,
    );
    const dw1 = await call("recordMatch", {
      token: tokenD,
      matchId: dm1.body.data.matchId,
      result: "win",
    });
    check(
      "D wins the 200 match → coins 600",
      ok(dw1) && dw1.body.data.coins === 600,
      `coins=${dw1.body.data?.coins}`,
    );
    const meD2 = await call("me", { token: tokenD });
    check(
      "wagered stays 200 after the win (bet already counted)",
      ok(meD2) && meD2.body.data.profile.wagered === 200,
      `wagered=${meD2.body.data?.profile?.wagered}`,
    );
    const wdD1 = await call("submitWithdraw", { token: tokenD, amount: 500 });
    check(
      "withdraw still refused at 200/400",
      wdD1.status === 400 &&
        errMsg(wdD1) ===
          "Withdraw-er age 400 takar bet khelte hobe — ekhono 200/400",
      `err=${errMsg(wdD1)}`,
    );
    const dm2 = await call("startMatch", { token: tokenD, entry: 500 });
    check(
      "D startMatch 500 → balance 100, wagered 700",
      ok(dm2) && dm2.body.data.balance === 100 && dm2.body.data.wagered === 700,
      `balance=${dm2.body.data?.balance} wagered=${dm2.body.data?.wagered}`,
    );
    const dl2 = await call("recordMatch", {
      token: tokenD,
      matchId: dm2.body.data.matchId,
      result: "loss",
    });
    check(
      "D loses the 500 match → coins stay 100",
      ok(dl2) && dl2.body.data.coins === 100,
      `coins=${dl2.body.data?.coins}`,
    );
    const topD2 = await call("submitTopup", {
      token: tokenD,
      amount: 500,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXND0002",
    });
    const apprD2 = await call("adminResolveTopup", {
      adminToken,
      requestId: topD2.body.data.requestId,
      decision: "approve",
    });
    const meD3 = await call("me", { token: tokenD });
    check(
      "second topup adds 600 to target (400 → 1000), wagered stays 700",
      ok(apprD2) &&
        apprD2.body.data.newBalance === 600 &&
        apprD2.body.data.bonus === 0 &&
        meD3.body.data.profile.turnoverTarget === 1000 &&
        meD3.body.data.profile.wagered === 700,
      `coins=${meD3.body.data?.profile?.coins} target=${meD3.body.data?.profile?.turnoverTarget} wagered=${meD3.body.data?.profile?.wagered}`,
    );
    // Second topup raised the target to 1000, but D has only wagered
    // 700 — the withdraw is refused until 300 more is bet.
    const wdD2a = await call("submitWithdraw", { token: tokenD, amount: 500 });
    check(
      "withdraw still refused after second topup (700/1000)",
      wdD2a.status === 400 &&
        errMsg(wdD2a) ===
          "Withdraw-er age 1000 takar bet khelte hobe — ekhono 700/1000",
      `err=${errMsg(wdD2a)}`,
    );
    const dm3 = await call("startMatch", { token: tokenD, entry: 500 });
    check(
      "D startMatch 500 → balance 100, wagered 1200",
      ok(dm3) && dm3.body.data.balance === 100 && dm3.body.data.wagered === 1200,
      `balance=${dm3.body.data?.balance} wagered=${dm3.body.data?.wagered}`,
    );
    const dw3 = await call("recordMatch", {
      token: tokenD,
      matchId: dm3.body.data.matchId,
      result: "win",
    });
    check(
      "D wins the 500 match → coins 1100",
      ok(dw3) && dw3.body.data.coins === 1100,
      `coins=${dw3.body.data?.coins}`,
    );
    const wdD2 = await call("submitWithdraw", { token: tokenD, amount: 500 });
    check(
      "withdraw allowed once wagered reaches 1000",
      ok(wdD2) && wdD2.body.data.balance === 600,
      `balance=${wdD2.body.data?.balance} requestId=${wdD2.body.data?.requestId}`,
    );
    const paidD = await call("adminResolveWithdraw", {
      adminToken,
      requestId: wdD2.body.data.requestId,
      decision: "paid",
    });
    check(
      "admin pays D's withdraw (turnover met)",
      ok(paidD) && paidD.body.data.refundedTo === null,
      `ok=${paidD.body.data?.ok}`,
    );

    // ---- 18b. admin re-check: a request created BEFORE the target was
    // set must not be paid while the turnover is unmet; rejecting (refund)
    // stays allowed.
    const regH = await call("register", {
      name: "Hasan",
      phone: "01867555555",
      password: "pass1234",
    });
    check(
      "new account H starts at 0 coins, no target",
      ok(regH) &&
        regH.body.data.profile.coins === 0 &&
        regH.body.data.profile.turnoverTarget === null,
      `coins=${regH.body.data?.profile?.coins}`,
    );
    const tokenH = regH.body.data.token;
    const adjH = await call("adminAdjustCoins", {
      adminToken,
      userCode: "LC1005",
      mode: "add",
      amount: 600,
    });
    check(
      "admin manual add does NOT set a turnover target",
      ok(adjH) && adjH.body.data.newBalance === 600,
      `newBalance=${adjH.body.data?.newBalance}`,
    );
    const meH0 = await call("me", { token: tokenH });
    check(
      "H has 600 coins and still no target after manual add",
      ok(meH0) &&
        meH0.body.data.profile.coins === 600 &&
        meH0.body.data.profile.turnoverTarget === null,
      `coins=${meH0.body.data?.profile?.coins} target=${meH0.body.data?.profile?.turnoverTarget}`,
    );
    await call("savePayout", {
      token: tokenH,
      method: "bkash",
      number: "01867555555",
    });
    const wdH1 = await call("submitWithdraw", { token: tokenH, amount: 500 });
    check(
      "H withdraws 500 with no target → allowed, balance 100",
      ok(wdH1) && wdH1.body.data.balance === 100,
      `balance=${wdH1.body.data?.balance} requestId=${wdH1.body.data?.requestId}`,
    );
    const topH1 = await call("submitTopup", {
      token: tokenH,
      amount: 300,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNH0001",
    });
    const apprH1 = await call("adminResolveTopup", {
      adminToken,
      requestId: topH1.body.data.requestId,
      decision: "approve",
    });
    const meH1 = await call("me", { token: tokenH });
    check(
      "H first topup sets target 400 (coins 500, wagered 0)",
      ok(apprH1) &&
        apprH1.body.data.newBalance === 500 &&
        apprH1.body.data.bonus === 100 &&
        meH1.body.data.profile.turnoverTarget === 400 &&
        meH1.body.data.profile.wagered === 0,
      `coins=${meH1.body.data?.profile?.coins} target=${meH1.body.data?.profile?.turnoverTarget}`,
    );
    const paidH0 = await call("adminResolveWithdraw", {
      adminToken,
      requestId: wdH1.body.data.requestId,
      decision: "paid",
    });
    check(
      "admin cannot pay H's withdraw while turnover unmet",
      paidH0.status === 400 &&
        errMsg(paidH0) ===
          "Withdraw-er age 400 takar bet khelte hobe — ekhono 0/400",
      `err=${errMsg(paidH0)}`,
    );
    const rejH = await call("adminResolveWithdraw", {
      adminToken,
      requestId: wdH1.body.data.requestId,
      decision: "reject",
    });
    check(
      "admin CAN reject it → refund to LC1005",
      ok(rejH) && rejH.body.data.refundedTo === "LC1005",
      `refundedTo=${rejH.body.data?.refundedTo}`,
    );
    const meH2 = await call("me", { token: tokenH });
    check(
      "H balance back to 1000 after refund",
      ok(meH2) && meH2.body.data.profile.coins === 1000,
      `coins=${meH2.body.data?.profile?.coins}`,
    );
    const hm1 = await call("startMatch", { token: tokenH, entry: 500 });
    await call("recordMatch", {
      token: tokenH,
      matchId: hm1.body.data.matchId,
      result: "loss",
    });
    const hm2 = await call("startMatch", { token: tokenH, entry: 200 });
    check(
      "H wagers 500 + 200 → wagered 700, balance 300",
      ok(hm2) && hm2.body.data.wagered === 700 && hm2.body.data.balance === 300,
      `wagered=${hm2.body.data?.wagered} balance=${hm2.body.data?.balance}`,
    );
    const hw2 = await call("recordMatch", {
      token: tokenH,
      matchId: hm2.body.data.matchId,
      result: "win",
    });
    check(
      "H wins the 200 match → coins 700",
      ok(hw2) && hw2.body.data.coins === 700,
      `coins=${hw2.body.data?.coins}`,
    );
    const wdH2 = await call("submitWithdraw", { token: tokenH, amount: 500 });
    check(
      "H withdraws 500 after turnover met → balance 200",
      ok(wdH2) && wdH2.body.data.balance === 200,
      `balance=${wdH2.body.data?.balance}`,
    );
    const paidH = await call("adminResolveWithdraw", {
      adminToken,
      requestId: wdH2.body.data.requestId,
      decision: "paid",
    });
    check(
      "admin pays H's withdraw now (turnover met)",
      ok(paidH) && paidH.body.data.refundedTo === null,
      `ok=${paidH.body.data?.ok}`,
    );

    // ---- 18c. first topup of a NON-tier amount (400) gets NO bonus;
    // second topup gets NO bonus either — bonus is first-deposit-only
    // and tiered (300/500/1000) ----
    const regE = await call("register", {
      name: "Emon",
      phone: "01867666666",
      password: "pass1234",
    });
    check(
      "new account E starts at 0 coins, no target",
      ok(regE) &&
        regE.body.data.profile.coins === 0 &&
        regE.body.data.profile.turnoverTarget === null,
      `coins=${regE.body.data?.profile?.coins}`,
    );
    const tokenE = regE.body.data.token;
    const topE1 = await call("submitTopup", {
      token: tokenE,
      amount: 400,
      method: "nagad",
      senderNumber: "01867000000",
      txnId: "TXNE0001",
    });
    const apprE1 = await call("adminResolveTopup", {
      adminToken,
      requestId: topE1.body.data.requestId,
      decision: "approve",
    });
    check(
      "E first topup 400 approved → balance 400, NO bonus (400 is not a tier)",
      ok(apprE1) &&
        apprE1.body.data.newBalance === 400 &&
        apprE1.body.data.bonus === 0,
      `newBalance=${apprE1.body.data?.newBalance} bonus=${apprE1.body.data?.bonus}`,
    );
    const meE1 = await call("me", { token: tokenE });
    check(
      "E turnover target is 500 (400 + 100), wagered 0",
      ok(meE1) &&
        meE1.body.data.profile.coins === 400 &&
        meE1.body.data.profile.turnoverTarget === 500 &&
        meE1.body.data.profile.wagered === 0,
      `target=${meE1.body.data?.profile?.turnoverTarget}`,
    );
    const listE = await call("adminListTopups", {
      adminToken,
      status: "approved",
    });
    const reqE = (listE.body.data?.requests || []).find(
      (r) => r.userCode === "LC1006",
    );
    check(
      "admin topup list shows the bonus (0) for E",
      ok(listE) && reqE && reqE.bonus === 0 && reqE.amount === 400,
      `bonus=${reqE?.bonus} amount=${reqE?.amount}`,
    );
    const actE = await call("myActivity", { token: tokenE });
    const topE = (actE.body.data?.topups || [])[0];
    const histE = actE.body.data?.history || [];
    check(
      "E topup record carries the bonus field (0)",
      ok(actE) && topE && topE.bonus === 0 && topE.amount === 400,
      `bonus=${topE?.bonus} amount=${topE?.amount}`,
    );
    check(
      "E history has the topup (+400) line and NO bonus line",
      ok(actE) &&
        histE.some((h) => h.kind === "topup" && h.delta === 400) &&
        !histE.some((h) => h.kind === "bonus"),
      `kinds=${histE.map((h) => h.kind + ":" + h.delta).join(",")}`,
    );
    await call("savePayout", {
      token: tokenE,
      method: "bkash",
      number: "01867666666",
    });
    const wdE0 = await call("submitWithdraw", { token: tokenE, amount: 500 });
    check(
      "E withdraw refused while turnover unmet (0/500)",
      wdE0.status === 400 &&
        errMsg(wdE0) ===
          "Withdraw-er age 500 takar bet khelte hobe — ekhono 0/500",
      `err=${errMsg(wdE0)}`,
    );
    // Second topup (300, a tier amount) still gets NO bonus — the
    // first deposit is already used up.
    const topE2 = await call("submitTopup", {
      token: tokenE,
      amount: 300,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNE0002",
    });
    const apprE2 = await call("adminResolveTopup", {
      adminToken,
      requestId: topE2.body.data.requestId,
      decision: "approve",
    });
    const meE2 = await call("me", { token: tokenE });
    check(
      "E second topup 300 → +300 only, NO bonus, balance 700, target 900",
      ok(apprE2) &&
        apprE2.body.data.newBalance === 700 &&
        apprE2.body.data.bonus === 0 &&
        meE2.body.data.profile.turnoverTarget === 900,
      `newBalance=${apprE2.body.data?.newBalance} bonus=${apprE2.body.data?.bonus} target=${meE2.body.data?.profile?.turnoverTarget}`,
    );

    // ---- 18d. a REJECTED first topup does NOT consume the first-deposit
    // bonus; the next approved one is still the first (1000 tier) ----
    const regG = await call("register", {
      name: "Gazi",
      phone: "01867888888",
      password: "pass1234",
    });
    check(
      "new account G starts at 0 coins, no target",
      ok(regG) &&
        regG.body.data.profile.coins === 0 &&
        regG.body.data.profile.turnoverTarget === null,
      `coins=${regG.body.data?.profile?.coins}`,
    );
    const tokenG = regG.body.data.token;
    const topG1 = await call("submitTopup", {
      token: tokenG,
      amount: 300,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNG0001",
    });
    const rejG1 = await call("adminResolveTopup", {
      adminToken,
      requestId: topG1.body.data.requestId,
      decision: "reject",
    });
    check(
      "G first topup 300 rejected → nothing credited",
      ok(rejG1) && rejG1.body.data.newBalance === null,
      `ok=${rejG1.body.data?.ok}`,
    );
    const meG0 = await call("me", { token: tokenG });
    check(
      "G still has 0 coins, not deposited, no target after rejection",
      ok(meG0) &&
        meG0.body.data.profile.coins === 0 &&
        meG0.body.data.profile.hasDeposited === false &&
        meG0.body.data.profile.turnoverTarget === null,
      `coins=${meG0.body.data?.profile?.coins} hasDeposited=${meG0.body.data?.profile?.hasDeposited}`,
    );
    const listG = await call("adminListTopups", {
      adminToken,
      status: "rejected",
    });
    const reqG = (listG.body.data?.requests || []).find(
      (r) => r.userCode === "LC1007",
    );
    check(
      "rejected request shows bonus 0 in the admin list",
      ok(listG) && reqG && reqG.bonus === 0 && reqG.amount === 300,
      `bonus=${reqG?.bonus} amount=${reqG?.amount}`,
    );
    const topG2 = await call("submitTopup", {
      token: tokenG,
      amount: 1000,
      method: "nagad",
      senderNumber: "01867000000",
      txnId: "TXNG0002",
    });
    const apprG2 = await call("adminResolveTopup", {
      adminToken,
      requestId: topG2.body.data.requestId,
      decision: "approve",
    });
    check(
      "G first APPROVED topup 1000 → balance 1500 (1000 + 500 bonus)",
      ok(apprG2) &&
        apprG2.body.data.newBalance === 1500 &&
        apprG2.body.data.bonus === 500,
      `newBalance=${apprG2.body.data?.newBalance} bonus=${apprG2.body.data?.bonus}`,
    );
    const meG1 = await call("me", { token: tokenG });
    check(
      "G turnover target is 1100 (1000 + 100) after the 1000 topup",
      ok(meG1) &&
        meG1.body.data.profile.coins === 1500 &&
        meG1.body.data.profile.turnoverTarget === 1100 &&
        meG1.body.data.profile.wagered === 0,
      `coins=${meG1.body.data?.profile?.coins} target=${meG1.body.data?.profile?.turnoverTarget}`,
    );
    const actG = await call("myActivity", { token: tokenG });
    const histG = actG.body.data?.history || [];
    check(
      "G history has separate topup (+1000) and bonus (+500) lines",
      ok(actG) &&
        histG.some((h) => h.kind === "topup" && h.delta === 1000) &&
        histG.some((h) => h.kind === "bonus" && h.delta === 500),
      `kinds=${histG.map((h) => h.kind + ":" + h.delta).join(",")}`,
    );
    // ---- 19. spin wheel: 1 spin per 2000 wagered, server-drawn prize ----
    // Weight table sanity + Monte-Carlo on the server's own draw
    // function: 8 equal segments, weights sum to exactly 10,000, and
    // 200,000 draws should land each grand prize ~20 times (accept a
    // wide 5–40 band — the point is "almost never, but possible").
    check(
      "spin weight table: 8 segments, weights sum to 10,000",
      SPIN_SEGMENTS.length === 8 &&
        SPIN_TOTAL_WEIGHT === 10000 &&
        SPIN_SEGMENTS.map((s) => s.prize).sort((a, b) => b - a).join(",") ===
          "10000,5000,100,50,20,15,10,0",
      `total=${SPIN_TOTAL_WEIGHT} prizes=${SPIN_SEGMENTS.map((s) => s.prize).join(",")}`,
    );
    const mcCounts = { 10000: 0, 5000: 0, 100: 0, 50: 0, 20: 0, 15: 0, 10: 0, 0: 0 };
    for (let i = 0; i < 200000; i++) mcCounts[drawSpinPrize().prize]++;
    check(
      "Monte-Carlo 200,000 draws: each grand prize lands ~20 times (5–40)",
      mcCounts[10000] >= 5 && mcCounts[10000] <= 40 &&
        mcCounts[5000] >= 5 && mcCounts[5000] <= 40,
      `10000=${mcCounts[10000]} 5000=${mcCounts[5000]} 100=${mcCounts[100]} 50=${mcCounts[50]} 20=${mcCounts[20]} 15=${mcCounts[15]} 10=${mcCounts[10]} 0=${mcCounts[0]}`,
    );
    const regF = await call("register", {
      name: "Fahim",
      phone: "01867777777",
      password: "pass1234",
    });
    const tokenF = regF.body.data.token;
    const spF0 = await call("spinStatus", { token: tokenF });
    check(
      "spinStatus for a fresh account: 0 spins, wagered 0, 8 segments with grand odds",
      ok(spF0) &&
        spF0.body.data.spinsAvailable === 0 &&
        spF0.body.data.wagered === 0 &&
        spF0.body.data.segments.length === 8 &&
        spF0.body.data.segments.some(
          (s) => s.prize === 10000 && s.odds === "1 in 10,000",
        ) &&
        spF0.body.data.segments.some(
          (s) => s.prize === 5000 && s.odds === "1 in 10,000",
        ),
      `available=${spF0.body.data?.spinsAvailable} segments=${spF0.body.data?.segments?.length}`,
    );
    const spinF0 = await call("spin", { token: tokenF });
    check(
      "spin refused with 0 spins available",
      spinF0.status === 400 && errMsg(spinF0).includes("ফ্রি স্পিন নেই"),
      `err=${errMsg(spinF0)}`,
    );
    // Balance for the wagered ladder: topup 5000 → 5000 (no bonus:
    // 5000 is not a first-deposit tier amount).
    const topF = await call("submitTopup", {
      token: tokenF,
      amount: 5000,
      method: "nagad",
      senderNumber: "01867000000",
      txnId: "TXNF0001",
    });
    const apprF = await call("adminResolveTopup", {
      adminToken,
      requestId: topF.body.data.requestId,
      decision: "approve",
    });
    check(
      "F topup 5000 approved → 5000, no bonus",
      ok(apprF) &&
        apprF.body.data.newBalance === 5000 &&
        apprF.body.data.bonus === 0,
      `newBalance=${apprF.body.data?.newBalance}`,
    );
    // Wagered ladder: 1000+500+200+200+40+40 = 1980 → still 0 spins;
    // +20 → 2000 → exactly 1 spin.
    async function loseMatchF(entry) {
      const m = await call("startMatch", { token: tokenF, entry });
      if (!ok(m)) return null;
      await call("recordMatch", {
        token: tokenF,
        matchId: m.body.data.matchId,
        result: "loss",
      });
      return m.body.data;
    }
    for (const e of [1000, 500, 200, 200, 40, 40]) {
      const r = await loseMatchF(e);
      if (!r) break;
    }
    const spF1 = await call("spinStatus", { token: tokenF });
    check(
      "wagered 1980 → 0 spins",
      ok(spF1) &&
        spF1.body.data.wagered === 1980 &&
        spF1.body.data.spinsAvailable === 0,
      `wagered=${spF1.body.data?.wagered} available=${spF1.body.data?.spinsAvailable}`,
    );
    await loseMatchF(20);
    const spF2 = await call("spinStatus", { token: tokenF });
    check(
      "wagered 2000 → 1 spin available",
      ok(spF2) &&
        spF2.body.data.wagered === 2000 &&
        spF2.body.data.spinsEarned === 1 &&
        spF2.body.data.spinsAvailable === 1,
      `wagered=${spF2.body.data?.wagered} available=${spF2.body.data?.spinsAvailable}`,
    );
    const meF0 = await call("me", { token: tokenF });
    const balBeforeSpin = meF0.body.data.profile.coins;
    const spinF1 = await call("spin", { token: tokenF });
    check(
      "spin credits its prize and uses the spin",
      ok(spinF1) &&
        spinF1.body.data.prize >= 0 &&
        spinF1.body.data.segmentIndex >= 0 &&
        spinF1.body.data.segmentIndex < 8 &&
        spinF1.body.data.balance ===
          balBeforeSpin + spinF1.body.data.prize &&
        spinF1.body.data.spinsAvailable === 0,
      `prize=${spinF1.body.data?.prize} segment=${spinF1.body.data?.segmentIndex} balance=${spinF1.body.data?.balance} (was ${balBeforeSpin})`,
    );
    const actF = await call("myActivity", { token: tokenF });
    check(
      "spin is recorded in history (kind spin, delta = prize)",
      ok(actF) &&
        actF.body.data.history.some(
          (h) => h.kind === "spin" && h.delta === spinF1.body.data.prize,
        ),
      `kinds=${actF.body.data?.history?.map((h) => h.kind + ":" + h.delta).join(",")}`,
    );
    const spinF2 = await call("spin", { token: tokenF });
    check(
      "second spin refused once the only spin is used",
      spinF2.status === 400 && errMsg(spinF2).includes("ফ্রি স্পিন নেই"),
      `err=${errMsg(spinF2)}`,
    );
    // Wagered 4000 → 2 spins earned, 1 used → 1 available.
    await loseMatchF(1000);
    await loseMatchF(1000);
    const spF3 = await call("spinStatus", { token: tokenF });
    check(
      "wagered 4000 → 2 spins earned, 1 used, 1 available",
      ok(spF3) &&
        spF3.body.data.wagered === 4000 &&
        spF3.body.data.spinsEarned === 2 &&
        spF3.body.data.spinsUsed === 1 &&
        spF3.body.data.spinsAvailable === 1,
      `wagered=${spF3.body.data?.wagered} earned=${spF3.body.data?.spinsEarned} used=${spF3.body.data?.spinsUsed} available=${spF3.body.data?.spinsAvailable}`,
    );
    const spinF3 = await call("spin", { token: tokenF });
    check(
      "second earned spin works too",
      ok(spinF3) && spinF3.body.data.spinsAvailable === 0,
      `prize=${spinF3.body.data?.prize} available=${spinF3.body.data?.spinsAvailable}`,
    );

    // ---- 20. recentEvents — live winners ticker (real data only) ----
    // D already won two matches (200-entry → 400, 500-entry → 1000),
    // H won one (200-entry → 400), and A, D and H each had one withdraw
    // paid (500) in the sections above, so those real events must
    // already be visible — masked, with the real amounts. Losses and
    // pending withdraws never appear.
    const evBefore = await call("recentEvents", {});
    const evsBefore = evBefore.body.data?.events ?? [];
    const dEvents = evsBefore.filter((e) => e.masked === "018*****44");
    check(
      "recentEvents shows D's real wins (400 + 1000) + paid withdraw (500), masked",
      ok(evBefore) &&
        dEvents.some((e) => e.type === "win" && e.amount === 400) &&
        dEvents.some((e) => e.type === "win" && e.amount === 1000) &&
        dEvents.some((e) => e.type === "withdraw" && e.amount === 500) &&
        dEvents.every(
          (e) => Object.keys(e).sort().join(",") === "amount,at,masked,type",
        ),
      `D events=${JSON.stringify(dEvents)}`,
    );
    const hEvents = evsBefore.filter((e) => e.masked === "018*****55");
    check(
      "recentEvents shows H's real win (400) + paid withdraw (500), masked",
      ok(evBefore) &&
        hEvents.some((e) => e.type === "win" && e.amount === 400) &&
        hEvents.some((e) => e.type === "withdraw" && e.amount === 500),
      `H events=${JSON.stringify(hEvents)}`,
    );
    check(
      "recentEvents leaks no full phone number",
      ok(evBefore) &&
        !JSON.stringify(evsBefore).includes("01867111111") &&
        !JSON.stringify(evsBefore).includes("01867444444") &&
        !JSON.stringify(evsBefore).includes("01867555555") &&
        !JSON.stringify(evsBefore).includes("01867777777"),
      `events=${evsBefore.length}`,
    );
    check(
      "recentEvents is newest-first",
      ok(evBefore) &&
        evsBefore.every((e, i) => i === 0 || e.at <= evsBefore[i - 1].at),
      `ats=${evsBefore.map((e) => e.at).join(",")}`,
    );
    // A brand-new player T: win a 500 match (prize 1000), lose two more
    // to meet the turnover target, then withdraw 500 and get paid. The
    // ticker must show exactly the win + the paid withdraw — the two
    // losses and the still-pending withdraw never appear.
    const regT = await call("register", {
      name: "Tareq",
      phone: "01762099175",
      password: "pass1234",
    });
    check(
      "new account T starts at 0 coins",
      ok(regT) && regT.body.data.profile.coins === 0,
      `coins=${regT.body.data?.profile?.coins}`,
    );
    const tokenT = regT.body.data.token;
    const topT1 = await call("submitTopup", {
      token: tokenT,
      amount: 1000,
      method: "bkash",
      senderNumber: "01867000000",
      txnId: "TXNG0001",
    });
    const apprT1 = await call("adminResolveTopup", {
      adminToken,
      requestId: topT1.body.data.requestId,
      decision: "approve",
    });
    const meT1 = await call("me", { token: tokenT });
    check(
      "T first topup 1000 → balance 1500 (bonus 500), target 1100",
      ok(apprT1) &&
        apprT1.body.data.newBalance === 1500 &&
        apprT1.body.data.bonus === 500 &&
        meT1.body.data.profile.turnoverTarget === 1100,
      `coins=${meT1.body.data?.profile?.coins} target=${meT1.body.data?.profile?.turnoverTarget}`,
    );
    const tm1 = await call("startMatch", { token: tokenT, entry: 500 });
    const tw1 = await call("recordMatch", {
      token: tokenT,
      matchId: tm1.body.data.matchId,
      result: "win",
    });
    check(
      "T wins the 500 match → coins 2000 (prize 1000)",
      ok(tw1) && tw1.body.data.coins === 2000,
      `coins=${tw1.body.data?.coins}`,
    );
    const tm2 = await call("startMatch", { token: tokenT, entry: 500 });
    await call("recordMatch", {
      token: tokenT,
      matchId: tm2.body.data.matchId,
      result: "loss",
    });
    const tm3 = await call("startMatch", { token: tokenT, entry: 100 });
    await call("recordMatch", {
      token: tokenT,
      matchId: tm3.body.data.matchId,
      result: "loss",
    });
    const meT2 = await call("me", { token: tokenT });
    check(
      "T wagered 1100 (target met) with 1400 coins",
      ok(meT2) &&
        meT2.body.data.profile.wagered === 1100 &&
        meT2.body.data.profile.coins === 1400,
      `wagered=${meT2.body.data?.profile?.wagered} coins=${meT2.body.data?.profile?.coins}`,
    );
    await call("savePayout", {
      token: tokenT,
      method: "bkash",
      number: "01762099175",
    });
    const wdT1 = await call("submitWithdraw", { token: tokenT, amount: 500 });
    check(
      "T submits a 500 withdraw (pending)",
      ok(wdT1) && wdT1.body.data.balance === 900,
      `balance=${wdT1.body.data?.balance} requestId=${wdT1.body.data?.requestId}`,
    );
    const evPending = await call("recentEvents", {});
    const tPending = (evPending.body.data?.events ?? []).filter(
      (e) => e.masked === "017*****75",
    );
    check(
      "pending withdraw does NOT appear — only T's win is listed",
      ok(evPending) &&
        tPending.length === 1 &&
        tPending[0].type === "win" &&
        tPending[0].amount === 1000,
      `T events=${JSON.stringify(tPending)}`,
    );
    const paidT = await call("adminResolveWithdraw", {
      adminToken,
      requestId: wdT1.body.data.requestId,
      decision: "paid",
    });
    check(
      "admin pays T's withdraw",
      ok(paidT),
      `ok=${paidT.body.data?.ok}`,
    );
    const evAfter = await call("recentEvents", {});
    const evsAfter = evAfter.body.data?.events ?? [];
    const tEvents = evsAfter.filter((e) => e.masked === "017*****75");
    check(
      "after payment, T has exactly win 1000 + withdraw 500 (losses never appear)",
      ok(evAfter) &&
        tEvents.length === 2 &&
        tEvents.some((e) => e.type === "win" && e.amount === 1000) &&
        tEvents.some((e) => e.type === "withdraw" && e.amount === 500),
      `T events=${JSON.stringify(tEvents)}`,
    );
    check(
      "masking is exact: 01762099175 → 017*****75, full number never leaks",
      ok(evAfter) &&
        tEvents.every((e) => e.masked === "017*****75") &&
        !JSON.stringify(evsAfter).includes("01762099175"),
      `masked=${tEvents.map((e) => e.masked).join(",")}`,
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

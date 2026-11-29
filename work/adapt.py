#!/usr/bin/env python3
"""Adapt the user's v11 single-file game (work/v11-original.html) into the
server-backed player UI (public/index.html).

What changes (everything else stays byte-identical to v11):
  * Insert the LC_API bridge script before the first script block.
  * Script 1 (core): server state (coins/XP/level from the server profile),
    XP bar uses server xpIntoLevel/xpForNextLevel, renderHistory gains a
    server coin-ledger section + renderMyTopups, edit profile saves to the
    server, topup bKash/Nagad both submit to the server (new bKash
    send-money popup), matches are free with XP only (no entry fee, no
    coin prize; recordMatch win +30 / loss +12; a draw is recorded as a
    loss server-side), result overlay shows XP, quit has no fee.
  * Script 4 (auth) and script 5 (withdraw) are replaced wholesale with
    the server-wired versions in work/auth-server.html and
    work/withdraw-server.html.
  * HTML text: game cards + matchmaking + help say "Entry free, +30 XP";
    a "My Topup Requests" list is added to the Add Coins view; the
    bKash send-money overlay is added; the forgot-password demo code
    box is REMOVED entirely (no reset code is shown on screen any more).
  * Topup overlays show the admin's real receiver numbers from
    getSettings (no DEMO tag, no masked demo number); when a number is
    not set yet, the overlay says so in Bangla and Submit stays
    disabled.
  * The original upload (~/workspace/user/files/...) is never touched;
    the pristine copy stays at work/v11-original.html.

Every replacement asserts it matched exactly once; the script fails
loudly otherwise.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "work"
SRC = WORK / "v11-original.html"
OUT = ROOT / "public" / "index.html"


def replace_once(text, old, new, label):
    n = text.count(old)
    if n != 1:
        print(f"FAIL: {label}: expected exactly 1 match, found {n}")
        sys.exit(1)
    return text.replace(old, new)


def replace_all(text, old, new, label, expect=None):
    n = text.count(old)
    if expect is not None and n != expect:
        print(f"FAIL: {label}: expected {expect} matches, found {n}")
        sys.exit(1)
    if n == 0:
        print(f"FAIL: {label}: no match")
        sys.exit(1)
    return text.replace(old, new)


def main():
    html = SRC.read_text(encoding="utf-8")
    bridge = (WORK / "bridge.html").read_text(encoding="utf-8")
    auth_new = (WORK / "auth-server.html").read_text(encoding="utf-8")
    wd_new = (WORK / "withdraw-server.html").read_text(encoding="utf-8")
    bkash = (WORK / "bkash-overlay.html").read_text(encoding="utf-8")

    # ---- 0. Insert the API bridge before the first <script> ----
    html = replace_once(
        html,
        '    <script>\n    "use strict";\n    /* ================= State ================= */',
        bridge.rstrip("\n") + '\n\n    <script>\n    "use strict";\n    /* ================= State ================= */',
        "insert bridge before script 1",
    )

    # ---- 1. State: server truth, no local starting balance ----
    html = replace_once(
        html,
        """    const S = {
      coins: 500,
      xp: 40,""",
        """    const S = {
      coins: 0,
      xp: 0,
      level: 1,
      xpInto: 0,
      xpNext: 200,
      referCode: null,
      meStats: null,
      myTopups: [],
      myWithdraws: [],
      ledger: [],""",
        "S initial state",
    )
    html = replace_once(
        html,
        "    const levelOf = xp => Math.floor(xp / 100) + 1;",
        "    const levelOf = xp => Math.floor(xp / 200) + 1; /* same as the server */",
        "levelOf /200",
    )

    # ---- 2. renderProfile: server level + XP bar ----
    html = replace_once(
        html,
        """    function renderProfile() {
      const p = S.profile, lv = levelOf(S.xp);""",
        """    function renderProfile() {
      const p = S.profile, lv = S.level || levelOf(S.xp);""",
        "renderProfile level",
    )
    html = replace_once(
        html,
        """      const into = S.xp % 100;
      $("xpFill").style.width = into + "%";
      $("xpNow").textContent = into;
      $("xpNext").textContent = 100;""",
        """      const into = (typeof S.xpInto === "number") ? S.xpInto : (S.xp % 200);
      const next = S.xpNext || 200;
      $("xpFill").style.width = (into / next * 100) + "%";
      $("xpNow").textContent = into;
      $("xpNext").textContent = next;""",
        "renderProfile XP bar",
    )

    # ---- 3. renderHistory: XP deltas + server coin ledger + renderMyTopups ----
    old_hist = """    function renderHistory() {
      const box = $("historyList");
      if (!S.history.length) {
        box.innerHTML = '<div class="empty-box"><div class="big">🎮</div>এখনো কোনো ম্যাচ খেলোনি।<br/>Home থেকে Find a match চাপ দিয়ে প্রথম ম্যাচটা খেলে ফেলো!</div>';
        return;
      }
      box.innerHTML = S.history.map(h =>
        '<div class="hist-item"><div class="hg" style="background:' + (h.game === "Ludo" ? "var(--red-soft)" : "var(--gold-soft)") + '">' + (h.game === "Ludo" ? "🎲" : "🎯") + '</div>' +
        '<div class="ht"><b>' + h.game + ' vs ' + h.opp + '</b><span>' + h.when + ' · ' + h.score + '</span></div>' +
        '<div class="delta ' + (h.delta >= 0 ? "win" : "lose") + '">' + (h.delta >= 0 ? "+" : "") + h.delta + '</div></div>'
      ).join("");
    }"""
    new_hist = """    function renderHistory() {
      const box = $("historyList");
      let html = "";
      if (!S.history.length) {
        html += '<div class="empty-box"><div class="big">🎮</div>এখনো কোনো ম্যাচ খেলোনি।<br/>Home থেকে Find a match চাপ দিয়ে প্রথম ম্যাচটা খেলে ফেলো!</div>';
      } else {
        /* Match results are kept for this session only; the delta is the
           XP the match earned (win +30, loss +12). */
        html += S.history.map(h =>
          '<div class="hist-item"><div class="hg" style="background:' + (h.game === "Ludo" ? "var(--red-soft)" : "var(--gold-soft)") + '">' + (h.game === "Ludo" ? "🎲" : "🎯") + '</div>' +
          '<div class="ht"><b>' + h.game + ' vs ' + h.opp + '</b><span>' + h.when + ' · ' + h.score + '</span></div>' +
          '<div class="delta ' + (h.delta >= 0 ? "win" : "lose") + '">' + (h.delta >= 0 ? "+" : "") + h.delta + ' XP</div></div>'
        ).join("");
      }
      /* Coin ledger from the server (topups / withdraws / referral / manual) */
      const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস" };
      if (S.ledger && S.ledger.length) {
        html += '<div class="sec-label" style="margin-top:18px;">কয়েন হিস্ট্রি</div>';
        html += S.ledger.map(r =>
          '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🪙</div>' +
          '<div class="ht"><b>' + (KIND_BN[r.kind] || r.kind) + '</b><span>' + escHtml(r.note || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +
          '<div class="delta ' + (r.delta >= 0 ? "win" : "lose") + '">' + (r.delta >= 0 ? "+" : "") + r.delta + '</div></div>'
        ).join("");
      }
      box.innerHTML = html;
    }
    function escHtml(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
    function fmtWhen(iso) {
      try {
        const d = new Date(iso);
        return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ", " +
          d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      } catch (e) { return ""; }
    }
    /* My topup requests (server) — shown in the Add Coins view */
    function renderMyTopups() {
      const box = $("myTopupList");
      if (!box) return;
      const reqs = S.myTopups || [];
      if (!reqs.length) {
        box.innerHTML = '<div class="empty-box"><div class="big">🪙</div>এখনো কোনো টপআপ request করোনি।</div>';
        return;
      }
      const badge = s => s === "approved" ? '<span class="ref-badge done">Approved ✓</span>' : s === "rejected" ? '<span class="ref-badge wait">বাতিল</span>' : '<span class="ref-badge wait">Pending</span>';
      box.innerHTML = reqs.map(r =>
        '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🪙</div>' +
        '<div class="ht"><b>' + r.amount + ' coins · ' + (r.method === "bkash" ? "bKash" : "Nagad") + '</b><span>' + escHtml(r.detail || "") + ' · ' + escHtml(r.txnId || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +
        badge(r.status) + '</div>'
      ).join("");
    }"""
    html = replace_once(html, old_hist, new_hist, "renderHistory + ledger + renderMyTopups")

    # ---- 4. showView: refresh server lists on history/rewards/withdraw ----
    html = replace_once(
        html,
        """      $("bottomNav").style.display = MAIN_VIEWS.includes(id) || ["rewards", "withdraw", "settings", "help", "refer"].includes(id) ? "flex" : "none";
      window.scrollTo(0, 0);
    }""",
        """      $("bottomNav").style.display = MAIN_VIEWS.includes(id) || ["rewards", "withdraw", "settings", "help", "refer"].includes(id) ? "flex" : "none";
      window.scrollTo(0, 0);
      if ((id === "history" || id === "rewards" || id === "withdraw") && window.LC_API.getToken()) refreshActivity();
    }""",
        "showView refresh hook",
    )

    # ---- 5. Edit profile: save name+flag to the server ----
    old_edit = """    $("editSave").addEventListener("click", () => {
      const nm = $("editName").value.trim();
      if (nm) S.profile.name = nm;
      S.profile.color = editColor; S.profile.photo = editPhoto;
      S.profile.flag = $("editFlag").value;
      $("profileEdit").style.display = "none"; $("profileMain").style.display = "block";
      renderProfile(); blip(660, 0.12);
      toast("প্রোফাইল সেভ হয়েছে ✓");
    });"""
    new_edit = """    $("editSave").addEventListener("click", () => {
      const nm = $("editName").value.trim();
      const token = window.LC_API.getToken();
      if (!token) { toast("আগে লগইন করো"); return; }
      /* Name + flag go to the server; avatar colour / photo stay a
         per-device display preference (the server only stores an emoji). */
      window.LC_API.call("updateProfile", {
        token: token,
        name: nm || S.profile.name,
        avatar: S.profile.avatar || "😀",
        flag: $("editFlag").value
      }).then(function (d) {
        applyProfile(d.profile);
        S.profile.color = editColor; S.profile.photo = editPhoto;
        window.LC_DISPLAY.save(d.profile.code, { color: editColor, photo: editPhoto });
        $("profileEdit").style.display = "none"; $("profileMain").style.display = "block";
        renderProfile(); blip(660, 0.12);
        toast("প্রোফাইল সেভ হয়েছে ✓");
      }).catch(function (e) { toast(e.message); blip(240, 0.15, "triangle"); });
    });"""
    html = replace_once(html, old_edit, new_edit, "editSave server")

    # ---- 6. Topup confirm: bKash opens its own send-money popup ----
    old_confirm = """      /* Popup only shows/selects the option — it NEVER credits coins. */
      closeTopupPopup();
      if (via === "Nagad") {
        /* Nagad chosen → open the send-money popup (number + TrxID submit). */
        openNagadPopup(amt);
        return;
      }
      blip(880, 0.12);
      toast(via + " দিয়ে টপআপ অপশন সিলেক্ট হয়েছে ✓");
      if (window.LC_onDeposit) window.LC_onDeposit(amt);"""
    new_confirm = """      /* Popup only shows/selects the option — it NEVER credits coins. */
      closeTopupPopup();
      if (via === "Nagad") {
        /* Nagad chosen → open the send-money popup (number + TrxID submit). */
        openNagadPopup(amt);
        return;
      }
      /* bKash chosen → same send-money popup as Nagad. */
      openBkashPopup(amt);"""
    html = replace_once(html, old_confirm, new_confirm, "topup confirm bKash popup")

    # ---- 7. Nagad submit: send to the server ----
    old_nagad = """      /* Submit only records the request in this page — coins are NEVER
         auto-credited; they are added manually from the Admin Panel. */
      const amt = nagadAmount;
      closeNagadPopup();
      blip(990, 0.14);
      toast("Submit হয়েছে ✓ " + amt + " coins-এর Nagad টপআপ যাচাইয়ের অপেক্ষায় আছে");
      if (window.LC_onDeposit) window.LC_onDeposit(amt);"""
    new_nagad = """      /* Submit sends the request to the server — coins are NEVER
         auto-credited; the admin approves them from the Admin Panel. */
      const amt = nagadAmount;
      const token = window.LC_API.getToken();
      if (!token) { toast("আগে লগইন করো"); return; }
      $("nagadSubmit").disabled = true;
      window.LC_API.call("submitTopup", { token: token, amount: amt, method: "nagad", senderNumber: sender, txnId: trx })
        .then(function () {
          $("nagadSubmit").disabled = false;
          closeNagadPopup();
          blip(990, 0.14);
          toast("Submit হয়েছে ✓ " + amt + " coins-এর Nagad টপআপ যাচাইয়ের অপেক্ষায় আছে");
          refreshActivity();
        })
        .catch(function (e) { $("nagadSubmit").disabled = false; nagadError(e.message, null); });"""
    html = replace_once(html, old_nagad, new_nagad, "nagad submit server")

    # ---- 8. bKash popup JS (insert before updateTopupUI();) ----
    bkash_js = """    /* ================= bKash send-money popup (same as Nagad) ================= */
    let bkashAmount = 0;
    function openBkashPopup(amt) {
      bkashAmount = amt;
      loadReceiverNumbers();
      $("bkashAmt").textContent = amt;
      $("bkashSender").value = "";
      $("bkashTrx").value = "";
      $("bkashSender").classList.remove("is-error");
      $("bkashTrx").classList.remove("is-error");
      $("bkashErr").textContent = "";
      $("bkashErr").classList.remove("show");
      $("bkashOverlay").classList.add("show");
      blip(880, 0.12);
    }
    function closeBkashPopup() {
      $("bkashOverlay").classList.remove("show");
      bkashAmount = 0;
    }
    function bkashError(msg, field) {
      const err = $("bkashErr");
      err.textContent = msg;
      err.classList.add("show");
      $("bkashSender").classList.toggle("is-error", field === "sender");
      $("bkashTrx").classList.toggle("is-error", field === "trx");
      blip(240, 0.15, "triangle");
      if (field === "sender") $("bkashSender").focus();
      if (field === "trx") $("bkashTrx").focus();
    }
    if ($("bkashCancel")) $("bkashCancel").addEventListener("click", () => {
      closeBkashPopup();
      toast("bKash টপআপ বাতিল — কোনো কয়েন যোগ হয়নি");
    });
    if ($("bkashOverlay")) $("bkashOverlay").addEventListener("click", e => {
      if (e.target === $("bkashOverlay")) closeBkashPopup();
    });
    if ($("bkashSubmit")) $("bkashSubmit").addEventListener("click", () => {
      const sender = ($("bkashSender").value || "").trim();
      const trx = ($("bkashTrx").value || "").trim().toUpperCase();
      if (!/^01\\d{9}$/.test(sender)) {
        bkashError("সঠিক 11 ডিজিটের bKash নম্বর লিখো (01 দিয়ে শুরু)।", "sender");
        return;
      }
      if (trx.length < 6) {
        bkashError("সঠিক Transaction ID লিখো — send money-র SMS-এ পাওয়া ID টা।", "trx");
        return;
      }
      const amt = bkashAmount;
      const token = window.LC_API.getToken();
      if (!token) { toast("আগে লগইন করো"); return; }
      $("bkashSubmit").disabled = true;
      window.LC_API.call("submitTopup", { token: token, amount: amt, method: "bkash", senderNumber: sender, txnId: trx })
        .then(function () {
          $("bkashSubmit").disabled = false;
          closeBkashPopup();
          blip(990, 0.14);
          toast("Submit হয়েছে ✓ " + amt + " coins-এর bKash টপআপ যাচাইয়ের অপেক্ষায় আছে");
          refreshActivity();
        })
        .catch(function (e) { $("bkashSubmit").disabled = false; bkashError(e.message, null); });
    });
    updateTopupUI();"""
    html = replace_once(html, "    });\n    updateTopupUI();\n    $(\"soundToggle\")", "    });\n" + bkash_js + "\n    $(\"soundToggle\")", "bkash popup JS")

    # ---- 9. Matchmaking: free entry, no coin prize ----
    html = replace_once(
        html,
        """    /* ================= Matchmaking ================= */
    const ENTRY = 20, PRIZE = 40;""",
        """    /* ================= Matchmaking ================= */
    /* Matches are free now — no entry fee, no coin prize. XP only:
       win +30 XP, loss +12 XP (recordMatch on the server). */""",
        "drop ENTRY/PRIZE consts",
    )
    html = replace_once(
        html,
        """    function startMatchmaking(game) {
      if (S.coins < ENTRY) { toast("কয়েন কম! Add coins থেকে টপআপ করো 🪙"); showView("rewards"); return; }
      mmGame = game; mmOpp = pickOpponent();""",
        """    function startMatchmaking(game) {
      mmGame = game; mmOpp = pickOpponent();""",
        "startMatchmaking no coin check",
    )
    html = replace_once(
        html,
        """      $("mmOverlay").classList.remove("show");
      S.coins -= ENTRY; renderProfile();
      if (mmGame === "ludo") startLudo(mmOpp); else startCarrom(mmOpp);""",
        """      $("mmOverlay").classList.remove("show");
      if (mmGame === "ludo") startLudo(mmOpp); else startCarrom(mmOpp);""",
        "mmStart no entry deduction",
    )

    # ---- 10. showResult: XP only, recordMatch ----
    old_result = """    function showResult(game, opp, won, draw, scoreText) {
      lastGame = game; lastOpp = opp;
      let delta = 0;
      if (won) { delta = PRIZE; S.coins += PRIZE; S.xp += 30; }
      else if (draw) { delta = ENTRY; S.coins += ENTRY; S.xp += 15; }
      else { S.xp += 10; delta = -ENTRY; }
      addHistory(game === "ludo" ? "Ludo" : "Carrom", opp.name, delta, scoreText);
      renderProfile();
      $("resultEmoji").textContent = won ? "🏆" : draw ? "🤝" : "😔";
      $("resultTitle").textContent = won ? "You won!" : draw ? "Match drawn" : opp.name + " won";
      const amt = $("resultAmt");
      amt.textContent = (delta >= 0 ? "+" : "") + delta + " coins";
      amt.className = "result-amt num " + (won || draw ? "win" : "lose");
      $("resultText").textContent = scoreText + " · XP +" + (won ? 30 : draw ? 15 : 10);
      $("resultOverlay").classList.add("show");
      blip(won ? 990 : 240, 0.3, won ? "sine" : "triangle");
    }"""
    new_result = """    function showResult(game, opp, won, draw, scoreText) {
      lastGame = game; lastOpp = opp;
      /* Matches give XP only — no entry fee, no coin prize (the server has
         no win-coins action). Win +30 XP, loss +12 XP. A draw has no
         server action, so it is recorded as a loss (+12 XP). */
      const xpGain = won ? 30 : 12;
      S.xp += xpGain;
      const token = window.LC_API.getToken();
      if (token) {
        window.LC_API.call("recordMatch", { token: token, game: game, won: won })
          .then(function (d) { S.xp = d.xp; S.level = d.level; renderProfile(); })
          .catch(function () { /* XP stays as counted locally */ });
      }
      addHistory(game === "ludo" ? "Ludo" : "Carrom", opp.name, xpGain, scoreText);
      renderProfile();
      $("resultEmoji").textContent = won ? "🏆" : draw ? "🤝" : "😔";
      $("resultTitle").textContent = won ? "You won!" : draw ? "Match drawn" : opp.name + " won";
      const amt = $("resultAmt");
      amt.textContent = "+" + xpGain + " XP";
      amt.className = "result-amt num " + (won || draw ? "win" : "lose");
      $("resultText").textContent = scoreText + " · XP +" + xpGain;
      $("resultOverlay").classList.add("show");
      blip(won ? 990 : 240, 0.3, won ? "sine" : "triangle");
    }"""
    html = replace_once(html, old_result, new_result, "showResult XP only")

    # ---- 11. Quit: no fee ----
    html = replace_once(
        html,
        """        addHistory(g === "ludo" ? "Ludo" : "Carrom", (g === "ludo" ? L.opp : C.opp).name, -ENTRY, "Left the match");
        renderProfile(); showView("home");
        toast("ম্যাচ ছেড়ে দিয়েছো — এন্ট্রি ফি কাটা গেছে");""",
        """        addHistory(g === "ludo" ? "Ludo" : "Carrom", (g === "ludo" ? L.opp : C.opp).name, 0, "Left the match");
        renderProfile(); showView("home");
        toast("ম্যাচ ছেড়ে দিয়েছো");""",
        "quit no fee",
    )

    # ---- 12. Welcome sync: server XP scale (200 per level) ----
    html = replace_once(
        html,
        """          wn.textContent = S.profile.name;
          document.getElementById("welcomeLevel").textContent = levelOf(S.xp);
          document.getElementById("welcomeXpFill").style.width = (S.xp % 100) + "%";""",
        """          wn.textContent = S.profile.name;
          document.getElementById("welcomeLevel").textContent = S.level || levelOf(S.xp);
          var _into = (typeof S.xpInto === "number") ? S.xpInto : (S.xp % 200);
          document.getElementById("welcomeXpFill").style.width = ((_into / (S.xpNext || 200)) * 100) + "%";""",
        "welcome sync XP scale",
    )

    # ---- 13. HTML text: free entry + XP ----
    html = replace_all(
        html,
        '<div class="fee"><span class="coin-ic">C</span> Entry 20 · Winner gets 40</div>',
        '<div class="fee"><span class="coin-ic">C</span> Entry ফ্রি · Winner gets +30 XP</div>',
        "game card fee lines",
        expect=2,
    )
    html = replace_once(
        html,
        "<p>Entry <b>20</b> coins · Winner gets <b>40</b></p>",
        "<p>Entry ফ্রি · জিতলে <b>+30 XP</b></p>",
        "matchmaking found text",
    )
    html = replace_once(
        html,
        "<p>সব কয়েন ভার্চুয়াল — শুধু খেলার জন্য, কোনো আসল টাকার লেনদেন নেই। ম্যাচের এন্ট্রি ২০ কয়েন, জিতলে ৪০ কয়েন পাবে।</p>",
        "<p>সব কয়েন ভার্চুয়াল — শুধু খেলার জন্য, কোনো আসল টাকার লেনদেন নেই। ম্যাচ খেলতে কোনো এন্ট্রি লাগে না — জিতলে +30 XP, হারলে +12 XP পাবে।</p>",
        "help coins text",
    )

    # ---- 14. Rewards view: My Topup Requests list ----
    html = replace_once(
        html,
        """          <p class="topup-note">সব কয়েন সম্পূর্ণ ভার্চুয়াল — শুধু এই গেমের ভেতরে খেলার জন্য।</p>
        </div>
      </section>""",
        """          <p class="topup-note">সব কয়েন সম্পূর্ণ ভার্চুয়াল — শুধু এই গেমের ভেতরে খেলার জন্য।</p>
        </div>

        <div class="sec-label">তোমার Topup Request</div>
        <div id="myTopupList"></div>
      </section>""",
        "my topup list in rewards view",
    )

    # ---- 15. bKash overlay HTML (insert before the toast div) ----
    html = replace_once(
        html,
        '    <div class="toast" id="toast"></div>',
        bkash.rstrip("\n") + '\n\n    <div class="toast" id="toast"></div>',
        "bkash overlay HTML",
    )

    # ---- 15b. Nagad overlay: real receiver number, no DEMO tag ----
    html = replace_once(
        html,
        """        <div class="nagad-num-box">
          <div>
            <span>Nagad নম্বর (Send Money করো)</span>
            <b class="num">018*******</b>
          </div>
          <span class="demo-tag">DEMO</span>
        </div>""",
        """        <div class="nagad-num-box" id="nagadNumBox">
          <div>
            <span>Nagad নম্বর (Send Money করো)</span>
            <b class="num" id="nagadRecvNum">লোড হচ্ছে…</b>
          </div>
        </div>
        <p id="nagadRecvNote" style="display:none; margin:10px 0 0; font-size:.9rem; line-height:1.5; color:var(--ink-soft);">এই নম্বর এখনো সেট করা হয়নি — অ্যাডমিনকে জানাও।</p>""",
        "nagad overlay receiver number",
    )
    # Nagad footnote: drop the "demo number" sentence (same wording as the
    # bKash fragment; it occurs once in the v11 source).
    html = replace_once(
        html,
        """        <p style="margin:12px 0 0; font-size:.82rem; color:var(--ink-faint);">Submit করলেই কয়েন যোগ হবে না — যাচাইয়ের পর Admin Panel থেকে manual ভাবে কয়েন দেওয়া হবে। উপরের নম্বরটা আপাতত demo।</p>""",
        """        <p style="margin:12px 0 0; font-size:.82rem; color:var(--ink-faint);">Submit করলেই কয়েন যোগ হবে না — অ্যাডমিন যাচাই করে কয়েন যোগ করবেন।</p>""",
        "nagad overlay footnote",
    )
    # The .demo-tag CSS rule is now unused (both tags are gone).
    html = replace_once(
        html,
        """      .nagad-num-box .demo-tag { flex: none; font-family: "Archivo", sans-serif; font-size: .62rem; font-weight: 800; letter-spacing: .1em; background: #ee4023; color: #fff; border-radius: 999px; padding: 4px 9px; }
""",
        "",
        "demo-tag CSS",
    )
    # ---- 15c. Load the real receiver numbers when a topup popup opens ----
    html = replace_once(
        html,
        """    function openNagadPopup(amt) {
      nagadAmount = amt;""",
        """    function openNagadPopup(amt) {
      nagadAmount = amt;
      loadReceiverNumbers();""",
        "openNagadPopup loads settings",
    )

    # ---- 16. Forgot password: REMOVE the demo code box entirely ----
    m = re.search(r' *<div class="demo-code-box">.*?</div>\n', html, flags=re.DOTALL)
    if not m:
        print("FAIL: demo-code-box div not found")
        sys.exit(1)
    html = html[: m.start()] + html[m.end():]
    # ... and its now-unused CSS rules
    html = replace_once(
        html,
        """      .demo-code-box {
        background: var(--gold-soft); border: 1.5px dashed var(--gold); border-radius: 14px;
        padding: 12px 14px; margin-bottom: 16px; font-size: .9rem; line-height: 1.55; color: var(--ink-soft);
      }
      .demo-code-box b {
        display: block; font-family: "Archivo", sans-serif; font-size: 1.45rem; font-weight: 800;
        letter-spacing: .28em; color: var(--gold); margin-top: 2px;
      }
""",
        "",
        "demo-code-box CSS",
    )

    # ---- 17. Replace the auth + withdraw script blocks wholesale ----
    def splice_script(text, start_marker, new_block, label):
        start = text.find(start_marker)
        if start == -1:
            print(f"FAIL: {label}: start marker not found")
            sys.exit(1)
        # back up to the opening <script> line
        script_open = text.rfind("    <script>", 0, start)
        if script_open == -1:
            print(f"FAIL: {label}: <script> open not found")
            sys.exit(1)
        script_close = text.find("    </script>", start)
        if script_close == -1:
            print(f"FAIL: {label}: </script> close not found")
            sys.exit(1)
        end = script_close + len("    </script>")
        return text[:script_open] + new_block.rstrip("\n") + text[end:]

    html = splice_script(
        html,
        "AUTH — Login / Create account",
        auth_new,
        "auth script splice",
    )
    html = splice_script(
        html,
        "WITHDRAW — 3 steps:",
        wd_new,
        "withdraw script splice",
    )

    OUT.write_text(html, encoding="utf-8")
    print(f"OK: wrote {OUT} ({len(html)} chars)")


if __name__ == "__main__":
    main()

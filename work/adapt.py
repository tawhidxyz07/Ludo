#!/usr/bin/env python3
"""Adapt the user's v11 single-file game (work/v11-original.html) into the
server-backed player UI (public/index.html).

What changes (everything else stays byte-identical to v11):
  * Insert the LC_API bridge script before the first script block.
  * Script 1 (core): server state (coins/XP/level from the server profile),
    XP bar uses server xpIntoLevel/xpForNextLevel, renderHistory gains a
    server coin-ledger section + renderMyTopups + a server match-history
    section, edit profile saves to the server, topup bKash/Nagad both
    submit to the server (new bKash send-money popup), matches have an
    entry fee (20–5000 coins, picked before matchmaking, deducted by
    startMatch and settled by recordMatch on the server: win → 2x entry,
    draw → entry refunded, loss → entry lost; win +30 XP, loss/draw
    +12 XP), result overlay shows the coin delta, quitting forfeits
    the match (settled as a loss).
  * Script 4 (auth) and script 5 (withdraw) are replaced wholesale with
    the server-wired versions in work/auth-server.html and
    work/withdraw-server.html.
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
  * Ludo is removed entirely — the app is Carrom-only. The Ludo home
    card, the Ludo help section, the Ludo game view + canvas + engine,
    the dice CSS and every visible "Ludo" label are gone. The server
    still accepts recordMatch for both games (API compatibility), but
    the UI only ever plays Carrom.
  * The Carrom bot is a single advanced bot (no difficulty setting):
    it evaluates every coin × pocket (direct + 1-cushion bank) by value,
    make probability, foul risk and collateral, aims with the real cut
    angle, and misses only when a hard shot's execution error beats it.
    No scripted outcomes — a skilled player can win.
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


def remove_span(text, start, end, label):
    """Delete the span from the (unique) start marker up to — but not
    including — the first end marker after it. Used for whole blocks
    (a game card, a help section, a game view, a CSS block)."""
    n = text.count(start)
    if n != 1:
        print(f"FAIL: {label}: start marker expected exactly 1, found {n}")
        sys.exit(1)
    i = text.find(start)
    j = text.find(end, i + len(start))
    if j == -1:
        print(f"FAIL: {label}: end marker not found")
        sys.exit(1)
    return text[:i] + text[j:]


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
      ledger: [],
      matchId: null,
      entry: 0,
      matches: [],""",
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
      /* Coin ledger from the server (topups / withdraws / referral / manual / match) */
      const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস", match: "ম্যাচ" };
      if (S.ledger && S.ledger.length) {
        html += '<div class="sec-label" style="margin-top:18px;">কয়েন হিস্ট্রি</div>';
        html += S.ledger.map(r =>
          '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🪙</div>' +
          '<div class="ht"><b>' + (KIND_BN[r.kind] || r.kind) + '</b><span>' + escHtml(r.note || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +
          '<div class="delta ' + (r.delta >= 0 ? "win" : "lose") + '">' + (r.delta >= 0 ? "+" : "") + r.delta + '</div></div>'
        ).join("");
      }
      /* Match history from the server (entry fee + result) */
      if (S.matches && S.matches.length) {
        html += '<div class="sec-label" style="margin-top:18px;">ম্যাচ হিস্ট্রি</div>';
        var RES_BN = { win: "জয়", loss: "হার", draw: "ড্র" };
        html += S.matches.map(function (m) {
          var res = m.status === "pending" ? "চলছে" : (RES_BN[m.result] || m.result || "");
          var delta = m.status === "pending" ? 0 : m.result === "win" ? m.entry : m.result === "loss" ? -m.entry : 0;
          return '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🎯</div>' +
            '<div class="ht"><b>Carrom · Entry ' + m.entry + '</b><span>' + res + ' · ' + fmtWhen(m.createdAt) + '</span></div>' +
            '<div class="delta ' + (delta >= 0 ? "win" : "lose") + '">' + (delta > 0 ? "+" : "") + delta + '</div></div>';
        }).join("");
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

    # ---- 18. Remove Ludo entirely — the app is Carrom-only ----
    # Runs LAST so every pattern below matches the already-adapted text
    # (e.g. the Ludo card's fee line already reads "Entry ফ্রি").
    # Title + auth brand.
    html = replace_once(
        html,
        "<title>Ludo &amp; Carrom — Full HTML File</title>",
        "<title>Carrom — Full HTML File</title>",
        "title Carrom-only",
    )
    html = replace_once(
        html,
        "<h1>Ludo &amp; Carrom</h1>",
        "<h1>Carrom</h1>",
        "auth brand Carrom-only",
    )
    html = replace_once(
        html,
        '<div class="auth-mark" aria-hidden="true">🎲</div>',
        '<div class="auth-mark" aria-hidden="true">🎯</div>',
        "auth mark dice -> target",
    )
    # Welcome line.
    html = replace_once(
        html,
        "আজ কোনটা খেলবে — Ludo নাকি Carrom?",
        "আজ Carrom খেলবে?",
        "welcome line Carrom-only",
    )
    # CSS: Ludo card rules + Ludo canvas rules (both colour schemes).
    html = replace_once(
        html,
        "      .game-card.ludo { background: linear-gradient(135deg, #7a1f16 0%, #b3372a 52%, #8f4a12 130%); }\n",
        "",
        "ludo card CSS (light)",
    )
    html = replace_once(
        html,
        "      .game-card.ludo { background: linear-gradient(130deg, #6d150d 0%, #b3372a 46%, #d95f33 105%); }\n",
        "",
        "ludo card CSS (dark)",
    )
    html = replace_once(
        html,
        "      #ludoCanvas { background: #fdfdf8; box-shadow: var(--shadow); }\n",
        "",
        "ludoCanvas CSS",
    )
    html = replace_once(
        html,
        "      #ludoCanvas, #carromCanvas { box-shadow: 0 18px 38px rgba(16,42,28,.30); outline: 1.5px solid rgba(0,0,0,.08); }",
        "      #carromCanvas { box-shadow: 0 18px 38px rgba(16,42,28,.30); outline: 1.5px solid rgba(0,0,0,.08); }",
        "shared canvas CSS",
    )
    # CSS: dice block (light scheme) up to the power-wrap rule, and the
    # dice overrides in the dark scheme up to the power-track rule.
    html = remove_span(
        html,
        "      .dice-zone { display: flex;",
        "      .power-wrap { margin: 10px 2px 2px; display: none; }",
        "dice CSS (light)",
    )
    html = remove_span(
        html,
        "      .dice {\n        border-radius: 18px; border-width: 2.5px;",
        "      .power-track { height: 14px; }",
        "dice CSS (dark)",
    )
    # Home: the whole Ludo game card (up to the Carrom card).
    html = remove_span(
        html,
        '        <div class="game-card ludo">',
        '        <div class="game-card carrom">',
        "ludo home card",
    )
    # Help: the whole Ludo how-to section (up to the Carrom section).
    html = remove_span(
        html,
        '        <div class="help-sec">\n          <h3>🎲 Ludo',
        '        <div class="help-sec">\n          <h3>🎯 Carrom',
        "ludo help section",
    )
    # The whole Ludo game view (up to the Carrom game view).
    html = remove_span(
        html,
        "      <!-- LUDO GAME -->",
        "      <!-- CARROM GAME -->",
        "ludo game view",
    )
    # Matchmaking: always start Carrom (the Ludo branch is gone).
    html = replace_once(
        html,
        '      if (mmGame === "ludo") startLudo(mmOpp); else startCarrom(mmOpp);',
        "      startCarrom(mmOpp);",
        "mmStart Carrom-only",
    )
    # Result + quit: history is always Carrom now (the server still
    # accepts recordMatch for "ludo" from old clients, but this UI
    # never sends it — see README).
    html = replace_once(
        html,
        '      addHistory(game === "ludo" ? "Ludo" : "Carrom", opp.name, xpGain, scoreText);',
        '      addHistory("Carrom", opp.name, xpGain, scoreText);',
        "showResult history Carrom",
    )
    html = replace_once(
        html,
        """        if (g === "ludo") stopLudo(); else stopCarrom();
        S.inGame = null;
        addHistory(g === "ludo" ? "Ludo" : "Carrom", (g === "ludo" ? L.opp : C.opp).name, 0, "Left the match");""",
        """        stopCarrom();
        S.inGame = null;
        addHistory("Carrom", C.opp.name, 0, "Left the match");""",
        "quit handler Carrom-only",
    )
    # renderHistory (adapted version): always the Carrom icon/label.
    html = replace_once(
        html,
        """          '<div class="hist-item"><div class="hg" style="background:' + (h.game === "Ludo" ? "var(--red-soft)" : "var(--gold-soft)") + '">' + (h.game === "Ludo" ? "🎲" : "🎯") + '</div>' +
          '<div class="ht"><b>' + h.game + ' vs ' + h.opp + '</b><span>' + h.when + ' · ' + h.score + '</span></div>' +""",
        """          '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🎯</div>' +
          '<div class="ht"><b>Carrom vs ' + h.opp + '</b><span>' + h.when + ' · ' + h.score + '</span></div>' +""",
        "renderHistory Carrom-only",
    )
    # The whole Ludo engine: from the LUDO banner comment to the close
    # of the core script block (the next <script> opens the Carrom one).
    # Covers TRACK/SAFE/LUDO_*, L state, start/stopLudo, drawLudo, dice
    # rolling, bot moves, endLudoGame and roundRect (Ludo-only: its only
    # use is inside drawLudo). scoreboardHTML stays — Carrom uses it too.
    m = re.search(r"    /\* =+\n       LUDO\n    =+ \*/", html)
    if not m:
        print("FAIL: ludo engine: LUDO banner comment not found")
        sys.exit(1)
    j = html.find("    </script>", m.end())
    if j == -1:
        print("FAIL: ludo engine: </script> close not found")
        sys.exit(1)
    html = html[: m.start()] + html[j:]
    # Nothing with "ludo" may survive in the player UI.
    if "ludo" in html.lower():
        print("FAIL: ludo removal: 'ludo' still present after step 18")
        for i, line in enumerate(html.split("\n"), 1):
            if "ludo" in line.lower():
                print(f"  line {i}: {line.strip()[:120]}")
        sys.exit(1)

    # ---- 19. Entry-fee Carrom matches ----
    # Every match now costs an entry (20–5000 coins), picked BEFORE
    # matchmaking. The entry is deducted server-side by startMatch when
    # the match starts; recordMatch settles it (win → 2x entry, draw →
    # entry refunded, loss → entry lost). The client never decides coins.
    # CSS for the entry picker.
    html = replace_once(
        html,
        '      .sheet p { color: var(--ink-soft); margin: 0 0 14px; line-height: 1.55; }',
        """      .sheet p { color: var(--ink-soft); margin: 0 0 14px; line-height: 1.55; }
      .entry-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 6px 0 14px; }
      .entry-opt { min-height: 46px; font-family: "Archivo", sans-serif; font-weight: 800; font-size: 1.02rem; border-radius: 12px; border: 1.5px solid var(--line); background: var(--surface-2); color: var(--ink); cursor: pointer; }
      .entry-opt.sel { background: var(--green); border-color: var(--green); color: #fff; }
      .entry-opt:disabled { opacity: .38; cursor: not-allowed; }
      .entry-balance { font-size: .95rem; color: var(--ink-soft); margin-bottom: 4px; }
      .entry-balance b { color: var(--ink); }""",
        "entry picker CSS",
    )
    # Game card fee line.
    html = replace_once(
        html,
        '<div class="fee"><span class="coin-ic">C</span> Entry ফ্রি · Winner gets +30 XP</div>',
        '<div class="fee"><span class="coin-ic">C</span> Entry 20–5000 · জিতলে দ্বিগুণ কয়েন</div>',
        "game card entry fee line",
    )
    # Entry picker overlay HTML (before the matchmaking overlay).
    entry_overlay = """    <!-- Entry picker overlay -->
    <div class="overlay" id="entryOverlay">
      <div class="sheet">
        <h3>Entry বাছো</h3>
        <p class="entry-balance">তোমার ব্যালেন্স: <b class="num" id="entryBalance">0</b> কয়েন</p>
        <p>জিতলে এন্ট্রির দ্বিগুণ কয়েন পাবে — ড্র হলে এন্ট্রি ফেরত।</p>
        <div class="entry-grid" id="entryGrid">
          <button type="button" class="entry-opt" data-entry="20">20</button>
          <button type="button" class="entry-opt" data-entry="40">40</button>
          <button type="button" class="entry-opt" data-entry="100">100</button>
          <button type="button" class="entry-opt" data-entry="200">200</button>
          <button type="button" class="entry-opt" data-entry="500">500</button>
          <button type="button" class="entry-opt" data-entry="1000">1000</button>
          <button type="button" class="entry-opt" data-entry="5000">5000</button>
        </div>
        <p id="entryLowNote" style="display:none; color:var(--red);">কয়েন কম! Add coins থেকে টপআপ করো 🪙</p>
        <button class="btn btn-ghost btn-block" id="entryCancel">Cancel</button>
      </div>
    </div>

"""
    html = replace_once(
        html,
        "    <!-- Matchmaking overlay -->",
        entry_overlay + "    <!-- Matchmaking overlay -->",
        "entry picker overlay HTML",
    )
    # Matchmaking "found" line becomes dynamic (entry amount).
    html = replace_once(
        html,
        '          <p>Entry ফ্রি · জিতলে <b>+30 XP</b></p>',
        '          <p id="mmEntryLine">Entry —</p>',
        "mmFound entry line",
    )
    # Help coins paragraph: entry rules.
    html = replace_once(
        html,
        "<p>সব কয়েন ভার্চুয়াল — শুধু খেলার জন্য, কোনো আসল টাকার লেনদেন নেই। ম্যাচ খেলতে কোনো এন্ট্রি লাগে না — জিতলে +30 XP, হারলে +12 XP পাবে।</p>",
        "<p>ম্যাচ খেলতে এন্ট্রি লাগে — 20, 40, 100, 200, 500, 1000 বা 5000 কয়েন। জিতলে এন্ট্রির দ্বিগুণ কয়েন পাবে (নিজের এন্ট্রি ফেরত + সমান লাভ), ড্র হলে এন্ট্রি ফেরত পাবে। জিতলে +30 XP, হারলে/ড্র হলে +12 XP।</p>",
        "help entry rules",
    )
    # Matchmaking JS: entry picker first, startMatch on "Start match".
    old_mm = """    /* ================= Matchmaking ================= */
    /* Matches are free now — no entry fee, no coin prize. XP only:
       win +30 XP, loss +12 XP (recordMatch on the server). */
    let mmGame = null, mmOpp = null, mmTimer = null;
    document.querySelectorAll("[data-find]").forEach(b =>
      b.addEventListener("click", () => startMatchmaking(b.dataset.find)));
    function startMatchmaking(game) {
      mmGame = game; mmOpp = pickOpponent();
      $("mmSearching").style.display = "block"; $("mmFound").style.display = "none";
      $("mmOverlay").classList.add("show");
      mmTimer = setTimeout(() => {
        $("mmSearching").style.display = "none"; $("mmFound").style.display = "block";
        $("mmMeAvatar").innerHTML = avatarHTML(S.profile, 64, false);
        $("mmMeName").textContent = S.profile.name;
        $("mmMeMeta").textContent = S.profile.flag + " · Level " + levelOf(S.xp);
        $("mmOppAvatar").innerHTML = avatarHTML(mmOpp, 64, false);
        $("mmOppName").textContent = mmOpp.name;
        $("mmOppMeta").textContent = mmOpp.flag + " · Level " + mmOpp.level;
        blip(760, 0.15);
      }, 1700);
    }
    function cancelMM() { clearTimeout(mmTimer); $("mmOverlay").classList.remove("show"); }
    $("mmCancel").addEventListener("click", cancelMM);
    $("mmCancel2").addEventListener("click", cancelMM);
    $("mmStart").addEventListener("click", () => {
      $("mmOverlay").classList.remove("show");
      startCarrom(mmOpp);
    });"""
    new_mm = """    /* ================= Matchmaking (entry-fee Carrom) ================= */
    /* Every match has an entry fee (20–5000 coins). The entry is
       deducted server-side by startMatch when the match starts;
       recordMatch settles it: win → 2x entry back, draw → entry
       refunded, loss → entry stays lost. XP: win +30, loss/draw +12. */
    const ENTRY_OPTIONS = [20, 40, 100, 200, 500, 1000, 5000];
    let mmGame = null, mmOpp = null, mmTimer = null;
    document.querySelectorAll("[data-find]").forEach(b =>
      b.addEventListener("click", () => openEntryPicker(b.dataset.find)));
    function openEntryPicker(game) {
      mmGame = game;
      const token = window.LC_API.getToken();
      if (!token) { toast("আগে লগইন করো"); return; }
      /* Fresh balance so an option you can't afford is disabled. */
      if (typeof refreshMe === "function") refreshMe().then(function () { renderEntryPicker(); }).catch(function () { renderEntryPicker(); });
      renderEntryPicker();
      $("entryOverlay").classList.add("show");
    }
    function renderEntryPicker() {
      $("entryBalance").textContent = S.coins;
      document.querySelectorAll("#entryGrid .entry-opt").forEach(function (b) {
        var amt = parseInt(b.dataset.entry, 10);
        b.disabled = S.coins < amt;
        b.classList.toggle("sel", S.entry === amt);
      });
      $("entryLowNote").style.display = S.coins < 20 ? "block" : "none";
    }
    document.querySelectorAll("#entryGrid .entry-opt").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.disabled) return;
        S.entry = parseInt(b.dataset.entry, 10);
        renderEntryPicker();
        $("entryOverlay").classList.remove("show");
        startMatchmaking(mmGame);
      });
    });
    $("entryCancel").addEventListener("click", () => {
      $("entryOverlay").classList.remove("show");
    });
    function startMatchmaking(game) {
      mmGame = game; mmOpp = pickOpponent();
      $("mmSearching").style.display = "block"; $("mmFound").style.display = "none";
      $("mmOverlay").classList.add("show");
      mmTimer = setTimeout(() => {
        $("mmSearching").style.display = "none"; $("mmFound").style.display = "block";
        $("mmMeAvatar").innerHTML = avatarHTML(S.profile, 64, false);
        $("mmMeName").textContent = S.profile.name;
        $("mmMeMeta").textContent = S.profile.flag + " · Level " + levelOf(S.xp);
        $("mmOppAvatar").innerHTML = avatarHTML(mmOpp, 64, false);
        $("mmOppName").textContent = mmOpp.name;
        $("mmOppMeta").textContent = mmOpp.flag + " · Level " + mmOpp.level;
        $("mmEntryLine").textContent = "Entry " + S.entry + " · জিতলে +" + (S.entry * 2) + " কয়েন";
        blip(760, 0.15);
      }, 1700);
    }
    function cancelMM() { clearTimeout(mmTimer); $("mmOverlay").classList.remove("show"); }
    $("mmCancel").addEventListener("click", cancelMM);
    $("mmCancel2").addEventListener("click", cancelMM);
    $("mmStart").addEventListener("click", () => {
      const token = window.LC_API.getToken();
      if (!token) { toast("আগে লগইন করো"); return; }
      $("mmStart").disabled = true;
      /* The server deducts the entry and opens the match. Never trust
         the client-side balance — the server is the source of truth. */
      window.LC_API.call("startMatch", { token: token, entry: S.entry })
        .then(function (d) {
          $("mmStart").disabled = false;
          S.matchId = d.matchId; S.entry = d.entry; S.coins = d.balance;
          renderProfile();
          $("mmOverlay").classList.remove("show");
          startCarrom(mmOpp);
        })
        .catch(function (e) {
          $("mmStart").disabled = false;
          $("mmOverlay").classList.remove("show");
          toast(e.message);
          if (typeof refreshMe === "function") refreshMe().catch(function () {});
        });
    });"""
    html = replace_once(html, old_mm, new_mm, "matchmaking entry fees")
    # showResult: settle the server match, show the COIN delta.
    old_result = """    function showResult(game, opp, won, draw, scoreText) {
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
      addHistory("Carrom", opp.name, xpGain, scoreText);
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
    new_result = """    function showResult(game, opp, won, draw, scoreText) {
      lastGame = game; lastOpp = opp;
      /* Entry-fee settlement is server-side: win → 2x entry back,
         draw → entry refunded, loss → entry stays lost. XP: win +30,
         loss/draw +12. The result overlay shows the COIN delta. */
      const result = won ? "win" : draw ? "draw" : "loss";
      const xpGain = won ? 30 : 12;
      const entry = S.entry || 0;
      /* settle = coins the server credits back now; netDelta = what this
         match cost/won overall (the entry was already deducted). */
      const settle = won ? entry * 2 : draw ? entry : 0;
      const netDelta = won ? entry : draw ? 0 : -entry;
      S.xp += xpGain;
      if (entry > 0) S.coins += settle; /* optimistic; the server reply corrects it */
      const token = window.LC_API.getToken();
      if (token && S.matchId) {
        window.LC_API.call("recordMatch", { token: token, game: game, won: won, matchId: S.matchId, result: result })
          .then(function (d) { S.xp = d.xp; S.level = d.level; if (typeof d.coins === "number") S.coins = d.coins; renderProfile(); refreshActivity(); })
          .catch(function () { /* coins/XP stay as counted locally */ });
      } else if (token) {
        /* No server match — XP only (should not happen with entry fees). */
        window.LC_API.call("recordMatch", { token: token, game: game, won: won })
          .then(function (d) { S.xp = d.xp; S.level = d.level; renderProfile(); })
          .catch(function () { /* XP stays as counted locally */ });
      }
      S.matchId = null; S.entry = 0;
      addHistory("Carrom", opp.name, netDelta, scoreText);
      renderProfile();
      $("resultEmoji").textContent = won ? "🏆" : draw ? "🤝" : "😔";
      $("resultTitle").textContent = won ? "You won!" : draw ? "Match drawn" : opp.name + " won";
      const amt = $("resultAmt");
      amt.textContent = netDelta > 0 ? "+" + netDelta + " কয়েন" : netDelta < 0 ? "−" + (-netDelta) + " কয়েন" : "এন্ট্রি ফেরত";
      amt.className = "result-amt num " + (won || draw ? "win" : "lose");
      $("resultText").textContent = scoreText + " · XP +" + xpGain + (entry > 0 ? " · Entry " + entry : "");
      $("resultOverlay").classList.add("show");
      blip(won ? 990 : 240, 0.3, won ? "sine" : "triangle");
    }"""
    html = replace_once(html, old_result, new_result, "showResult entry settlement")
    # "Play again" goes back through the entry picker.
    html = replace_once(
        html,
        """    $("resultAgain").addEventListener("click", () => {
      $("resultOverlay").classList.remove("show"); S.inGame = null;
      startMatchmaking(lastGame);
    });""",
        """    $("resultAgain").addEventListener("click", () => {
      $("resultOverlay").classList.remove("show"); S.inGame = null;
      openEntryPicker(lastGame);
    });""",
        "resultAgain entry picker",
    )
    # Quit forfeits the match: entry stays lost, server settles a loss.
    old_quit = """    document.querySelectorAll("[data-quit]").forEach(b =>
      b.addEventListener("click", () => {
        const g = b.dataset.quit;
        stopCarrom();
        S.inGame = null;
        addHistory("Carrom", C.opp.name, 0, "Left the match");
        renderProfile(); showView("home");
        toast("ম্যাচ ছেড়ে দিয়েছো");
      }));"""
    new_quit = """    document.querySelectorAll("[data-quit]").forEach(b =>
      b.addEventListener("click", () => {
        const g = b.dataset.quit;
        /* Quitting forfeits the match: the entry stays lost and the
           server match is settled as a loss (+12 XP). */
        const entry = S.entry || 0, matchId = S.matchId;
        const token = window.LC_API.getToken();
        if (token && matchId) {
          window.LC_API.call("recordMatch", { token: token, game: "carrom", won: false, matchId: matchId, result: "loss" })
            .then(function (d) { S.xp = d.xp; S.level = d.level; if (typeof d.coins === "number") S.coins = d.coins; renderProfile(); refreshActivity(); })
            .catch(function () { /* entry already deducted at start */ });
        }
        S.matchId = null; S.entry = 0;
        stopCarrom();
        S.inGame = null;
        addHistory("Carrom", C.opp.name, -entry, "Left the match");
        renderProfile(); showView("home");
        toast("ম্যাচ ছেড়ে দিয়েছো — এন্ট্রি হারালে");
      }));"""
    html = replace_once(html, old_quit, new_quit, "quit forfeits match")
    # Latent bug left by the Ludo removal: the Carrom script's Init block
    # still calls drawDiceFace(), which no longer exists (it throws a
    # ReferenceError on every page load, after renderProfile/renderHistory
    # have already run). Drop the dead call.
    html = replace_once(
        html,
        """    renderProfile();
    renderHistory();
    drawDiceFace(6);""",
        """    renderProfile();
    renderHistory();""",
        "drop dead drawDiceFace call",
    )

    # ---- 20. Advanced Carrom bot (single bot, no difficulty setting) ----
    # Replaces botCarromShot wholesale. The new bot evaluates every
    # pocketable coin × every pocket (direct + 1-cushion bank), scoring
    # each shot by value, make probability, foul risk and collateral,
    # then plays the best one with the real cut angle and power.
    # Execution error is Gaussian, scaled by the shot's difficulty —
    # hard shots miss sometimes, easy shots almost never. Nothing is
    # scripted: no forced wins/losses, no outcome control, and a
    # skilled player using the aim guide can beat it.
    bot_start = html.find("    function botCarromShot() {")
    if bot_start == -1:
        print("FAIL: step 20: old botCarromShot not found")
        sys.exit(1)
    bot_end = html.find("    /* ----- aiming controls ----- */", bot_start)
    if bot_end == -1:
        print("FAIL: step 20: aiming-controls marker not found")
        sys.exit(1)
    new_bot = """    /* ==== ADVANCED BOT (start) ====
       One advanced bot — no difficulty setting, no scripted outcomes.
       Every turn it evaluates every pocketable coin for every pocket
       (direct shots + 1-cushion banks), scoring each by value, make
       probability, foul risk and what it might gift the player, then
       plays the best shot with the real cut angle and power. Execution
       error is Gaussian with a spread that grows with the shot's
       difficulty — so the bot misses hard shots sometimes, exactly
       like a strong human. It never misses on purpose and never
       forces a result. */
    function botRandn() {
      var u = 0, v = 0;
      while (u === 0) u = Math.random();
      while (v === 0) v = Math.random();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }
    function botNormCdf(x) {
      var t = 1 / (1 + 0.2316419 * Math.abs(x));
      var d = 0.3989423 * Math.exp(-x * x / 2);
      var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
      return x > 0 ? 1 - p : p;
    }
    /* True if any active coin (except `ignore`) comes within `r` of the
       segment (x1,y1)-(x2,y2). Used for clear-path checks. */
    function botSegBlocked(x1, y1, x2, y2, r, ignore) {
      var dx = x2 - x1, dy = y2 - y1;
      var len2 = dx * dx + dy * dy || 1;
      for (var i = 0; i < C.coins.length; i++) {
        var c = C.coins[i];
        if (!c.active || c === ignore) continue;
        var t = ((c.x - x1) * dx + (c.y - y1) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        var px = x1 + dx * t, py = y1 + dy * t;
        if (Math.hypot(c.x - px, c.y - py) < r) return true;
      }
      return false;
    }
    /* Simulate the striker sliding with the page's own friction
       (0.988/step) and cushion bounce (0.82) from (x,y) with velocity
       (vx,vy). Returns the rest point, whether a pocket would swallow
       it, and the closest it ever comes to a pocket. */
    function botStrikerPath(x, y, vx, vy) {
      var pts = [[x, y]];
      var closest = Infinity, pocketed = false, steps = 0;
      while ((Math.abs(vx) > 0.06 || Math.abs(vy) > 0.06) && steps < 3000) {
        x += vx; y += vy; vx *= 0.988; vy *= 0.988;
        if (Math.abs(vx) < 0.05) vx = 0;
        if (Math.abs(vy) < 0.05) vy = 0;
        if (x < PLAY.l + STRIKER_R) { x = PLAY.l + STRIKER_R; vx = Math.abs(vx) * 0.82; }
        if (x > PLAY.r - STRIKER_R) { x = PLAY.r - STRIKER_R; vx = -Math.abs(vx) * 0.82; }
        if (y < PLAY.t + STRIKER_R) { y = PLAY.t + STRIKER_R; vy = Math.abs(vy) * 0.82; }
        if (y > PLAY.b - STRIKER_R) { y = PLAY.b - STRIKER_R; vy = -Math.abs(vy) * 0.82; }
        for (var i = 0; i < POCKETS.length; i++) {
          var d = Math.hypot(x - POCKETS[i][0], y - POCKETS[i][1]);
          if (d < closest) closest = d;
          if (d < POCKET_R + 4) pocketed = true;
        }
        if (pts.length < 60) pts.push([x, y]);
        steps++;
      }
      return { pts: pts, pocketed: pocketed, closest: closest, rest: [x, y] };
    }
    /* Baseline x for the striker so it travels to the ghost ball (gx,gy)
       and pushes the coin along (ux,uy). Returns the collinear spot when
       it lies on the baseline, otherwise the closest baseline spot (the
       shot becomes a cut). */
    function botStrikerX(gx, gy, ux, uy) {
      var baseY = BASE_Y.opp;
      if (Math.abs(uy) > 0.05) {
        var t = (gy - baseY) / uy;
        if (t > 0) {
          var sx = gx - t * ux;
          return Math.max(BASE_X[0], Math.min(BASE_X[1], sx));
        }
      }
      return Math.max(BASE_X[0], Math.min(BASE_X[1], gx));
    }
    /* Score one fully-specified shot. dirX/dirY is the striker's travel
       direction just before contact; aimX/aimY is where to point (the
       ghost ball, or its mirror for a bank). Returns null if the cut is
       physically impossible (> ~83° the striker would clip the coin). */
    function botScoreShot(o) {
      var coin = o.coin, pk = o.pocket;
      if (o.cut > 1.45) return null;
      /* Make probability: the pocket's angular width vs the coin's
         direction error, which grows with the execution error, the cut
         and the striker's travel distance. (POCKET_R + 4 is the real
         capture radius from the page's physics.) */
      var sigmaAim = 0.0022 + 0.016 * o.cut + 0.0000022 * o.d1;
      var sigmaCoin = (o.d1 * sigmaAim / (COIN_R + STRIKER_R)) * (1 + 0.5 * Math.sin(o.cut));
      var alpha = Math.asin(Math.min(1, (POCKET_R + 4) / o.d2));
      var pMake = 2 * botNormCdf(alpha / Math.max(0.001, sigmaCoin)) - 1;
      pMake = Math.max(0.02, Math.min(0.99, pMake));
      if (o.kind === "bank") pMake *= 0.55;
      /* Power: just enough for the coin to reach the pocket, with a
         margin. The coin leaves at ~1.2 * contact speed * cos(cut)
         (page impulse model: striker mass 2.2, coin 1, factor 1.92)
         and stops after ~83x its speed (friction 0.988/step), so it
         travels ~100 * contact speed * cos(cut). The striker itself
         loses exactly 0.012 * distance to friction on the way in
         (v_contact = v0 - 0.012 * d1). On a bank the cushion also
         eats the normal velocity component (x0.82), which is a
         multiplicative loss — so the release speed is solved from
         the required contact speed backwards through the cushion
         and both legs of the path. */
      var cosCut = Math.max(0.45, Math.cos(o.cut));
      var vc = (o.d2 * 1.15) / (100 * cosCut);
      var rawSpeed;
      if (o.kind === "bank") {
        rawSpeed = (vc + 0.012 * o.dAfter) / o.cushion + 0.012 * o.dBefore;
      } else {
        rawSpeed = vc + 0.012 * o.d1;
      }
      if (rawSpeed > 26) pMake *= 0.5;
      var speed = Math.min(26, Math.max(8, rawSpeed));
      /* Foul risk: the striker's velocity after contact (same impulse
         model: it keeps v_contact * (dir - 0.55 * cos(cut) * u)) —
         where does it end up? */
      var vContact = o.kind === "bank"
        ? Math.max(0, (speed - 0.012 * o.dBefore) * o.cushion - 0.012 * o.dAfter)
        : Math.max(0, speed - 0.012 * o.d1);
      var vx = vContact * (o.dirX - 0.55 * cosCut * o.ux);
      var vy = vContact * (o.dirY - 0.55 * cosCut * o.uy);
      var path = botStrikerPath(o.gx, o.gy, vx, vy);
      var foul = path.pocketed ? 1 : Math.max(0, Math.min(0.6, 1 - (path.closest - POCKET_R) / 60));
      /* Collateral: could this shot knock one of the player's coins
         into a pocket (they would score) — via the struck coin's path
         or the striker's follow-through? */
      var collateral = 0;
      var whites = C.coins.filter(function (c) { return c.active && c.type === "W"; });
      whites.forEach(function (w) {
        var nearPocket = POCKETS.some(function (p) { return Math.hypot(w.x - p[0], w.y - p[1]) < 170; });
        if (!nearPocket) return;
        /* struck coin's path to the pocket */
        var dx = pk[0] - coin.x, dy = pk[1] - coin.y, len2 = dx * dx + dy * dy || 1;
        var t = Math.max(0, Math.min(1, ((w.x - coin.x) * dx + (w.y - coin.y) * dy) / len2));
        if (Math.hypot(w.x - (coin.x + dx * t), w.y - (coin.y + dy * t)) < COIN_R * 2) collateral += 1;
        /* striker follow-through */
        for (var i = 0; i < path.pts.length; i++) {
          if (Math.hypot(w.x - path.pts[i][0], w.y - path.pts[i][1]) < STRIKER_R + COIN_R) { collateral += 0.7; break; }
        }
      });
      /* Game end: clearing the last black coin ends the game on score —
         good when ahead, bad when behind. */
      var myLeft = C.coins.filter(function (c) { return c.active && c.type === "B"; }).length;
      var endBonus = 0;
      if (coin.type === "B" && myLeft === 1) {
        endBonus = (C.score.opp + 10 > C.score.you) ? 8 : -8;
      }
      var value = (coin.type === "R" ? 13 : 10) + 4; /* +4: pocketing earns another turn */
      var ev = pMake * value - foul * 25 - collateral * 12 + endBonus;
      return {
        coin: coin, pocket: pk, sx: o.sx, gx: o.gx, gy: o.gy,
        aimX: o.aimX, aimY: o.aimY, cut: o.cut, d1: o.d1, d2: o.d2,
        sigma: sigmaAim, pMake: pMake, speed: speed, foul: foul,
        collateral: collateral, ev: ev, kind: o.kind,
        reason: (coin.type === "R" ? "red" : "black") + " → pocket (" + pk[0] + "," + pk[1] + "), " + o.kind + ", cut " + Math.round(o.cut * 57.3) + "°, P=" + pMake.toFixed(2) + ", foul=" + foul.toFixed(2) + ", EV=" + ev.toFixed(1)
      };
    }
    function botEvalDirect(coin, pk) {
      var ux = pk[0] - coin.x, uy = pk[1] - coin.y;
      var d2 = Math.hypot(ux, uy) || 1;
      ux /= d2; uy /= d2;
      var gx = coin.x - ux * (COIN_R + STRIKER_R);
      var gy = coin.y - uy * (COIN_R + STRIKER_R);
      if (botSegBlocked(coin.x, coin.y, pk[0], pk[1], COIN_R * 2 - 1, coin)) return null;
      /* Try the collinear spot plus a sweep across the baseline — the
         straightest line is sometimes blocked, and a cut from the other
         end of the baseline can be far better than a bank. */
      var sxs = [botStrikerX(gx, gy, ux, uy)];
      for (var sx = BASE_X[0]; sx <= BASE_X[1]; sx += 60) sxs.push(sx);
      var best = null;
      sxs.forEach(function (sx) {
        var dx = gx - sx, dy = gy - BASE_Y.opp;
        var d1 = Math.hypot(dx, dy) || 1;
        dx /= d1; dy /= d1;
        var cut = Math.acos(Math.max(-1, Math.min(1, dx * ux + dy * uy)));
        if (cut > 1.45) return;
        if (botSegBlocked(sx, BASE_Y.opp, gx, gy, COIN_R + STRIKER_R, coin)) return;
        var cand = botScoreShot({ coin: coin, pocket: pk, sx: sx, gx: gx, gy: gy, aimX: gx, aimY: gy, ux: ux, uy: uy, cut: cut, d1: d1, d2: d2, dirX: dx, dirY: dy, kind: "direct", dBefore: 0, dAfter: d1, cushion: 1 });
        if (cand && (!best || cand.ev > best.ev)) best = cand;
      });
      return best;
    }
    function botEvalBank(coin, pk) {
      var ux = pk[0] - coin.x, uy = pk[1] - coin.y;
      var d2 = Math.hypot(ux, uy) || 1;
      ux /= d2; uy /= d2;
      var gx = coin.x - ux * (COIN_R + STRIKER_R);
      var gy = coin.y - uy * (COIN_R + STRIKER_R);
      /* 1-cushion bank: reflect the ghost ball across the cushion and
         aim at the mirror — the striker bounces at the wall crossing.
         The cushion is NOT elastic: the physics scales only the
         normal velocity component by 0.82, so the striker comes off
         the cushion wider than a true mirror reflection. The mirror
         image is therefore pushed 1/0.82 farther from the wall — aim
         at that stretched image and the outgoing angle lands exactly
         on the ghost ball. */
      var walls = [
        { axis: "x", v: PLAY.l + STRIKER_R },
        { axis: "x", v: PLAY.r - STRIKER_R },
        { axis: "y", v: PLAY.t + STRIKER_R },
        { axis: "y", v: PLAY.b - STRIKER_R }
      ];
      var best = null;
      if (botSegBlocked(coin.x, coin.y, pk[0], pk[1], COIN_R * 2 - 1, coin)) return null;
      walls.forEach(function (w) {
        var rgx = w.axis === "x" ? w.v - (gx - w.v) / 0.82 : gx;
        var rgy = w.axis === "y" ? w.v - (gy - w.v) / 0.82 : gy;
        var sxs = [Math.max(BASE_X[0], Math.min(BASE_X[1], rgx))];
        for (var sx = BASE_X[0]; sx <= BASE_X[1]; sx += 60) sxs.push(sx);
        sxs.forEach(function (sx) {
          var dx = rgx - sx, dy = rgy - BASE_Y.opp;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
          var t;
          if (w.axis === "x") {
            if (Math.abs(dx) < 1e-6) return;
            t = (w.v - sx) / dx;
          } else {
            if (Math.abs(dy) < 1e-6) return;
            t = (w.v - BASE_Y.opp) / dy;
          }
          if (t <= 0.02 || t >= 0.98) return;
          var bx = sx + dx * t, by = BASE_Y.opp + dy * t;
          if (bx < PLAY.l + 10 || bx > PLAY.r - 10 || by < PLAY.t + 10 || by > PLAY.b - 10) return;
          if (botSegBlocked(sx, BASE_Y.opp, bx, by, COIN_R + STRIKER_R, coin)) return;
          if (botSegBlocked(bx, by, gx, gy, COIN_R + STRIKER_R, coin)) return;
          var ddx = gx - bx, ddy = gy - by;
          var dd = Math.hypot(ddx, ddy) || 1; ddx /= dd; ddy /= dd;
          var cut = Math.acos(Math.max(-1, Math.min(1, ddx * ux + ddy * uy)));
          if (cut > 1.45) return;
          var dBefore = Math.hypot(bx - sx, by - BASE_Y.opp);
          var d1 = dBefore + dd;
          /* Cushion loss: the bounce scales only the normal velocity
             component by 0.82, so the speed factor is
             sqrt(1 - 0.36 * cos^2(incidence)). */
          var cosIn = w.axis === "x" ? Math.abs((bx - sx) / dBefore) : Math.abs((by - BASE_Y.opp) / dBefore);
          var cushion = Math.sqrt(1 - 0.36 * cosIn * cosIn);
          var cand = botScoreShot({ coin: coin, pocket: pk, sx: sx, gx: gx, gy: gy, aimX: rgx, aimY: rgy, ux: ux, uy: uy, cut: cut, d1: d1, d2: d2, dirX: ddx, dirY: ddy, kind: "bank", dBefore: dBefore, dAfter: dd, cushion: cushion });
          if (cand && (!best || cand.ev > best.ev)) best = cand;
        });
      });
      return best;
    }
    function botBreakShot() {
      /* No good pocket: smash the central cluster to open the board. */
      var target = null, bestD = Infinity;
      C.coins.forEach(function (c) {
        if (!c.active || (c.type !== "B" && c.type !== "R")) return;
        var d = Math.hypot(c.x - CW / 2, c.y - CW / 2);
        if (d < bestD) { bestD = d; target = c; }
      });
      if (!target) return null;
      var pk = POCKETS[3];
      var ux = pk[0] - target.x, uy = pk[1] - target.y;
      var dd = Math.hypot(ux, uy) || 1; ux /= dd; uy /= dd;
      var gx = target.x - ux * (COIN_R + STRIKER_R);
      var gy = target.y - uy * (COIN_R + STRIKER_R);
      var sx = botStrikerX(gx, gy, ux, uy);
      return { coin: target, pocket: pk, sx: sx, gx: gx, gy: gy, aimX: gx, aimY: gy, cut: 0.5, d1: 300, d2: 300, sigma: 0.02, pMake: 0.15, speed: 26, foul: 0.2, collateral: 0, ev: 3, kind: "break", reason: "break shot at the central cluster" };
    }
    function botChooseShot() {
      var myCoins = C.coins.filter(function (c) { return c.active && (c.type === "B" || c.type === "R"); });
      if (!myCoins.length) return null;
      var cands = [];
      myCoins.forEach(function (coin) {
        POCKETS.forEach(function (pk) {
          var direct = botEvalDirect(coin, pk);
          if (direct) cands.push(direct);
          var bank = botEvalBank(coin, pk);
          if (bank) cands.push(bank);
        });
      });
      cands.sort(function (a, b) { return b.ev - a.ev; });
      var best = cands[0] || null;
      if (!best || best.ev < 4) {
        var brk = botBreakShot();
        if (brk && (!best || brk.ev > best.ev)) return brk;
      }
      return best;
    }
    function botCarromShot() {
      if (C.over || C.moving || S.inGame !== "carrom" || C.turn !== "opp") return;
      var pick = botChooseShot();
      if (!pick) { resolveCarromTurn(); return; }
      C.striker.x = pick.sx; C.striker.y = BASE_Y.opp;
      drawCarrom();
      setTimeout(function () {
        if (C.over || S.inGame !== "carrom") return;
        /* Execution error is Gaussian, scaled by the shot's difficulty —
           hard shots miss sometimes, easy shots almost never. Never a
           deliberate blunder, never a forced outcome. */
        var ang = Math.atan2(pick.aimY - C.striker.y, pick.aimX - C.striker.x) + botRandn() * pick.sigma;
        carromShoot(Math.cos(ang) * pick.speed, Math.sin(ang) * pick.speed);
      }, 650);
    }
    /* ==== ADVANCED BOT (end) ==== */
"""
    html = html[:bot_start] + new_bot + html[bot_end:]
    # ---- 21. Turnover progress (deposit + 100 rule) ----
    # Server: every approved topup adds (deposit + 100) to
    # turnover_target; every startMatch adds its entry to wagered;
    # withdraw is gated until wagered >= target. UI: progress box in
    # Profile + on the Withdraw screen; the Withdraw submit explains
    # the block while unmet.
    html = replace_once(
        html,
        "      matches: [],\n      sound: true,",
        "      matches: [],\n      turnoverTarget: null,\n      wagered: 0,\n      sound: true,",
        "S turnover state",
    )
    html = replace_once(
        html,
        "      .entry-balance b { color: var(--ink); }",
        """      .entry-balance b { color: var(--ink); }
      .turnover-box { margin-top: 12px; background: var(--green-soft); border-radius: 12px; padding: 10px 12px; text-align: left; }
      .turnover-row { display: flex; justify-content: space-between; align-items: center; font-weight: 700; }
      .turnover-note { margin-top: 6px; font-size: 12.5px; opacity: .8; }""",
        "turnover CSS",
    )
    html = replace_once(
        html,
        """            <div class="xp-row"><span>XP <span class="num" id="xpNow">0</span></span><span>Next level <span class="num" id="xpNext">100</span></span></div>""",
        """            <div class="xp-row"><span>XP <span class="num" id="xpNow">0</span></span><span>Next level <span class="num" id="xpNext">100</span></span></div>
            <div class="turnover-box" id="turnoverBox" style="display:none;">
              <div class="turnover-row"><span>🎯 Turnover</span><b class="num" id="turnoverText">0/700</b></div>
              <div class="xp-track"><div class="xp-fill" id="turnoverFill" style="width:0%"></div></div>
              <div class="turnover-note" id="turnoverNote"></div>
            </div>""",
        "profile turnover box",
    )
    html = replace_once(
        html,
        """      $("xpFill").style.width = (into / next * 100) + "%";
      $("xpNow").textContent = into;
      $("xpNext").textContent = next;
    }""",
        """      $("xpFill").style.width = (into / next * 100) + "%";
      $("xpNow").textContent = into;
      $("xpNext").textContent = next;
      /* Turnover progress (first-deposit rule): shown only while a
         target is set on the account. */
      var toBox = $("turnoverBox");
      if (toBox) {
        if (typeof S.turnoverTarget === "number" && S.turnoverTarget > 0) {
          toBox.style.display = "";
          var w = Math.min(S.wagered || 0, S.turnoverTarget);
          $("turnoverText").textContent = (S.wagered || 0) + "/" + S.turnoverTarget;
          $("turnoverFill").style.width = (w / S.turnoverTarget * 100) + "%";
          $("turnoverNote").textContent = (S.wagered || 0) >= S.turnoverTarget
            ? "Turnover sesh ✓ — ekhon withdraw korte parbe"
            : "Turnover " + (S.wagered || 0) + "/" + S.turnoverTarget + " — withdraw khulbe " + S.turnoverTarget + " bet khelle";
        } else {
          toBox.style.display = "none";
        }
      }
    }""",
        "renderProfile turnover",
    )
    html = replace_once(
        html,
        """        <div class="topup-balance">
          <span>তোমার বর্তমান ব্যালেন্স</span>
          <b><span class="coin-ic">C</span> <span class="num" id="wdBalance">500</span></b>
        </div>""",
        """        <div class="topup-balance">
          <span>তোমার বর্তমান ব্যালেন্স</span>
          <b><span class="coin-ic">C</span> <span class="num" id="wdBalance">500</span></b>
        </div>

        <div class="turnover-box" id="wdTurnoverBox" style="display:none;">
          <div class="turnover-row"><span>🎯 Turnover</span><b class="num" id="wdTurnoverText">0/700</b></div>
          <div class="xp-track"><div class="xp-fill" id="wdTurnoverFill" style="width:0%"></div></div>
          <div class="turnover-note" id="wdTurnoverNote"></div>
        </div>""",
        "withdraw turnover box",
    )
    html = replace_once(
        html,
        "          S.matchId = d.matchId; S.entry = d.entry; S.coins = d.balance;",
        "          S.matchId = d.matchId; S.entry = d.entry; S.coins = d.balance; if (typeof d.wagered === \"number\") S.wagered = d.wagered;",
        "mmStart wagered update",
    )
    # ---- 22. Remove the false "coins are fully virtual" notes ----
    # Real money now moves (topup + withdraw), so the v11 disclaimers
    # are wrong. The user circled the auth footer twice in his preview
    # screenshots. Remove all three lines, don't reword them.
    html = replace_once(
        html,
        '        <p class="auth-note">সব কয়েন সম্পূর্ণ ভার্চুয়াল — শুধু এই গেমের ভেতরে খেলার জন্য।</p>\n',
        "",
        "remove auth virtual-coins note",
    )
    html = replace_once(
        html,
        '          <p class="topup-note">সব কয়েন সম্পূর্ণ ভার্চুয়াল — শুধু এই গেমের ভেতরে খেলার জন্য।</p>\n',
        "",
        "remove topup virtual-coins note",
    )
    html = replace_once(
        html,
        '        <p style="margin:12px 0 0; font-size:.82rem; color:var(--ink-faint);">সব কয়েন সম্পূর্ণ ভার্চুয়াল — কোনো আসল টাকা বা পেমেন্ট তথ্য নেওয়া হয় না।</p>\n',
        "",
        "remove no-real-money note",
    )

    # ---- 23. No real identity in the UI: default name is Alex ----
    # The user said no "Tawhid" and no real identity anywhere in the
    # game — use Alex instead. These are the v11 file's hardcoded
    # default profile name, placeholders and card holder. A player's
    # own account name (typed at signup) still shows as they typed it.
    html = replace_once(
        html,
        '<div class="nm" id="topName">Tawhid</div>',
        '<div class="nm" id="topName">Alex</div>',
        "default top name Alex",
    )
    html = replace_once(
        html,
        '<div class="w-name" id="welcomeName">Tawhid</div>',
        '<div class="w-name" id="welcomeName">Alex</div>',
        "default welcome name Alex",
    )
    html = replace_once(
        html,
        '<h3 id="profileName">Tawhid</h3>',
        '<h3 id="profileName">Alex</h3>',
        "default profile name Alex",
    )
    html = replace_once(
        html,
        '<b id="wdCardName">Tawhid</b>',
        '<b id="wdCardName">Alex</b>',
        "default card holder Alex",
    )
    html = replace_once(
        html,
        'placeholder="যেমন: Tawhid"',
        'placeholder="যেমন: Alex"',
        "signup name placeholder Alex",
    )
    html = replace_once(
        html,
        'profile: { name: "Tawhid", flag: "🇧🇩", color: "#15924a", photo: null },',
        'profile: { name: "Alex", flag: "🇧🇩", color: "#15924a", photo: null },',
        "default profile object Alex",
    )

    # ---- 24. Carrom game-view polish ----
    # User: prettier/more professional board, Leave button on TOP,
    # remove extra text, smaller in-game profiles. Gameplay untouched:
    # same canvas size, PLAY bounds, pockets, coin setup and physics.
    # --- 24a. Leave button to the top + hint line gone ---
    html = replace_once(
        html,
        """      <section class="view game" id="view-carrom">
        <div class="scoreboard" id="carromScoreboard"></div>""",
        """      <section class="view game" id="view-carrom">
        <div class="game-topbar"><button class="btn btn-ghost btn-leave-top" data-quit="carrom">✕ Leave</button></div>
        <div class="scoreboard" id="carromScoreboard"></div>""",
        "leave button top bar",
    )
    html = replace_once(
        html,
        """        <p class="hint">স্ট্রাইকার বামে-ডানে টেনে জায়গা ঠিক করো · পেছনে টেনে ধরে ছেড়ে দিলে শট — পেছনের দিকসহ পুরো ৩৬০°</p>
        <div class="game-actions">
          <button class="btn btn-ghost" data-quit="carrom">Leave match</button>
        </div>
""",
        "",
        "remove hint + bottom leave button",
    )
    # --- 24b. Compact scoreboard CSS + topbar styles ---
    html = replace_once(
        html,
        """      .scoreboard { display: flex; align-items: stretch; gap: 8px; margin-bottom: 12px; }
      .sb-player {
        flex: 1; background: var(--surface); border: 2px solid var(--line); border-radius: 16px;
        padding: 10px 8px 12px; text-align: center; position: relative; transition: border-color .25s, box-shadow .25s;
      }
      .sb-player .avatar { margin: 2px auto 6px; }
      .sb-player .nm { font-weight: 700; font-size: .92rem; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sb-player .sc { font-family: "Archivo", sans-serif; font-weight: 800; font-size: 1.3rem; margin-top: 1px; }
      .sb-player .coin-dot { display: inline-flex; align-items: center; gap: 5px; font-size: .74rem; font-weight: 700; color: var(--ink-soft); }
      .cdot { width: 13px; height: 13px; border-radius: 50%; border: 1.5px solid rgba(0,0,0,.25); display: inline-block; }
      .sb-player .turn-tag {
        display: none; margin-top: 6px; font-size: .68rem; font-weight: 800; letter-spacing: .06em;
        font-family: "Archivo", sans-serif;
      }
      .sb-player.active { border-color: var(--green); box-shadow: 0 0 0 3px rgba(47,191,113,.25), 0 0 22px rgba(47,191,113,.35); }
      .sb-player.active .turn-tag { display: inline-block; color: var(--green); }
      .sb-vs { align-self: center; font-family: "Archivo", sans-serif; font-weight: 800; font-size: 1rem; color: var(--ink-faint); }""",
        """      .scoreboard { display: flex; align-items: stretch; gap: 6px; margin-bottom: 8px; }
      .sb-player {
        flex: 1; background: var(--surface); border: 2px solid var(--line); border-radius: 12px;
        padding: 6px 6px 7px; text-align: center; position: relative; transition: border-color .25s, box-shadow .25s;
      }
      .sb-player .avatar { margin: 1px auto 5px; }
      .sb-player .avatar .flag-badge { width: 16px; height: 16px; font-size: .62rem; }
      .sb-player .avatar .lvl-badge { font-size: .52rem; padding: 1px 5px; bottom: -6px; }
      .sb-player .avatar .online-dot { width: 9px; height: 9px; }
      .sb-player .nm { font-weight: 700; font-size: .8rem; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sb-player .sc { font-family: "Archivo", sans-serif; font-weight: 800; font-size: 1.05rem; margin-top: 1px; }
      .sb-player .coin-dot { display: inline-flex; align-items: center; gap: 5px; font-size: .74rem; font-weight: 700; color: var(--ink-soft); }
      .cdot { width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid rgba(0,0,0,.25); display: inline-block; }
      .sb-player .turn-tag {
        display: none; margin-top: 4px; font-size: .6rem; font-weight: 800; letter-spacing: .06em;
        font-family: "Archivo", sans-serif;
      }
      .sb-player.active { border-color: var(--green); box-shadow: 0 0 0 3px rgba(47,191,113,.25), 0 0 22px rgba(47,191,113,.35); }
      .sb-player.active .turn-tag { display: inline-block; color: var(--green); }
      .sb-vs { align-self: center; font-family: "Archivo", sans-serif; font-weight: 800; font-size: .85rem; color: var(--ink-faint); }""",
        "compact scoreboard css",
    )
    html = replace_once(
        html,
        """      .game-actions { display: flex; gap: 10px; margin-top: 12px; }
      .game-actions .btn { flex: 1; }""",
        """      .game-topbar { display: flex; justify-content: flex-end; margin-bottom: 8px; }
      .btn-leave-top { padding: 6px 14px; font-size: .8rem; font-weight: 700; border-radius: 999px; }""",
        "topbar css replaces game-actions css",
    )
    html = replace_once(
        html,
        '      #carromCanvas { box-shadow: 0 18px 38px rgba(16,42,28,.30); outline: 1.5px solid rgba(0,0,0,.08); }',
        '      #carromCanvas { box-shadow: 0 22px 46px rgba(16,42,28,.34), 0 4px 12px rgba(16,42,28,.18); outline: 1.5px solid rgba(0,0,0,.08); }',
        "deeper board shadow",
    )
    # --- 24c. Smaller avatars (54 -> 38) + drop the coin labels ---
    html = replace_once(
        html,
        "        avatarHTML(p, 54, true) +",
        "        avatarHTML(p, 38, true) +",
        "scoreboard avatar 38px",
    )
    html = replace_once(
        html,
        """        (dot ? '<div class="coin-dot"><span class="cdot" style="background:' + dot + '"></span>' + (isMe ? "Your coins" : "Opponent coins") + '</div>' : "") +""",
        """        (dot ? '<div class="coin-dot"><span class="cdot" style="background:' + dot + '"></span></div>' : "") +""",
        "drop your/opponent coins labels",
    )
    # --- 24d. Minimal turn banner ---
    html = replace_once(
        html,
        """      else if (C.turn === "you") b.innerHTML = '<span class="mine">তোমার পালা — স্ট্রাইকার সাজিয়ে শট নাও</span>';
      else b.innerHTML = '<span class="theirs">' + C.opp.name + ' শট নিচ্ছে…</span>';""",
        """      else if (C.turn === "you") b.innerHTML = '<span class="mine">তোমার পালা</span>';
      else b.innerHTML = '<span class="theirs">' + C.opp.name + 'র পালা</span>';""",
        "short turn banner",
    )
    # --- 24e. Professional board visuals (drawCarrom only) ---
    html = replace_once(
        html,
        """      /* frame */
      ctx.fillStyle = "#7a4a21"; ctx.fillRect(0, 0, CW, CW);
      ctx.fillStyle = "#96662c"; ctx.fillRect(10, 10, CW - 20, CW - 20);
      ctx.fillStyle = "#f3e2bb"; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);""",
        """      /* frame — rich wood gradient + subtle grain in the frame band */
      var wood = ctx.createLinearGradient(0, 0, CW, CW);
      wood.addColorStop(0, "#9a6a30"); wood.addColorStop(.5, "#7c4d1e"); wood.addColorStop(1, "#8d5c26");
      ctx.fillStyle = wood; ctx.fillRect(0, 0, CW, CW);
      ctx.save(); ctx.strokeStyle = "rgba(60,32,8,.08)"; ctx.lineWidth = 1.4;
      [20, 33].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(8, y); ctx.bezierCurveTo(220, y + 4, 520, y - 4, CW - 8, y + 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(8, CW - y); ctx.bezierCurveTo(220, CW - y + 4, 520, CW - y - 4, CW - 8, CW - y + 3); ctx.stroke();
      });
      [20, 33].forEach(function (x) {
        ctx.beginPath(); ctx.moveTo(x, 8); ctx.bezierCurveTo(x + 4, 220, x - 4, 520, x + 3, CW - 8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(CW - x, 8); ctx.bezierCurveTo(CW - x + 4, 220, CW - x - 4, 520, CW - x + 3, CW - 8); ctx.stroke();
      });
      ctx.restore();
      var woodIn = ctx.createLinearGradient(0, 0, CW, CW);
      woodIn.addColorStop(0, "#a4712f"); woodIn.addColorStop(1, "#7e4f1f");
      ctx.fillStyle = woodIn; ctx.fillRect(10, 10, CW - 20, CW - 20);
      /* thin brass pinstripe around the play area */
      ctx.strokeStyle = "#d9b878"; ctx.lineWidth = 1.5; ctx.strokeRect(PLAY.l - 5, PLAY.t - 5, PLAY.r - PLAY.l + 10, PLAY.b - PLAY.t + 10);
      /* play surface — warm radial light */
      var surf = ctx.createRadialGradient(CW / 2, CW / 2, 60, CW / 2, CW / 2, 480);
      surf.addColorStop(0, "#f9edc9"); surf.addColorStop(.75, "#f3e2bb"); surf.addColorStop(1, "#e9d3a0");
      ctx.fillStyle = surf; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      /* soft vignette over the play area */
      var vig = ctx.createRadialGradient(CW / 2, CW / 2, 240, CW / 2, CW / 2, 500);
      vig.addColorStop(0, "rgba(120,80,20,0)"); vig.addColorStop(1, "rgba(120,80,20,.10)");
      ctx.fillStyle = vig; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);""",
        "rich wood frame + play surface",
    )
    html = replace_once(
        html,
        """      /* centre art */
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 96, 0, 7); ctx.strokeStyle = "#c0392b"; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 30, 0, 7); ctx.fillStyle = "#e8b4a0"; ctx.fill(); ctx.strokeStyle = "#c0392b"; ctx.stroke();""",
        """      /* centre art — refined double ring + shaded disc */
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 96, 0, 7); ctx.strokeStyle = "#c0392b"; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 90, 0, 7); ctx.strokeStyle = "rgba(192,57,43,.45)"; ctx.lineWidth = 1; ctx.stroke();
      var cd = ctx.createRadialGradient(CW / 2 - 8, CW / 2 - 8, 4, CW / 2, CW / 2, 30);
      cd.addColorStop(0, "#f6cdbd"); cd.addColorStop(1, "#df9a83");
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 30, 0, 7); ctx.fillStyle = cd; ctx.fill(); ctx.strokeStyle = "#c0392b"; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 7, 0, 7); ctx.fillStyle = "#c0392b"; ctx.fill();""",
        "refined centre art",
    )
    html = replace_once(
        html,
        """      /* pockets */
      POCKETS.forEach(pk => {
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = "#191410"; ctx.fill();
        ctx.lineWidth = 4; ctx.strokeStyle = "#5d3a12"; ctx.stroke();
      });""",
        """      /* pockets — deep shaded hole + brass rim */
      POCKETS.forEach(pk => {
        var pg = ctx.createRadialGradient(pk[0] - 5, pk[1] - 5, 2, pk[0], pk[1], POCKET_R);
        pg.addColorStop(0, "#000"); pg.addColorStop(.7, "#14100c"); pg.addColorStop(1, "#241a10");
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = pg; ctx.fill();
        ctx.lineWidth = 3; ctx.strokeStyle = "#c9a24a"; ctx.stroke();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R + 3, 0, 7);
        ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(93,58,18,.8)"; ctx.stroke();
      });""",
        "polished pockets",
    )
    html = replace_once(
        html,
        """      /* coins */
      C.coins.filter(c => c.active).forEach(c => {
        ctx.beginPath(); ctx.arc(c.x, c.y, COIN_R, 0, 7);
        ctx.fillStyle = c.type === "W" ? "#f7ead2" : c.type === "B" ? "#2b2b2b" : "#d93a2b";
        ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = c.type === "W" ? "#b98a44" : c.type === "B" ? "#000" : "#8f1d12"; ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 7);
        ctx.fillStyle = c.type === "W" ? "#d9b878" : c.type === "B" ? "#555" : "#ffb3a7"; ctx.fill();
      });""",
        """      /* coins — soft shadow + radial shading + gloss */
      C.coins.filter(c => c.active).forEach(c => {
        ctx.beginPath(); ctx.ellipse(c.x, c.y + 3, COIN_R, COIN_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.20)"; ctx.fill();
        var cg = ctx.createRadialGradient(c.x - 5, c.y - 6, 2, c.x, c.y, COIN_R);
        if (c.type === "W") { cg.addColorStop(0, "#fffbe9"); cg.addColorStop(1, "#eed9a4"); }
        else if (c.type === "B") { cg.addColorStop(0, "#555555"); cg.addColorStop(1, "#161616"); }
        else { cg.addColorStop(0, "#f2604f"); cg.addColorStop(1, "#bd2413"); }
        ctx.beginPath(); ctx.arc(c.x, c.y, COIN_R, 0, 7);
        ctx.fillStyle = cg; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = c.type === "W" ? "#b98a44" : c.type === "B" ? "#000" : "#8f1d12"; ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x - 4, c.y - 5, 4, 0, 7);
        ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.fill();
        ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 7);
        ctx.fillStyle = c.type === "W" ? "#d9b878" : c.type === "B" ? "#555" : "#ffb3a7"; ctx.fill();
      });""",
        "shaded coins",
    )
    html = replace_once(
        html,
        """      /* striker */
      if (C.striker && C.striker.active) {
        const st = C.striker;
        ctx.beginPath(); ctx.arc(st.x, st.y, STRIKER_R, 0, 7);
        ctx.fillStyle = "#fdf6e3"; ctx.fill();
        ctx.lineWidth = 3.5; ctx.strokeStyle = "#c0392b"; ctx.stroke();""",
        """      /* striker — soft shadow + ivory radial shading */
      if (C.striker && C.striker.active) {
        const st = C.striker;
        ctx.beginPath(); ctx.ellipse(st.x, st.y + 4, STRIKER_R, STRIKER_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.22)"; ctx.fill();
        var sg = ctx.createRadialGradient(st.x - 6, st.y - 7, 3, st.x, st.y, STRIKER_R);
        sg.addColorStop(0, "#fffdf4"); sg.addColorStop(1, "#efe0b8");
        ctx.beginPath(); ctx.arc(st.x, st.y, STRIKER_R, 0, 7);
        ctx.fillStyle = sg; ctx.fill();
        ctx.lineWidth = 3.5; ctx.strokeStyle = "#c0392b"; ctx.stroke();""",
        "shaded striker",
    )

    # ---- 25. Red gates the match end + real-board markings ----
    # User: the match must NOT end until the red is pocketed — clearing
    # your own coins alone does not win. And the board should look more
    # like a real manufactured Carrom board. Reference photo checked
    # (overhead product shot): black frame, silver diamond-hatch corner
    # plates, pale plywood surface, thick black boundary + thin inner
    # line, red baseline end-circles on every side, diagonal lines with
    # arrowheads + curved return-arrows, 8-point star centre (red
    # cardinal points, black diagonal points, red centre dot).
    # Geometry/physics untouched: same canvas, PLAY, pockets, coins.
    # --- 25a. Red rule ---
    html = replace_once(
        html,
        """      /* game end: a colour fully cleared */
      if (coinsLeft("W") === 0 || coinsLeft("B") === 0) { endCarromGame(); return; }""",
        """      /* game end: red must be cleared first, then a colour fully cleared */
      if (coinsLeft("R") === 0 && (coinsLeft("W") === 0 || coinsLeft("B") === 0)) { endCarromGame(); return; }""",
        "red gates match end",
    )
    # --- 25b. Help text: red rule ---
    html = replace_once(
        html,
        """            <li>নিজের রঙের কয়েন পকেটে ফেললে ১০ পয়েন্ট আর আবার শট। লাল কয়েনও সাধারণ কয়েন — ১০ পয়েন্ট আর আবার শট।</li>""",
        """            <li>নিজের রঙের কয়েন পকেটে ফেললে ১০ পয়েন্ট আর আবার শট। লাল কয়েন পকেটে ফেললেও ১০ পয়েন্ট আর আবার শট।</li>""",
        "help red points",
    )
    html = replace_once(
        html,
        """            <li>নিজের সব কয়েন আগে শেষ করলেই ম্যাচ শেষ; বেশি পয়েন্ট পেলেই জয়।</li>""",
        """            <li>লাল কয়েন না ফেলা পর্যন্ত ম্যাচ শেষ হবে না — লাল ক্লিয়ার করার পর নিজের সব কয়েন শেষ করলেই ম্যাচ শেষ; বেশি পয়েন্ট পেলেই জয়।</li>""",
        "help red rule",
    )
    # --- 25c. Dark frame + metal corner plates (replaces wood frame) ---
    html = replace_once(
        html,
        """      /* frame — rich wood gradient + subtle grain in the frame band */
      var wood = ctx.createLinearGradient(0, 0, CW, CW);
      wood.addColorStop(0, "#9a6a30"); wood.addColorStop(.5, "#7c4d1e"); wood.addColorStop(1, "#8d5c26");
      ctx.fillStyle = wood; ctx.fillRect(0, 0, CW, CW);""",
        """      /* frame — dark polished wood like a real board */
      var wood = ctx.createLinearGradient(0, 0, CW, CW);
      wood.addColorStop(0, "#2b211a"); wood.addColorStop(.5, "#171310"); wood.addColorStop(1, "#241b14");
      ctx.fillStyle = wood; ctx.fillRect(0, 0, CW, CW);
      /* faint sheen across the frame */
      var sheen = ctx.createLinearGradient(0, 0, CW, CW);
      sheen.addColorStop(0, "rgba(255,255,255,.06)"); sheen.addColorStop(.4, "rgba(255,255,255,0)"); sheen.addColorStop(1, "rgba(255,255,255,.04)");
      ctx.fillStyle = sheen; ctx.fillRect(0, 0, CW, CW);
      /* metal corner plates with diagonal hatch */
      [[4, 4], [CW - 40, 4], [4, CW - 40], [CW - 40, CW - 40]].forEach(function (pt) {
        ctx.save();
        ctx.beginPath(); ctx.rect(pt[0], pt[1], 36, 36); ctx.clip();
        ctx.fillStyle = "#a8adb4"; ctx.fillRect(pt[0], pt[1], 36, 36);
        ctx.strokeStyle = "rgba(60,64,70,.55)"; ctx.lineWidth = 1;
        for (let d = -36; d <= 36; d += 7) {
          ctx.beginPath(); ctx.moveTo(pt[0] + d, pt[1] + 36); ctx.lineTo(pt[0] + d + 36, pt[1]); ctx.stroke();
        }
        ctx.restore();
        ctx.strokeStyle = "#5c6167"; ctx.lineWidth = 1.5; ctx.strokeRect(pt[0], pt[1], 36, 36);
      });""",
        "dark frame + corner plates",
    )
    html = replace_once(
        html,
        """      ctx.save(); ctx.strokeStyle = "rgba(60,32,8,.08)"; ctx.lineWidth = 1.4;
      [20, 33].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(8, y); ctx.bezierCurveTo(220, y + 4, 520, y - 4, CW - 8, y + 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(8, CW - y); ctx.bezierCurveTo(220, CW - y + 4, 520, CW - y - 4, CW - 8, CW - y + 3); ctx.stroke();
      });
      [20, 33].forEach(function (x) {
        ctx.beginPath(); ctx.moveTo(x, 8); ctx.bezierCurveTo(x + 4, 220, x - 4, 520, x + 3, CW - 8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(CW - x, 8); ctx.bezierCurveTo(CW - x + 4, 220, CW - x - 4, 520, CW - x + 3, CW - 8); ctx.stroke();
      });
      ctx.restore();
""",
        "",
        "drop wood grain strokes",
    )
    html = replace_once(
        html,
        """      var woodIn = ctx.createLinearGradient(0, 0, CW, CW);
      woodIn.addColorStop(0, "#a4712f"); woodIn.addColorStop(1, "#7e4f1f");
      ctx.fillStyle = woodIn; ctx.fillRect(10, 10, CW - 20, CW - 20);
      /* thin brass pinstripe around the play area */
      ctx.strokeStyle = "#d9b878"; ctx.lineWidth = 1.5; ctx.strokeRect(PLAY.l - 5, PLAY.t - 5, PLAY.r - PLAY.l + 10, PLAY.b - PLAY.t + 10);
""",
        "",
        "drop wood inset + brass pinstripe",
    )
    # --- 25d. Pale plywood surface + printed black boundary ---
    html = replace_once(
        html,
        """      /* play surface — warm radial light */
      var surf = ctx.createRadialGradient(CW / 2, CW / 2, 60, CW / 2, CW / 2, 480);
      surf.addColorStop(0, "#f9edc9"); surf.addColorStop(.75, "#f3e2bb"); surf.addColorStop(1, "#e9d3a0");
      ctx.fillStyle = surf; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      /* soft vignette over the play area */
      var vig = ctx.createRadialGradient(CW / 2, CW / 2, 240, CW / 2, CW / 2, 500);
      vig.addColorStop(0, "rgba(120,80,20,0)"); vig.addColorStop(1, "rgba(120,80,20,.10)");
      ctx.fillStyle = vig; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);""",
        """      /* play surface — pale plywood */
      var surf = ctx.createRadialGradient(CW / 2, CW / 2, 60, CW / 2, CW / 2, 480);
      surf.addColorStop(0, "#f8eac6"); surf.addColorStop(.75, "#f4e2b6"); surf.addColorStop(1, "#ecd9a6");
      ctx.fillStyle = surf; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      /* faint plywood grain */
      ctx.save(); ctx.strokeStyle = "rgba(150,110,50,.07)"; ctx.lineWidth = 1.2;
      [150, 300, 470, 600].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(PLAY.l + 6, y); ctx.bezierCurveTo(240, y + 5, 520, y - 5, PLAY.r - 6, y + 3); ctx.stroke();
      });
      ctx.restore();
      /* thick black boundary + thin inner line, as printed on real boards */
      ctx.strokeStyle = "#141414"; ctx.lineWidth = 4; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "rgba(20,20,20,.45)"; ctx.lineWidth = 1.5; ctx.strokeRect(PLAY.l + 16, PLAY.t + 16, PLAY.r - PLAY.l - 32, PLAY.b - PLAY.t - 32);""",
        "pale plywood + black boundary",
    )
    # --- 25e. Centre star: 8 points, red cardinals, black diagonals ---
    html = replace_once(
        html,
        """      /* centre art — refined double ring + shaded disc */
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 96, 0, 7); ctx.strokeStyle = "#c0392b"; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 90, 0, 7); ctx.strokeStyle = "rgba(192,57,43,.45)"; ctx.lineWidth = 1; ctx.stroke();
      var cd = ctx.createRadialGradient(CW / 2 - 8, CW / 2 - 8, 4, CW / 2, CW / 2, 30);
      cd.addColorStop(0, "#f6cdbd"); cd.addColorStop(1, "#df9a83");
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 30, 0, 7); ctx.fillStyle = cd; ctx.fill(); ctx.strokeStyle = "#c0392b"; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 7, 0, 7); ctx.fillStyle = "#c0392b"; ctx.fill();""",
        """      /* centre art — canonical 8-point star: red cardinal points,
         black diagonal points, thin ring, red centre dot */
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 96, 0, 7); ctx.strokeStyle = "#1a1a1a"; ctx.lineWidth = 2; ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const bx1 = CW / 2 + Math.cos(a - 0.16) * 22, by1 = CW / 2 + Math.sin(a - 0.16) * 22;
        const bx2 = CW / 2 + Math.cos(a + 0.16) * 22, by2 = CW / 2 + Math.sin(a + 0.16) * 22;
        const tx = CW / 2 + Math.cos(a) * 80, ty = CW / 2 + Math.sin(a) * 80;
        ctx.beginPath(); ctx.moveTo(bx1, by1); ctx.lineTo(tx, ty); ctx.lineTo(bx2, by2); ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? "#c0392b" : "#1a1a1a"; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 13, 0, 7); ctx.fillStyle = "#c0392b"; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = "#7e1f16"; ctx.stroke();""",
        "centre star",
    )
    # --- 25f. Diagonals + red baseline end-circles (replaces old baselines) ---
    html = replace_once(
        html,
        """      /* baselines */
      [["you", "#c0392b"], ["opp", "#274b9f"]].forEach(([who, col]) => {
        const y = BASE_Y[who];
        ctx.strokeStyle = "#3a3a3a"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(BASE_X[0], y); ctx.lineTo(BASE_X[1], y); ctx.stroke();
        [BASE_X[0], BASE_X[1]].forEach(x => {
          ctx.beginPath(); ctx.arc(x, y, 17, 0, 7); ctx.fillStyle = col; ctx.fill();
          ctx.strokeStyle = "#3a3a3a"; ctx.lineWidth = 2; ctx.stroke();
        });
        /* arrows */
        ctx.fillStyle = "rgba(0,0,0,.35)";
        const dir = who === "you" ? -1 : 1;
        [[150, 70], [610, 70], [150, -70], [610, -70]].forEach(() => {});
        ctx.beginPath();
        ctx.moveTo(120, y + dir * 34); ctx.lineTo(150, y + dir * 8); ctx.lineTo(180, y + dir * 34); ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(580, y + dir * 34); ctx.lineTo(610, y + dir * 8); ctx.lineTo(640, y + dir * 34); ctx.closePath(); ctx.fill();
      });""",
        """      /* diagonals from each pocket toward the centre, with an
         arrowhead at the pocket end and the curved return-arrow printed
         on real boards (drawn before the baselines, so the red circles
         paint over the line ends) */
      POCKETS.forEach(pk => {
        const dx = (CW / 2 - pk[0]) / Math.hypot(CW / 2 - pk[0], CW / 2 - pk[1]);
        const dy = (CW / 2 - pk[1]) / Math.hypot(CW / 2 - pk[0], CW / 2 - pk[1]);
        const px = -dy, py = dx;
        ctx.strokeStyle = "rgba(20,20,20,.75)"; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pk[0] + dx * 42, pk[1] + dy * 42);
        ctx.lineTo(pk[0] + dx * 208, pk[1] + dy * 208);
        ctx.stroke();
        const ax = pk[0] + dx * 42, ay = pk[1] + dy * 42;
        ctx.fillStyle = "rgba(20,20,20,.75)";
        ctx.beginPath();
        ctx.moveTo(ax - dx * 12, ay - dy * 12);
        ctx.lineTo(ax + px * 6, ay + py * 6);
        ctx.lineTo(ax - px * 6, ay - py * 6);
        ctx.closePath(); ctx.fill();
        const mx = pk[0] + dx * 150 + px * 16, my = pk[1] + dy * 150 + py * 16;
        ctx.beginPath(); ctx.arc(mx, my, 30, 0.6, 4.4); ctx.stroke();
        const ex = mx + 30 * Math.cos(4.4), ey = my + 30 * Math.sin(4.4);
        const tx = -Math.sin(4.4), ty = Math.cos(4.4);
        ctx.beginPath();
        ctx.moveTo(ex + tx * 10, ey + ty * 10);
        ctx.lineTo(ex - ty * 5, ey + tx * 5);
        ctx.lineTo(ex + ty * 5, ey - tx * 5);
        ctx.closePath(); ctx.fill();
      });
      /* baselines — canonical: two parallel lines, red end-circles on every side */
      [["you"], ["opp"]].forEach(([who]) => {
        const y = BASE_Y[who];
        ctx.strokeStyle = "#222"; ctx.lineWidth = 2;
        [-9, 9].forEach(off => {
          ctx.beginPath(); ctx.moveTo(BASE_X[0], y + off); ctx.lineTo(BASE_X[1], y + off); ctx.stroke();
        });
        [BASE_X[0], BASE_X[1]].forEach(x => {
          ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fillStyle = "#d93a2b"; ctx.fill();
          ctx.strokeStyle = "#222"; ctx.lineWidth = 2; ctx.stroke();
        });
      });""",
        "diagonals + red baseline circles",
    )
    # --- 25g. Pockets: steel rim + perforated-net dots ---
    html = replace_once(
        html,
        """      /* pockets — deep shaded hole + brass rim */
      POCKETS.forEach(pk => {
        var pg = ctx.createRadialGradient(pk[0] - 5, pk[1] - 5, 2, pk[0], pk[1], POCKET_R);
        pg.addColorStop(0, "#000"); pg.addColorStop(.7, "#14100c"); pg.addColorStop(1, "#241a10");
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = pg; ctx.fill();
        ctx.lineWidth = 3; ctx.strokeStyle = "#c9a24a"; ctx.stroke();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R + 3, 0, 7);
        ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(93,58,18,.8)"; ctx.stroke();
      });""",
        """      /* pockets — black hole, steel rim, perforated-net dots */
      POCKETS.forEach(pk => {
        var pg = ctx.createRadialGradient(pk[0] - 5, pk[1] - 5, 2, pk[0], pk[1], POCKET_R);
        pg.addColorStop(0, "#000"); pg.addColorStop(.7, "#14100c"); pg.addColorStop(1, "#241a10");
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = pg; ctx.fill();
        ctx.fillStyle = "rgba(190,198,208,.55)";
        for (let i = 0; i < 14; i++) {
          const a = i / 14 * Math.PI * 2;
          ctx.beginPath(); ctx.arc(pk[0] + Math.cos(a) * (POCKET_R - 7), pk[1] + Math.sin(a) * (POCKET_R - 7), 2, 0, 7); ctx.fill();
        }
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7);
        ctx.lineWidth = 3; ctx.strokeStyle = "#c3c8cf"; ctx.stroke();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R + 3, 0, 7);
        ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(40,40,40,.8)"; ctx.stroke();
      });""",
        "steel pockets + netting",
    )

    # ---- 26. Reference-photo board design (v2, user-approved) ----
    # User approved the v2 preview (side-lines-v2 screenshot): the board
    # now matches his reference photo — warm wood frame with copper
    # L-brackets, mesh-net pockets, baselines on all four sides, honey
    # plywood, spiky centre with no ring, lacquered coins. Visuals
    # only: same canvas, PLAY, pockets, coin setup, striker placement
    # and physics. The v2 scratch copy is gone (/tmp was cleared), so
    # this rebuilds the approved look from the v2 screenshot.
    # --- 26a. Warm wood frame + grain + copper L-brackets ---
    html = replace_once(
        html,
        """      /* frame — dark polished wood like a real board */
      var wood = ctx.createLinearGradient(0, 0, CW, CW);
      wood.addColorStop(0, "#2b211a"); wood.addColorStop(.5, "#171310"); wood.addColorStop(1, "#241b14");
      ctx.fillStyle = wood; ctx.fillRect(0, 0, CW, CW);
      /* faint sheen across the frame */
      var sheen = ctx.createLinearGradient(0, 0, CW, CW);
      sheen.addColorStop(0, "rgba(255,255,255,.06)"); sheen.addColorStop(.4, "rgba(255,255,255,0)"); sheen.addColorStop(1, "rgba(255,255,255,.04)");
      ctx.fillStyle = sheen; ctx.fillRect(0, 0, CW, CW);
      /* metal corner plates with diagonal hatch */
      [[4, 4], [CW - 40, 4], [4, CW - 40], [CW - 40, CW - 40]].forEach(function (pt) {
        ctx.save();
        ctx.beginPath(); ctx.rect(pt[0], pt[1], 36, 36); ctx.clip();
        ctx.fillStyle = "#a8adb4"; ctx.fillRect(pt[0], pt[1], 36, 36);
        ctx.strokeStyle = "rgba(60,64,70,.55)"; ctx.lineWidth = 1;
        for (let d = -36; d <= 36; d += 7) {
          ctx.beginPath(); ctx.moveTo(pt[0] + d, pt[1] + 36); ctx.lineTo(pt[0] + d + 36, pt[1]); ctx.stroke();
        }
        ctx.restore();
        ctx.strokeStyle = "#5c6167"; ctx.lineWidth = 1.5; ctx.strokeRect(pt[0], pt[1], 36, 36);
      });""",
        """      /* frame — warm polished wood, grain along the band */
      var wood = ctx.createLinearGradient(0, 0, CW, CW);
      wood.addColorStop(0, "#7a5233"); wood.addColorStop(.5, "#5d3d24"); wood.addColorStop(1, "#6e4a2c");
      ctx.fillStyle = wood; ctx.fillRect(0, 0, CW, CW);
      /* grain strokes along each side of the frame band */
      ctx.save(); ctx.strokeStyle = "rgba(50,28,10,.25)"; ctx.lineWidth = 1.2;
      [12, 24, 34].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(8, y); ctx.bezierCurveTo(220, y + 3, 520, y - 3, CW - 8, y + 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(8, CW - y); ctx.bezierCurveTo(220, CW - y + 3, 520, CW - y - 3, CW - 8, CW - y + 2); ctx.stroke();
      });
      [12, 24, 34].forEach(function (x) {
        ctx.beginPath(); ctx.moveTo(x, 8); ctx.bezierCurveTo(x + 3, 220, x - 3, 520, x + 2, CW - 8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(CW - x, 8); ctx.bezierCurveTo(CW - x + 3, 220, CW - x - 3, 520, CW - x + 2, CW - 8); ctx.stroke();
      });
      ctx.restore();
      /* thin darker edge lines */
      ctx.strokeStyle = "rgba(40,22,8,.55)"; ctx.lineWidth = 1.5;
      ctx.strokeRect(1, 1, CW - 2, CW - 2);
      ctx.strokeRect(44.5, 44.5, CW - 89, CW - 89);
      /* copper corner brackets — L-shaped, wrapping each frame corner
         (120px arms, 46px wide = the frame band, rounded outer corner,
         copper gradient + bright inner-edge highlight) */
      [[0, 0, 1, 1], [CW, 0, -1, 1], [0, CW, 1, -1], [CW, CW, -1, -1]].forEach(function (c) {
        var cx = c[0], cy = c[1], sx = c[2], sy = c[3];
        var cg = ctx.createLinearGradient(cx, cy, cx + sx * 120, cy + sy * 120);
        cg.addColorStop(0, "#e8a56a"); cg.addColorStop(.5, "#c07a3e"); cg.addColorStop(1, "#9a5a28");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.moveTo(cx + sx * 120, cy);
        ctx.lineTo(cx + sx * 18, cy);
        ctx.arcTo(cx, cy, cx, cy + sy * 18, 18);
        ctx.lineTo(cx, cy + sy * 120);
        ctx.lineTo(cx + sx * 46, cy + sy * 120);
        ctx.lineTo(cx + sx * 46, cy + sy * 46);
        ctx.lineTo(cx + sx * 120, cy + sy * 46);
        ctx.closePath();
        ctx.fill();
        /* bright inner-edge highlight + arm-end outlines */
        ctx.strokeStyle = "rgba(255,220,170,.55)"; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + sx * 46, cy + sy * 120);
        ctx.lineTo(cx + sx * 46, cy + sy * 46);
        ctx.lineTo(cx + sx * 120, cy + sy * 46);
        ctx.stroke();
        ctx.strokeStyle = "rgba(90,45,15,.45)"; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx + sx * 120, cy);
        ctx.lineTo(cx + sx * 120, cy + sy * 46);
        ctx.moveTo(cx, cy + sy * 120);
        ctx.lineTo(cx + sx * 46, cy + sy * 120);
        ctx.stroke();
      });""",
        "warm wood frame + copper L-brackets",
    )
    # --- 26b. Honey plywood surface + thin boundary lines ---
    html = replace_once(
        html,
        """      /* play surface — pale plywood */
      var surf = ctx.createRadialGradient(CW / 2, CW / 2, 60, CW / 2, CW / 2, 480);
      surf.addColorStop(0, "#f8eac6"); surf.addColorStop(.75, "#f4e2b6"); surf.addColorStop(1, "#ecd9a6");
      ctx.fillStyle = surf; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      /* faint plywood grain */
      ctx.save(); ctx.strokeStyle = "rgba(150,110,50,.07)"; ctx.lineWidth = 1.2;
      [150, 300, 470, 600].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(PLAY.l + 6, y); ctx.bezierCurveTo(240, y + 5, 520, y - 5, PLAY.r - 6, y + 3); ctx.stroke();
      });
      ctx.restore();
      /* thick black boundary + thin inner line, as printed on real boards */
      ctx.strokeStyle = "#141414"; ctx.lineWidth = 4; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "rgba(20,20,20,.45)"; ctx.lineWidth = 1.5; ctx.strokeRect(PLAY.l + 16, PLAY.t + 16, PLAY.r - PLAY.l - 32, PLAY.b - PLAY.t - 32);""",
        """      /* play surface — honey plywood */
      var surf = ctx.createRadialGradient(CW / 2, CW / 2, 60, CW / 2, CW / 2, 480);
      surf.addColorStop(0, "#f6dda6"); surf.addColorStop(.6, "#eec98d"); surf.addColorStop(1, "#e0b26a");
      ctx.fillStyle = surf; ctx.fillRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      /* plywood grain — a little stronger than before */
      ctx.save(); ctx.strokeStyle = "rgba(150,110,50,.17)"; ctx.lineWidth = 1.2;
      [110, 190, 270, 350, 430, 510, 590].forEach(function (y) {
        ctx.beginPath(); ctx.moveTo(PLAY.l + 6, y); ctx.bezierCurveTo(240, y + 5, 520, y - 5, PLAY.r - 6, y + 3); ctx.stroke();
      });
      ctx.restore();
      /* thin printed boundary lines, as on real boards */
      ctx.strokeStyle = "rgba(20,20,20,.7)"; ctx.lineWidth = 2; ctx.strokeRect(PLAY.l, PLAY.t, PLAY.r - PLAY.l, PLAY.b - PLAY.t);
      ctx.strokeStyle = "rgba(20,20,20,.4)"; ctx.lineWidth = 1.5; ctx.strokeRect(PLAY.l + 16, PLAY.t + 16, PLAY.r - PLAY.l - 32, PLAY.b - PLAY.t - 32);""",
        "honey plywood + thin boundary",
    )
    # --- 26c. Centre: 16 thin spikes, salmon disc, NO ring ---
    html = replace_once(
        html,
        """      /* centre art — canonical 8-point star: red cardinal points,
         black diagonal points, thin ring, red centre dot */
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 96, 0, 7); ctx.strokeStyle = "#1a1a1a"; ctx.lineWidth = 2; ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const bx1 = CW / 2 + Math.cos(a - 0.16) * 22, by1 = CW / 2 + Math.sin(a - 0.16) * 22;
        const bx2 = CW / 2 + Math.cos(a + 0.16) * 22, by2 = CW / 2 + Math.sin(a + 0.16) * 22;
        const tx = CW / 2 + Math.cos(a) * 80, ty = CW / 2 + Math.sin(a) * 80;
        ctx.beginPath(); ctx.moveTo(bx1, by1); ctx.lineTo(tx, ty); ctx.lineTo(bx2, by2); ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? "#c0392b" : "#1a1a1a"; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 13, 0, 7); ctx.fillStyle = "#c0392b"; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = "#7e1f16"; ctx.stroke();""",
        """      /* centre art — 16 thin sharp spikes radiating from a salmon
         centre disc, like the reference board (no ring around the coin
         cluster; the spike tips peek out past the coins) */
      for (let i = 0; i < 16; i++) {
        const a = i * Math.PI / 8;
        const bx1 = CW / 2 + Math.cos(a - 0.05) * 26, by1 = CW / 2 + Math.sin(a - 0.05) * 26;
        const bx2 = CW / 2 + Math.cos(a + 0.05) * 26, by2 = CW / 2 + Math.sin(a + 0.05) * 26;
        const tx = CW / 2 + Math.cos(a) * 100, ty = CW / 2 + Math.sin(a) * 100;
        ctx.beginPath(); ctx.moveTo(bx1, by1); ctx.lineTo(tx, ty); ctx.lineTo(bx2, by2); ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? "#c0392b" : "#1a1a1a"; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(CW / 2, CW / 2, 30, 0, 7); ctx.fillStyle = "#e8b4a0"; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = "#c0392b"; ctx.stroke();""",
        "centre spikes, no ring",
    )
    # --- 26d. Baselines on all four sides, salmon end-circles ---
    html = replace_once(
        html,
        """      /* baselines — canonical: two parallel lines, red end-circles on every side */
      [["you"], ["opp"]].forEach(([who]) => {
        const y = BASE_Y[who];
        ctx.strokeStyle = "#222"; ctx.lineWidth = 2;
        [-9, 9].forEach(off => {
          ctx.beginPath(); ctx.moveTo(BASE_X[0], y + off); ctx.lineTo(BASE_X[1], y + off); ctx.stroke();
        });
        [BASE_X[0], BASE_X[1]].forEach(x => {
          ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fillStyle = "#d93a2b"; ctx.fill();
          ctx.strokeStyle = "#222"; ctx.lineWidth = 2; ctx.stroke();
        });
      });""",
        """      /* baselines — two parallel lines on ALL FOUR sides, equal 460
         span, pale salmon end-circles (dark outline). The side circles
         sit 30px in from the line ends so they stay distinct from the
         top/bottom circles at the corners. */
      [["you"], ["opp"]].forEach(([who]) => {
        const y = BASE_Y[who];
        ctx.strokeStyle = "#222"; ctx.lineWidth = 2;
        [-9, 9].forEach(off => {
          ctx.beginPath(); ctx.moveTo(BASE_X[0], y + off); ctx.lineTo(BASE_X[1], y + off); ctx.stroke();
        });
        [BASE_X[0], BASE_X[1]].forEach(x => {
          ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fillStyle = "#e8a598"; ctx.fill();
          ctx.strokeStyle = "#222"; ctx.lineWidth = 2; ctx.stroke();
        });
      });
      [BASE_X[0] - 12, BASE_X[1] + 12].forEach(x => {
        ctx.strokeStyle = "#222"; ctx.lineWidth = 2;
        [-9, 9].forEach(off => {
          ctx.beginPath(); ctx.moveTo(x + off, BASE_X[0]); ctx.lineTo(x + off, BASE_X[1]); ctx.stroke();
        });
        [180, 580].forEach(y => {
          ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fillStyle = "#e8a598"; ctx.fill();
          ctx.strokeStyle = "#222"; ctx.lineWidth = 2; ctx.stroke();
        });
      });""",
        "four-side baselines, salmon circles",
    )
    # --- 26e. Pockets: mesh-net crosshatch, thin rim ---
    html = replace_once(
        html,
        """      /* pockets — black hole, steel rim, perforated-net dots */
      POCKETS.forEach(pk => {
        var pg = ctx.createRadialGradient(pk[0] - 5, pk[1] - 5, 2, pk[0], pk[1], POCKET_R);
        pg.addColorStop(0, "#000"); pg.addColorStop(.7, "#14100c"); pg.addColorStop(1, "#241a10");
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = pg; ctx.fill();
        ctx.fillStyle = "rgba(190,198,208,.55)";
        for (let i = 0; i < 14; i++) {
          const a = i / 14 * Math.PI * 2;
          ctx.beginPath(); ctx.arc(pk[0] + Math.cos(a) * (POCKET_R - 7), pk[1] + Math.sin(a) * (POCKET_R - 7), 2, 0, 7); ctx.fill();
        }
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7);
        ctx.lineWidth = 3; ctx.strokeStyle = "#c3c8cf"; ctx.stroke();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R + 3, 0, 7);
        ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(40,40,40,.8)"; ctx.stroke();
      });""",
        """      /* pockets — black hole with a mesh-net crosshatch, thin rim */
      POCKETS.forEach(pk => {
        var pg = ctx.createRadialGradient(pk[0] - 5, pk[1] - 5, 2, pk[0], pk[1], POCKET_R);
        pg.addColorStop(0, "#000"); pg.addColorStop(.7, "#14100c"); pg.addColorStop(1, "#241a10");
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7); ctx.fillStyle = pg; ctx.fill();
        ctx.save();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R - 2, 0, 7); ctx.clip();
        ctx.strokeStyle = "rgba(200,205,215,.45)"; ctx.lineWidth = 1;
        for (let d = -POCKET_R * 2; d <= POCKET_R * 2; d += 6) {
          ctx.beginPath(); ctx.moveTo(pk[0] + d, pk[1] - POCKET_R); ctx.lineTo(pk[0] + d + POCKET_R, pk[1] + POCKET_R); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(pk[0] + d, pk[1] - POCKET_R); ctx.lineTo(pk[0] + d - POCKET_R, pk[1] + POCKET_R); ctx.stroke();
        }
        ctx.restore();
        ctx.beginPath(); ctx.arc(pk[0], pk[1], POCKET_R, 0, 7);
        ctx.lineWidth = 2; ctx.strokeStyle = "#8a6a34"; ctx.stroke();
      });""",
        "mesh-net pockets",
    )
    # --- 26f. Coins: lacquered wooden discs, no centre dot ---
    html = replace_once(
        html,
        """      /* coins — soft shadow + radial shading + gloss */
      C.coins.filter(c => c.active).forEach(c => {
        ctx.beginPath(); ctx.ellipse(c.x, c.y + 3, COIN_R, COIN_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.20)"; ctx.fill();
        var cg = ctx.createRadialGradient(c.x - 5, c.y - 6, 2, c.x, c.y, COIN_R);
        if (c.type === "W") { cg.addColorStop(0, "#fffbe9"); cg.addColorStop(1, "#eed9a4"); }
        else if (c.type === "B") { cg.addColorStop(0, "#555555"); cg.addColorStop(1, "#161616"); }
        else { cg.addColorStop(0, "#f2604f"); cg.addColorStop(1, "#bd2413"); }
        ctx.beginPath(); ctx.arc(c.x, c.y, COIN_R, 0, 7);
        ctx.fillStyle = cg; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = c.type === "W" ? "#b98a44" : c.type === "B" ? "#000" : "#8f1d12"; ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x - 4, c.y - 5, 4, 0, 7);
        ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.fill();
        ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 7);
        ctx.fillStyle = c.type === "W" ? "#d9b878" : c.type === "B" ? "#555" : "#ffb3a7"; ctx.fill();
      });""",
        """      /* coins — lacquered wooden discs: darker rim ring, radial
         gradient lit from the top-left, faint inner ring, soft shadow,
         glossy highlight. No centre dot. */
      C.coins.filter(c => c.active).forEach(c => {
        ctx.beginPath(); ctx.ellipse(c.x, c.y + 3, COIN_R, COIN_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.20)"; ctx.fill();
        var cg = ctx.createRadialGradient(c.x - 5, c.y - 6, 2, c.x, c.y, COIN_R);
        if (c.type === "W") { cg.addColorStop(0, "#fffdf4"); cg.addColorStop(1, "#eed9a4"); }
        else if (c.type === "B") { cg.addColorStop(0, "#5a5a5a"); cg.addColorStop(1, "#141414"); }
        else { cg.addColorStop(0, "#f2604f"); cg.addColorStop(1, "#bd2413"); }
        ctx.beginPath(); ctx.arc(c.x, c.y, COIN_R, 0, 7);
        ctx.fillStyle = cg; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = c.type === "W" ? "#a8823c" : c.type === "B" ? "#000" : "#8f1d12"; ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x, c.y, COIN_R - 4, 0, 7);
        ctx.lineWidth = 1; ctx.strokeStyle = c.type === "W" ? "rgba(169,130,60,.5)" : c.type === "B" ? "rgba(255,255,255,.25)" : "rgba(255,179,167,.6)"; ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x - 4, c.y - 5, 4, 0, 7);
        ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.fill();
      });""",
        "lacquered coins",
    )
    # --- 26g. Striker: lacquered disc + decorative ring + centre dot ---
    html = replace_once(
        html,
        """      /* striker — soft shadow + ivory radial shading */
      if (C.striker && C.striker.active) {
        const st = C.striker;
        ctx.beginPath(); ctx.ellipse(st.x, st.y + 4, STRIKER_R, STRIKER_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.22)"; ctx.fill();
        var sg = ctx.createRadialGradient(st.x - 6, st.y - 7, 3, st.x, st.y, STRIKER_R);
        sg.addColorStop(0, "#fffdf4"); sg.addColorStop(1, "#efe0b8");
        ctx.beginPath(); ctx.arc(st.x, st.y, STRIKER_R, 0, 7);
        ctx.fillStyle = sg; ctx.fill();
        ctx.lineWidth = 3.5; ctx.strokeStyle = "#c0392b"; ctx.stroke();
        ctx.beginPath(); ctx.arc(st.x, st.y, 8, 0, 7);
        ctx.fillStyle = "#c0392b"; ctx.fill();""",
        """      /* striker — lacquered ivory disc + decorative ring + centre dot */
      if (C.striker && C.striker.active) {
        const st = C.striker;
        ctx.beginPath(); ctx.ellipse(st.x, st.y + 4, STRIKER_R, STRIKER_R * 0.92, 0, 0, 7);
        ctx.fillStyle = "rgba(60,35,10,.22)"; ctx.fill();
        var sg = ctx.createRadialGradient(st.x - 6, st.y - 7, 3, st.x, st.y, STRIKER_R);
        sg.addColorStop(0, "#fffdf4"); sg.addColorStop(1, "#efe0b8");
        ctx.beginPath(); ctx.arc(st.x, st.y, STRIKER_R, 0, 7);
        ctx.fillStyle = sg; ctx.fill();
        ctx.lineWidth = 3.5; ctx.strokeStyle = "#c0392b"; ctx.stroke();
        ctx.beginPath(); ctx.arc(st.x, st.y, STRIKER_R - 5, 0, 7);
        ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(192,57,43,.7)"; ctx.stroke();
        ctx.beginPath(); ctx.arc(st.x - 5, st.y - 6, 4.5, 0, 7);
        ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.fill();
        ctx.beginPath(); ctx.arc(st.x, st.y, 4, 0, 7);
        ctx.fillStyle = "#c0392b"; ctx.fill();""",
        "lacquered striker",
    )

    # ---- 27. Smooth striker controls (slide / aim feel) ----
    # The striker could barely be moved on a phone: while sliding along
    # the baseline, a finger drifting 34px vertically flipped the drag
    # into aim mode and FROZE the striker mid-drag; striker.x was set
    # from the raw pointer on every pointermove (touch jitter went
    # straight through); and a full drawCarrom() ran inside every
    # pointermove. Feel fix only — visuals, geometry, physics, rules
    # and the bot are untouched.
    #   * Slide and aim are SEPARATE gestures: a drag starting on the
    #     striker or the baseline stays a slide until pointerup — vertical
    #     wobble never flips it into aim. Aim only starts from a drag
    #     that begins anywhere else on the board (Carrom Pool behaviour).
    #   * pointermove only records TARGET values; a requestAnimationFrame
    #     loop eases the striker / aim toward them and redraws once per
    #     frame. Release snaps to the exact final target, so the shot
    #     still goes exactly where the finger ended.
    # --- 27a. Drag-loop state on C ---
    html = replace_once(
        html,
        """      aiming: false, aimDX: 0, aimDY: 0, power: 0, sliding: false,
      shotPocketed: null, raf: 0, phase: "play\"""",
        """      aiming: false, aimDX: 0, aimDY: 0, power: 0, sliding: false,
      shotPocketed: null, raf: 0, phase: "play",
      /* step 27: drag-loop state — targets the rAF loop eases toward.
         The aim is a raw pull vector (striker - pointer): the loop lerps
         the vector itself, so the direction can swing through 180°
         without sticking, and power is derived from its length. */
      dragRaf: 0, slideTargetX: 0, aimRawDX: 0, aimRawDY: 0, aimTargetDX: 0, aimTargetDY: 0""",
        "C drag state",
    )
    # --- 27b. stopCarrom / startCarrom cancel the drag loop ---
    html = replace_once(
        html,
        '    function stopCarrom() { C.over = true; cancelAnimationFrame(C.raf); }',
        '    function stopCarrom() { C.over = true; cancelAnimationFrame(C.raf); cancelAnimationFrame(C.dragRaf); C.dragRaf = 0; }',
        "stopCarrom cancels drag loop",
    )
    html = replace_once(
        html,
        """      C.moving = false; C.over = false; C.aiming = false; C.power = 0; C.phase = "play";""",
        """      C.moving = false; C.over = false; C.aiming = false; C.power = 0; C.phase = "play";
      cancelAnimationFrame(C.dragRaf); C.dragRaf = 0;""",
        "startCarrom cancels drag loop",
    )
    # --- 27c. pointerdown: split gestures + start the drag loop ---
    html = replace_once(
        html,
        """    const ccv = $("carromCanvas");
    ccv.addEventListener("pointerdown", e => {
      if (C.turn !== "you" || C.moving || C.over || S.inGame !== "carrom") return;
      const p = canvasPos(e);
      ccv.setPointerCapture(e.pointerId);
      const nearStriker = Math.hypot(p.x - C.striker.x, p.y - C.striker.y) < 78;
      const nearBase = Math.abs(p.y - BASE_Y.you) < 60;
      if (nearStriker || nearBase) { C.sliding = true; C.aiming = false; C.slideStartX = p.x; C.strikerStartX = C.striker.x; }
      else { C.sliding = false; beginAim(p); }
      e.preventDefault();
    });""",
        """    const ccv = $("carromCanvas");
    /* ----- smooth striker controls (step 27) -----
       pointermove only records TARGET values; this loop eases the
       striker / aim toward them and redraws once per frame, so touch
       jitter never reaches the striker and the board is never redrawn
       inside an event handler. */
    function applyAimFromRaw() {
      const len = Math.hypot(C.aimRawDX, C.aimRawDY);
      if (len > 0.001) { C.aimDX = C.aimRawDX / len; C.aimDY = C.aimRawDY / len; }
      C.power = Math.min(1, len / 240);
    }
    function startDragLoop() {
      if (C.dragRaf) return;
      const tick = () => {
        C.dragRaf = 0;
        if (!C.sliding && !C.aiming) return;
        if (C.turn !== "you" || C.moving || C.over || S.inGame !== "carrom") { C.sliding = false; C.aiming = false; return; }
        if (C.sliding) {
          C.striker.x += (C.slideTargetX - C.striker.x) * 0.4;
          if (Math.abs(C.striker.x - C.slideTargetX) < 0.5) C.striker.x = C.slideTargetX;
        } else if (C.aiming) {
          /* Lerp the raw pull vector (not the unit direction): it can
             swing through 180° and pass through zero, so the aim
             direction flips cleanly when the finger crosses the
             striker, and power follows the vector's length. */
          C.aimRawDX += (C.aimTargetDX - C.aimRawDX) * 0.4;
          C.aimRawDY += (C.aimTargetDY - C.aimRawDY) * 0.4;
          applyAimFromRaw();
          $("powerWrap").classList.add("show");
          $("powerFill").style.width = Math.round(C.power * 100) + "%";
          $("powerPct").textContent = Math.round(C.power * 100) + "%";
        }
        drawCarrom();
        C.dragRaf = requestAnimationFrame(tick);
      };
      C.dragRaf = requestAnimationFrame(tick);
    }
    function stopDragLoop() {
      if (C.dragRaf) { cancelAnimationFrame(C.dragRaf); C.dragRaf = 0; }
    }
    ccv.addEventListener("pointerdown", e => {
      if (C.turn !== "you" || C.moving || C.over || S.inGame !== "carrom") return;
      const p = canvasPos(e);
      ccv.setPointerCapture(e.pointerId);
      const nearStriker = Math.hypot(p.x - C.striker.x, p.y - C.striker.y) < 78;
      const nearBase = Math.abs(p.y - BASE_Y.you) < 60;
      if (nearStriker || nearBase) {
        /* Slide gesture: stays a slide until pointerup — vertical
           wobble on a phone never flips it into aim mode. */
        C.sliding = true; C.aiming = false;
        C.slideStartX = p.x; C.strikerStartX = C.striker.x;
        C.slideTargetX = C.striker.x;
      } else { C.sliding = false; beginAim(p); }
      startDragLoop();
      e.preventDefault();
    });""",
        "pointerdown split gestures",
    )
    # --- 27d. pointermove records targets; aim/end use the final target ---
    html = replace_once(
        html,
        """    ccv.addEventListener("pointermove", e => {
      if (C.turn !== "you" || C.moving || C.over) return;
      const p = canvasPos(e);
      if (C.sliding) {
        const dx = p.x - C.slideStartX;
        const dy = p.y - BASE_Y.you;
        if (Math.abs(dy) < 34 && !C.aiming) {
          C.striker.x = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + dx));
          drawCarrom();
        } else {
          C.aiming = true; /* pulled away from the line: striker position locks, aim begins */
          updateAim(p);
        }
      } else if (C.aiming) updateAim(p);
    });
    function beginAim(p) {
      C.aiming = true; updateAim(p);
    }
    function updateAim(p) {
      const dx = C.striker.x - p.x, dy = C.striker.y - p.y; /* pull-back: shot goes opposite the drag */
      const d = Math.hypot(dx, dy);
      if (d < 8) { C.power = 0; return; }
      C.aimDX = dx / d; C.aimDY = dy / d;
      C.power = Math.min(1, d / 240);
      $("powerWrap").classList.add("show");
      $("powerFill").style.width = Math.round(C.power * 100) + "%";
      $("powerPct").textContent = Math.round(C.power * 100) + "%";
      drawCarrom();
    }
    function endPointer() {
      if (C.aiming && C.power > 0.07 && C.turn === "you" && !C.moving && !C.over) {
        const speed = 6 + C.power * 25;
        const vx = C.aimDX * speed, vy = C.aimDY * speed;
        C.aiming = false; C.sliding = false; C.power = 0;
        $("powerWrap").classList.remove("show");
        carromShoot(vx, vy);
      } else {
        C.aiming = false; C.sliding = false; C.power = 0;
        $("powerWrap").classList.remove("show");
        if (!C.moving) drawCarrom();
      }
    }
    ccv.addEventListener("pointerup", endPointer);
    ccv.addEventListener("pointercancel", endPointer);""",
        """    ccv.addEventListener("pointermove", e => {
      if (C.turn !== "you" || C.moving || C.over) return;
      const p = canvasPos(e);
      if (C.sliding) {
        /* Record the slide target only — the drag loop eases the
           striker to it. Vertical drift is ignored on purpose. */
        C.slideTargetX = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + (p.x - C.slideStartX)));
      } else if (C.aiming) aimTargets(p);
    });
    function beginAim(p) {
      C.aiming = true; aimTargets(p);
      /* The aim appears exactly where the finger is on the first frame;
         later moves ease from there. */
      C.aimRawDX = C.aimTargetDX; C.aimRawDY = C.aimTargetDY;
      applyAimFromRaw();
    }
    function aimTargets(p) {
      /* Raw pull vector (striker - pointer): shot goes opposite the
         drag. The loop lerps this vector, so direction and power ease
         together and a 180° swing flips cleanly through zero. */
      const dx = C.striker.x - p.x, dy = C.striker.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 8) { C.aimTargetDX = 0; C.aimTargetDY = 0; return; }
      C.aimTargetDX = dx; C.aimTargetDY = dy;
    }
    function endPointer() {
      stopDragLoop();
      if (C.aiming) {
        /* Release uses the finger's exact final position, not the
           mid-lerp display values — the shot goes where it was aimed. */
        C.aimRawDX = C.aimTargetDX; C.aimRawDY = C.aimTargetDY;
        applyAimFromRaw();
      }
      if (C.aiming && C.power > 0.07 && C.turn === "you" && !C.moving && !C.over) {
        const speed = 6 + C.power * 25;
        const vx = C.aimDX * speed, vy = C.aimDY * speed;
        C.aiming = false; C.sliding = false; C.power = 0;
        $("powerWrap").classList.remove("show");
        carromShoot(vx, vy);
      } else {
        /* A slide ends exactly where the finger left it (no mid-lerp stop). */
        if (C.sliding) C.striker.x = C.slideTargetX;
        C.aiming = false; C.sliding = false; C.power = 0;
        $("powerWrap").classList.remove("show");
        if (!C.moving) drawCarrom();
      }
    }
    ccv.addEventListener("pointerup", endPointer);
    ccv.addEventListener("pointercancel", endPointer);""",
        "pointermove targets + drag loop",
    )

    # ---- 28. Professional link preview (title + Open Graph) ----
    # Sharing the link on Messenger/Facebook showed the ugly leftover
    # title "Carrom — Full HTML File". The page now presents itself as
    # a proper game: a clean title and OG tags. og:image is a relative
    # path on purpose so it resolves on both the preview and the live
    # domain. The image itself (public/og-image.png, 1200x630 board
    # cover) is a static asset, not part of the adapted HTML.
    html = replace_once(
        html,
        '    <title>Carrom — Full HTML File</title>',
        '    <title>Carrom — Play Online</title>\n'
        '    <meta property="og:title" content="Carrom — Play Online" />\n'
        '    <meta property="og:description" content="অনলাইনে ক্যারাম খেলো বন্ধুদের সাথে — এন্ট্রি ম্যাচ, জিতলে কয়েন দ্বিগুণ!" />\n'
        '    <meta property="og:type" content="website" />\n'
        '    <meta property="og:image" content="/og-image.png" />',
        "title + OG tags",
    )

    # ---- 29. Slide→aim transition with a deliberate trigger ----
    # Step 27 made a slide stay a slide until pointerup, which broke
    # the natural one-touch flow: touch the striker, slide it into
    # position, pull back and release to shoot. endPointer only fires
    # when C.aiming is true, so that whole gesture did nothing on
    # release — the striker moved fine but no shot ever fired.
    # The transition is back, but with a deliberate trigger instead of
    # the old hair-trigger |dy| >= 34 rule (which fired on ordinary
    # finger wobble and froze the striker mid-slide): while sliding,
    # the finger stays ON the striker, so its distance from the
    # striker stays small even with wobble; once the finger pulls away
    # from the striker (> 90px) the pull-back aim begins. The
    # direction is free — down (normal shot), up into the board
    # (backward shot) and sideways all work.
    html = replace_once(
        html,
        """        /* Slide gesture: stays a slide until pointerup — vertical
           wobble on a phone never flips it into aim mode. */""",
        """        /* Slide gesture: stays a slide while the finger stays on
           the striker — vertical wobble never flips it into aim mode.
           Pulling the finger away from the striker (see pointermove)
           starts the aim; that is the one-touch slide-then-shoot flow. */""",
        "pointerdown slide comment",
    )
    html = replace_once(
        html,
        """      if (C.sliding) {
        /* Record the slide target only — the drag loop eases the
           striker to it. Vertical drift is ignored on purpose. */
        C.slideTargetX = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + (p.x - C.slideStartX)));
      } else if (C.aiming) aimTargets(p);""",
        """      if (C.sliding) {
        /* Record the slide target only — the drag loop eases the
           striker to it. */
        C.slideTargetX = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + (p.x - C.slideStartX)));
        /* Deliberate slide→aim transition: while the finger stays ON
           the striker its distance from the striker stays small even
           with wobble, so ordinary sliding never triggers aim. Once
           the finger pulls away from the striker (> 90px, any
           direction) the striker locks at its current eased position
           and the pull-back aim begins — the one-touch flow. */
        if (Math.hypot(p.x - C.striker.x, p.y - C.striker.y) > 90) {
          C.sliding = false;
          beginAim(p);
        }
      } else if (C.aiming) aimTargets(p);""",
        "slide to aim transition",
    )

    # ---- 30. Turnover (deposit + 100) + 15% bonus + advanced bot + random first turn ----
    # (a) Turnover: the fixed 700 target is gone — every approved
    # topup adds (deposit + 100) to the target (server-side). The UI
    # already shows the live target from `me`, so only the static
    # "0/700" placeholders and the stale comment go.
    # (b) Deposit bonus: every approved topup credits 15% extra
    # (server-side, its own "bonus" ledger row). The topup popups
    # show the bonus preview before submit; "My Topup Requests"
    # shows the bonus per request; the coin-history labels gain the
    # bonus kind.
    # (c) First turn is a coin toss — sometimes the opponent starts
    # and takes the first shot, so the player's hit is not always
    # first. When the opponent starts, the bot shoots after the same
    # short delay as after any turn passing to it.
    # (d) The bot plays at a genuinely advanced level, by skill only:
    # tighter execution error, follow-up-position value (a pocket
    # that leaves an easy next shot is worth more), a red-unlock
    # bonus, and a straighter break shot. No scripting, no deliberate
    # misses, no forced outcomes — a skilled player can still win.
    # (e) Shallow-pull fix (found by the step-30 real-touch harness):
    # a pull that is mostly sideways never fired — the striker chases
    # the finger along the baseline, so the finger-to-striker gap
    # never reached the 90px trigger and the shot silently did
    # nothing. Leaving the baseline by > 35px is a pull in any
    # direction, so it starts the aim too, with the striker snapped
    # back to where the slide ended (recorded while the finger was
    # near the baseline) instead of wherever it drifted to mid-pull.
    # --- 30a. Turnover placeholders + stale comment ---
    html = replace_once(
        html,
        """      /* Turnover progress (first-deposit rule): shown only while a
         target is set on the account. */""",
        """      /* Turnover progress (deposit + 100 rule): shown only while a
         target is set on the account. */""",
        "turnover comment (deposit + 100)",
    )
    html = replace_once(
        html,
        '<b class="num" id="turnoverText">0/700</b>',
        '<b class="num" id="turnoverText">0/—</b>',
        "profile turnover placeholder",
    )
    html = replace_once(
        html,
        '<b class="num" id="wdTurnoverText">0/700</b>',
        '<b class="num" id="wdTurnoverText">0/—</b>',
        "withdraw turnover placeholder",
    )
    # --- 30b. Deposit bonus: history label + per-request display + popup previews ---
    html = replace_once(
        html,
        'const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস", match: "ম্যাচ" };',
        'const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস", match: "ম্যাচ", bonus: "ডিপোজিট বোনাস" };',
        "KIND_BN bonus label",
    )
    html = replace_once(
        html,
        """        '<div class="ht"><b>' + r.amount + ' coins · ' + (r.method === "bkash" ? "bKash" : "Nagad") + '</b><span>' + escHtml(r.detail || "") + ' · ' + escHtml(r.txnId || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +""",
        """        '<div class="ht"><b>' + r.amount + ' coins · ' + (r.method === "bkash" ? "bKash" : "Nagad") + (r.bonus != null ? ' · 🎁 +' + r.bonus + ' বোনাস' : "") + '</b><span>' + escHtml(r.detail || "") + ' · ' + escHtml(r.txnId || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +""",
        "my topups bonus display",
    )
    # Nagad popup: bonus preview line after the amount paragraph.
    html = replace_once(
        html,
        """        <p style="margin-bottom:10px;"><b class="num" id="nagadAmt">300</b> coins টপআপের জন্য নিচের Nagad নম্বরে send money করো, তারপর তোমার নম্বর আর Transaction ID দিয়ে Submit করো।</p>""",
        """        <p style="margin-bottom:10px;"><b class="num" id="nagadAmt">300</b> coins টপআপের জন্য নিচের Nagad নম্বরে send money করো, তারপর তোমার নম্বর আর Transaction ID দিয়ে Submit করো।</p>
        <p class="bonus-preview" id="nagadBonusLine" style="margin:0 0 10px; font-size:.95rem; font-weight:700; color:var(--green-deep);">🎁 বোনাস +<b class="num" id="nagadBonus">45</b> কয়েন — মোট <b class="num" id="nagadTotal">345</b> কয়েন পাবে</p>""",
        "nagad popup bonus line",
    )
    # Nagad popup JS: fill the bonus preview when the popup opens.
    html = replace_once(
        html,
        """      $("nagadAmt").textContent = amt;""",
        """      $("nagadAmt").textContent = amt;
      var _nb = Math.ceil(amt * 0.15);
      if ($("nagadBonus")) { $("nagadBonus").textContent = _nb; $("nagadTotal").textContent = amt + _nb; }""",
        "nagad popup bonus JS",
    )
    # bKash popup JS: fill the bonus preview when the popup opens.
    html = replace_once(
        html,
        """      $("bkashAmt").textContent = amt;""",
        """      $("bkashAmt").textContent = amt;
      var _bb = Math.ceil(amt * 0.15);
      if ($("bkashBonus")) { $("bkashBonus").textContent = _bb; $("bkashTotal").textContent = amt + _bb; }""",
        "bkash popup bonus JS",
    )
    # --- 30c. Random first turn: sometimes the opponent starts ---
    html = replace_once(
        html,
        """      C.turn = "you"; C.score = { you: 0, opp: 0 };""",
        """      /* First turn is a coin toss: sometimes the opponent starts
         and takes the first shot, so the player's hit is not always
         first. */
      C.turn = Math.random() < 0.5 ? "you" : "opp"; C.score = { you: 0, opp: 0 };""",
        "random first turn",
    )
    html = replace_once(
        html,
        """      resetStriker();
      showView("carrom");
      updateCarromUI(); drawCarrom();
    }""",
        """      resetStriker();
      showView("carrom");
      updateCarromUI(); drawCarrom();
      /* Opponent starts the match: the bot takes the first shot after
         a short delay, like it does after any turn passes to it. */
      if (C.turn === "opp") setTimeout(botCarromShot, 1100);
    }""",
        "bot shoots when opponent starts",
    )
    # --- 30d. Advanced bot: tighter error, follow-up value, red bonus, straighter break ---
    html = replace_once(
        html,
        "      var sigmaAim = 0.0022 + 0.016 * o.cut + 0.0000022 * o.d1;",
        "      var sigmaAim = 0.0012 + 0.010 * o.cut + 0.0000012 * o.d1;",
        "bot tighter execution error",
    )
    html = replace_once(
        html,
        "      var ev = pMake * value - foul * 25 - collateral * 12 + endBonus;",
        """      /* Follow-up position: pocketing is worth more when the
         striker stops near another of our coins with a clear line to
         it — the next shot is then easy and the turn is likely to
         continue. */
      var follow = 0;
      var rest = path.rest;
      var nearest = Infinity, nearestCoin = null;
      C.coins.forEach(function (c) {
        if (!c.active || c === coin || (c.type !== "B" && c.type !== "R")) return;
        var d = Math.hypot(c.x - rest[0], c.y - rest[1]);
        if (d < nearest) { nearest = d; nearestCoin = c; }
      });
      if (nearestCoin && nearest < 240 && !botSegBlocked(rest[0], rest[1], nearestCoin.x, nearestCoin.y, COIN_R + STRIKER_R, nearestCoin)) {
        follow = 3 * (1 - nearest / 240);
      }
      /* Clearing the red unlocks the endgame (red-first rule), so a red
         pocket is worth a little extra beyond its points. */
      var redBonus = coin.type === "R" ? 2 : 0;
      var ev = pMake * (value + follow + redBonus) - foul * 25 - collateral * 12 + endBonus;""",
        "bot follow-up + red bonus in EV",
    )
    html = replace_once(
        html,
        """    function botBreakShot() {
      /* No good pocket: smash the central cluster to open the board. */
      var target = null, bestD = Infinity;
      C.coins.forEach(function (c) {
        if (!c.active || (c.type !== "B" && c.type !== "R")) return;
        var d = Math.hypot(c.x - CW / 2, c.y - CW / 2);
        if (d < bestD) { bestD = d; target = c; }
      });
      if (!target) return null;
      var pk = POCKETS[3];
      var ux = pk[0] - target.x, uy = pk[1] - target.y;
      var dd = Math.hypot(ux, uy) || 1; ux /= dd; uy /= dd;
      var gx = target.x - ux * (COIN_R + STRIKER_R);
      var gy = target.y - uy * (COIN_R + STRIKER_R);
      var sx = botStrikerX(gx, gy, ux, uy);
      return { coin: target, pocket: pk, sx: sx, gx: gx, gy: gy, aimX: gx, aimY: gy, cut: 0.5, d1: 300, d2: 300, sigma: 0.02, pMake: 0.15, speed: 26, foul: 0.2, collateral: 0, ev: 3, kind: "break", reason: "break shot at the central cluster" };
    }""",
        """    function botBreakShot() {
      /* No good pocket: smash the central cluster to open the board.
         A straight-on hit (cut ~0) at full power scatters the most
         coins, so aim at the ghost ball on the striker-to-coin line. */
      var target = null, bestD = Infinity;
      C.coins.forEach(function (c) {
        if (!c.active || (c.type !== "B" && c.type !== "R")) return;
        var d = Math.hypot(c.x - CW / 2, c.y - CW / 2);
        if (d < bestD) { bestD = d; target = c; }
      });
      if (!target) return null;
      var sx0 = Math.max(BASE_X[0], Math.min(BASE_X[1], target.x));
      var ux = target.x - sx0, uy = target.y - BASE_Y.opp;
      var dd = Math.hypot(ux, uy) || 1; ux /= dd; uy /= dd;
      var gx = target.x - ux * (COIN_R + STRIKER_R);
      var gy = target.y - uy * (COIN_R + STRIKER_R);
      var sx = botStrikerX(gx, gy, ux, uy);
      return { coin: target, pocket: POCKETS[3], sx: sx, gx: gx, gy: gy, aimX: gx, aimY: gy, cut: 0.05, d1: 300, d2: 300, sigma: 0.012, pMake: 0.25, speed: 26, foul: 0.2, collateral: 0, ev: 3, kind: "break", reason: "break shot at the central cluster" };
    }""",
        "bot straighter break shot",
    )
    # --- 30e. Shallow pull-back must start the aim ---
    html = replace_once(
        html,
        """        C.sliding = true; C.aiming = false;
        C.slideStartX = p.x; C.strikerStartX = C.striker.x;
        C.slideTargetX = C.striker.x;""",
        """        C.sliding = true; C.aiming = false;
        C.slideStartX = p.x; C.strikerStartX = C.striker.x;
        C.slideTargetX = C.striker.x;
        C.slideAnchorX = C.striker.x;""",
        "slide anchor init at pointerdown",
    )
    html = replace_once(
        html,
        """      if (C.sliding) {
        /* Record the slide target only — the drag loop eases the
           striker to it. */
        C.slideTargetX = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + (p.x - C.slideStartX)));
        /* Deliberate slide→aim transition: while the finger stays ON
           the striker its distance from the striker stays small even
           with wobble, so ordinary sliding never triggers aim. Once
           the finger pulls away from the striker (> 90px, any
           direction) the striker locks at its current eased position
           and the pull-back aim begins — the one-touch flow. */
        if (Math.hypot(p.x - C.striker.x, p.y - C.striker.y) > 90) {
          C.sliding = false;
          beginAim(p);
        }
      } else if (C.aiming) aimTargets(p);""",
        """      if (C.sliding) {
        /* A pull leaves the baseline; a slide stays on it (finger
           wobble is ~25px). While the finger is near the baseline,
           remember the slide position — that is where the slide ends
           and the shot must start from. */
        var offBase = Math.abs(p.y - BASE_Y.you);
        if (offBase < 15) C.slideAnchorX = C.slideTargetX;
        /* Record the slide target only — the drag loop eases the
           striker to it. */
        C.slideTargetX = Math.max(BASE_X[0], Math.min(BASE_X[1], C.strikerStartX + (p.x - C.slideStartX)));
        /* Deliberate slide→aim transition. The 90px finger-to-striker
           rule alone misses a shallow (near-horizontal) pull: the
           striker chases the finger sideways, so the gap never grows
           past 90px and the shot silently never fires. Leaving the
           baseline by > 35px is a pull in any direction, so it starts
           the aim too — with the striker snapped back to the slide
           anchor, so the shot goes from where the slide ended, not
           from wherever the striker drifted to mid-pull. */
        if (offBase > 35 || Math.hypot(p.x - C.striker.x, p.y - C.striker.y) > 90) {
          C.sliding = false;
          if (C.slideAnchorX != null) { C.striker.x = C.slideAnchorX; C.slideTargetX = C.slideAnchorX; }
          beginAim(p);
        }
      } else if (C.aiming) aimTargets(p);""",
        "shallow pull starts aim + anchor snap-back",
    )

    # ---- 31. Spin wheel (8 equal segments, server-drawn prizes) ----
    # 1 free spin per 2000 taka wagered (spins accumulate: wagered 4000
    # → 2 spins). The prize table is 10000 (grand), 5000, 100, 50, 20,
    # 15, 10, 0 — all 8 segments EQUAL-sized (user-approved design).
    # The draw is a genuine weighted random on the SERVER (src/spin.js):
    # the two grand prizes are 1 in 10,000 spins each — almost never,
    # but genuinely winnable — and the odds are shown in a table on the
    # wheel screen. The client NEVER decides the prize: it asks the
    # server, then animates the wheel to land on the segment the
    # server returned. Entry point is a Spin card on Home (default).
    # --- 31a. State: spin status slot ---
    html = replace_once(
        html,
        """      matchId: null,
      entry: 0,
      matches: [],""",
        """      matchId: null,
      entry: 0,
      matches: [],
      spin: null,""",
        "S spin status slot",
    )
    # --- 31b. Coin-history label for spin wins ---
    html = replace_once(
        html,
        'const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস", match: "ম্যাচ", bonus: "ডিপোজিট বোনাস" };',
        'const KIND_BN = { topup: "টপআপ", withdraw: "উইথড্র", manual: "অ্যাডমিন", referral: "রেফার বোনাস", match: "ম্যাচ", bonus: "ডিপোজিট বোনাস", spin: "স্পিন" };',
        "KIND_BN spin label",
    )
    # --- 31c. CSS: Spin home card (both schemes) + wheel view styles ---
    html = replace_once(
        html,
        "      .game-card.carrom { background: linear-gradient(135deg, #5d3a12 0%, #96661f 55%, #4c2f0d 130%); }",
        """      .game-card.carrom { background: linear-gradient(135deg, #5d3a12 0%, #96661f 55%, #4c2f0d 130%); }
      .game-card.spin { background: linear-gradient(135deg, #3d1a5c 0%, #7b2fbe 55%, #2a0a45 130%); }
      /* ---------- Spin wheel ---------- */
      .spin-wrap { display: flex; flex-direction: column; align-items: center; gap: 14px; }
      .spin-wheel-box { position: relative; width: min(78vw, 320px); aspect-ratio: 1; }
      #spinCanvas { width: 100%; height: 100%; display: block; border-radius: 50%; box-shadow: 0 14px 30px rgba(16,42,28,.28); }
      .spin-pointer { position: absolute; top: -8px; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 13px solid transparent; border-right: 13px solid transparent; border-top: 22px solid var(--gold); filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); z-index: 2; }
      .spin-hub { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 64px; height: 64px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffe9a8, var(--gold) 60%, #c47f06); display: flex; align-items: center; justify-content: center; font-size: 1.7rem; box-shadow: 0 4px 12px rgba(0,0,0,.35); border: 3px solid rgba(255,255,255,.2); z-index: 2; pointer-events: none; }
      .spin-count { font-size: 1.05rem; font-weight: 700; color: var(--ink); }
      .spin-count b { color: var(--gold); }
      .spin-result { min-height: 2.6rem; text-align: center; font-size: 1.25rem; font-weight: 800; color: var(--green-deep); }
      .spin-result .big-prize { font-size: 1.6rem; color: var(--gold); }
      .odds-table { width: 100%; border-collapse: collapse; font-size: .92rem; }
      .odds-table th, .odds-table td { padding: 7px 8px; border-bottom: 1px solid var(--line); text-align: left; }
      .odds-table th { color: var(--ink-faint); font-size: .78rem; text-transform: uppercase; letter-spacing: .06em; }
      .odds-table td.num { text-align: right; font-weight: 700; }
      .odds-dot { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-right: 7px; vertical-align: -1px; }
      .spin-progress { font-size: .9rem; color: var(--ink-soft); text-align: center; }""",
        "spin CSS (light scheme)",
    )
    html = replace_once(
        html,
        "      .game-card.carrom { background: linear-gradient(130deg, #4a2c0c 0%, #96661f 50%, #c08a2d 110%); }",
        """      .game-card.carrom { background: linear-gradient(130deg, #4a2c0c 0%, #96661f 50%, #c08a2d 110%); }
      .game-card.spin { background: linear-gradient(130deg, #2a0a45 0%, #7b2fbe 50%, #a55eea 110%); }""",
        "spin card CSS (dark scheme)",
    )
    # --- 31d. Home: Spin card under the Carrom card ---
    html = replace_once(
        html,
        """          <button class="btn btn-gold" data-find="carrom">Find a match</button>
        </div>

      </section>""",
        """          <button class="btn btn-gold" data-find="carrom">Find a match</button>
        </div>

        <div class="game-card spin">
          <span class="shine" aria-hidden="true"></span>
          <h3 class="g-title">🎡 Spin Wheel</h3>
          <div class="fee"><span class="coin-ic">🎁</span> 2000 টাকার bet খেললে 1টা ফ্রি স্পিন</div>
          <div class="fee">তোমার স্পিন: <b class="num" id="homeSpinCount">0</b>টা</div>
          <button class="btn btn-gold" data-goto="spin">Spin করো</button>
        </div>

      </section>""",
        "home spin card",
    )
    # --- 31e. Spin view (before the History section) ---
    spin_view = """      <!-- SPIN WHEEL -->
      <section class="view" id="view-spin">
        <button class="btn btn-ghost" data-goto="home" style="margin-bottom:14px;">‹ Back</button>
        <h2>🎡 Spin Wheel</h2>
        <p class="sub">2000 টাকার bet খেললে 1টা ফ্রি স্পিন পাবে — স্পিন জমে থাকে, যখন খুশি ঘোরাও।</p>
        <div class="spin-wrap">
          <div class="spin-wheel-box">
            <canvas id="spinCanvas" width="640" height="640" aria-label="Spin wheel"></canvas>
            <div class="spin-pointer" aria-hidden="true"></div>
            <div class="spin-hub" aria-hidden="true">🎡</div>
          </div>
          <div class="spin-count">তোমার ফ্রি স্পিন: <b class="num" id="spinCount">0</b>টা</div>
          <div class="spin-progress" id="spinProgress"></div>
          <div class="spin-result" id="spinResult"></div>
          <button class="btn btn-gold btn-block" id="spinBtn" style="min-height:52px; font-size:1.1rem;">🎡 SPIN</button>
          <p class="spin-progress" id="spinLockedNote" style="display:none;"></p>
        </div>
        <div class="sec-label">পুরস্কার ও সম্ভাবনা</div>
        <table class="odds-table" id="spinOddsTable"></table>
        <div class="sec-label">তোমার সাম্প্রতিক স্পিন</div>
        <div id="spinRecentList"></div>
      </section>

"""
    html = replace_once(
        html,
        "      <!-- HISTORY -->",
        spin_view + "      <!-- HISTORY -->",
        "spin view section",
    )
    # --- 31f. Spin wheel JS (before the Navigation section) ---
    spin_js = """    /* ================= Spin wheel ================= */
    /* 8 equal segments, server-drawn prizes. The client NEVER decides
       the prize: it asks the server (action "spin"), then animates the
       wheel to land on the segment the server returned. The odds in
       the table below the wheel are the server's weights (grand
       prizes 1 in 10,000 each). */
    let spinRot = 0, spinBusy = false;
    function spinSegments() { return (S.spin && S.spin.segments) || []; }
    function drawSpinWheel() {
      const cv = $("spinCanvas"); if (!cv) return;
      const segs = spinSegments();
      if (!segs.length) return; /* status not loaded yet — stay blank, not grey */
      const ctx = cv.getContext("2d");
      const W = cv.width, cx = W / 2, cy = W / 2, R = W / 2 - 6;
      const n = segs.length;
      ctx.clearRect(0, 0, W, W);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(spinRot * Math.PI / 180);
      for (let i = 0; i < n; i++) {
        const a0 = (i * 360 / n - 90) * Math.PI / 180;
        const a1 = ((i + 1) * 360 / n - 90) * Math.PI / 180;
        const seg = segs[i];
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, a0, a1); ctx.closePath();
        ctx.fillStyle = seg.color; ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 2; ctx.stroke();
        /* Prize label, horizontal at the slice centre so it always
           reads upright (a 45° slice at 0.60R fits "10000"). */
        const mid = (a0 + a1) / 2;
        ctx.fillStyle = seg.text || "#ffffff";
        ctx.font = "800 44px Archivo, sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(seg.prize), Math.cos(mid) * R * 0.60, Math.sin(mid) * R * 0.60);
      }
      ctx.restore();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = "#e8b64c"; ctx.lineWidth = 10; ctx.stroke();
    }
    /* Animate the wheel to land on segment idx under the top pointer.
       Segment idx's centre sits at idx*45 + 22.5° clockwise from the
       top, so the wheel must rotate to -22.5 - idx*45 (mod 360). */
    function spinToSegment(idx, done) {
      const n = spinSegments().length || 8;
      const target = (((-22.5 - idx * (360 / n)) % 360) + 360) % 360;
      const cur = ((spinRot % 360) + 360) % 360;
      const delta = (target - cur + 360) % 360;
      const total = spinRot + 360 * 5 + delta;
      const start = spinRot, startT = performance.now(), dur = 4200;
      function frame(t) {
        const p = Math.min(1, (t - startT) / dur);
        const e = 1 - Math.pow(1 - p, 3);
        spinRot = start + (total - start) * e;
        drawSpinWheel();
        if (p < 1) requestAnimationFrame(frame);
        else { spinRot = total % 360; drawSpinWheel(); if (done) done(); }
      }
      requestAnimationFrame(frame);
    }
    function refreshSpin() {
      const t = window.LC_API.getToken();
      if (!t) return Promise.resolve();
      return window.LC_API.call("spinStatus", { token: t }).then(function (d) {
        S.spin = d;
        renderSpin();
        return d;
      }).catch(function () { /* spins stay as shown on error */ });
    }
    function renderSpin() {
      const d = S.spin; if (!d) return;
      const avail = d.spinsAvailable || 0;
      if ($("homeSpinCount")) $("homeSpinCount").textContent = avail;
      if ($("spinCount")) $("spinCount").textContent = avail;
      if ($("spinProgress")) {
        const left = Math.max(0, (d.nextSpinAt || 2000) - (d.wagered || 0));
        $("spinProgress").textContent = "মোট bet: " + (d.wagered || 0) + " কয়েন · পরের স্পিন পেতে আরও " + left + " কয়েনের bet খেলো";
      }
      const btn = $("spinBtn");
      if (btn) {
        btn.disabled = avail <= 0 || spinBusy;
        btn.textContent = avail > 0 ? "🎡 SPIN" : "🎡 SPIN (স্পিন নেই)";
      }
      if ($("spinLockedNote")) {
        $("spinLockedNote").style.display = avail <= 0 ? "block" : "none";
        $("spinLockedNote").textContent = avail <= 0 ? "এখন কোনো ফ্রি স্পিন নেই — 2000 টাকার bet খেললে 1টা স্পিন পাবে।" : "";
      }
      if ($("spinOddsTable")) {
        $("spinOddsTable").innerHTML = "<tr><th>পুরস্কার</th><th style=\\"text-align:right;\\">সম্ভাবনা</th></tr>" +
          (d.segments || []).map(function (s) {
            return "<tr><td><span class=\\"odds-dot\\" style=\\"background:" + s.color + ";\\"></span><b class=\\"num\\">" + s.prize + "</b> কয়েন</td><td class=\\"num\\">" + s.odds + "</td></tr>";
          }).join("");
      }
      renderSpinRecent();
      drawSpinWheel();
    }
    function renderSpinRecent() {
      const box = $("spinRecentList"); if (!box) return;
      const rows = (S.ledger || []).filter(function (r) { return r.kind === "spin"; }).slice(0, 10);
      if (!rows.length) {
        box.innerHTML = '<div class="empty-box"><div class="big">🎡</div>এখনো কোনো স্পিন করোনি।</div>';
        return;
      }
      box.innerHTML = rows.map(function (r) {
        return '<div class="hist-item"><div class="hg" style="background:var(--gold-soft)">🎡</div>' +
          '<div class="ht"><b>স্পিন — ' + (r.delta > 0 ? "+" + r.delta + " কয়েন" : "0 কয়েন") + '</b><span>' + escHtml(r.note || "") + ' · ' + fmtWhen(r.createdAt) + '</span></div>' +
          '<div class="delta ' + (r.delta > 0 ? "win" : "") + '">' + (r.delta > 0 ? "+" + r.delta : "0") + '</div></div>';
      }).join("");
    }
    if ($("spinBtn")) $("spinBtn").addEventListener("click", function () {
      if (spinBusy) return;
      const t = window.LC_API.getToken();
      if (!t) { toast("আগে লগইন করো"); return; }
      if (!S.spin || (S.spin.spinsAvailable || 0) <= 0) { toast("এখন কোনো ফ্রি স্পিন নেই — 2000 টাকার bet খেললে 1টা পাবে"); return; }
      spinBusy = true; renderSpin();
      $("spinResult").textContent = "";
      window.LC_API.call("spin", { token: t }).then(function (d) {
        S.coins = d.balance; renderProfile();
        /* The server already decided the prize — animate the wheel to
           the segment the server returned, then show the result. */
        spinToSegment(d.segmentIndex, function () {
          spinBusy = false;
          S.spin.spinsAvailable = d.spinsAvailable;
          S.spin.spinsUsed = d.spinsUsed;
          S.spin.spinsEarned = d.spinsEarned;
          if (d.prize > 0) {
            $("spinResult").innerHTML = '🎉 <span class="big-prize num">+' + d.prize + '</span> কয়েন জিতেছো!';
            blip(990, 0.3);
          } else {
            $("spinResult").textContent = "এবার কিছু পাওনি — পরের স্পিনে ভাগ্য খুলবে! 🍀";
            blip(660, 0.15);
          }
          renderSpin();
          refreshActivity();
        });
      }).catch(function (e) {
        spinBusy = false; renderSpin();
        toast(e.message); blip(240, 0.15, "triangle");
      });
    });

"""
    html = replace_once(
        html,
        "    /* ================= Navigation ================= */",
        spin_js + "    /* ================= Navigation ================= */",
        "spin wheel JS",
    )
    # --- 31g. Navigation: bottom nav stays on the spin view; spin status
    # refreshes whenever Home or the wheel is shown ---
    html = replace_once(
        html,
        """      $("bottomNav").style.display = MAIN_VIEWS.includes(id) || ["rewards", "withdraw", "settings", "help", "refer"].includes(id) ? "flex" : "none";
      window.scrollTo(0, 0);
      if ((id === "history" || id === "rewards" || id === "withdraw") && window.LC_API.getToken()) refreshActivity();""",
        """      $("bottomNav").style.display = MAIN_VIEWS.includes(id) || ["rewards", "withdraw", "settings", "help", "refer", "spin"].includes(id) ? "flex" : "none";
      window.scrollTo(0, 0);
      if ((id === "history" || id === "rewards" || id === "withdraw") && window.LC_API.getToken()) refreshActivity();
      if ((id === "home" || id === "spin") && window.LC_API.getToken()) refreshSpin();""",
        "showView spin hook",
    )
    # --- 31h. Spin status must also load right after login/restore ---
    # enterApp (auth script) only removes the login gate — the home view
    # is already the default active view, so showView("home") is never
    # called on login and the showView hook above never fires. The
    # home Spin card would then sit at 0 until the player opened the
    # wheel view. Load the spin status here too, alongside the other
    # post-login refreshes.
    html = replace_once(
        html,
        """        /* Fill in referral stats + activity lists from the server. */
        refreshMe().catch(function () { /* stats stay empty */ });
        refreshActivity();
      }""",
        """        /* Fill in referral stats + activity lists from the server. */
        refreshMe().catch(function () { /* stats stay empty */ });
        refreshActivity();
        refreshSpin().catch(function () { /* spins stay as shown */ });
      }""",
        "enterApp refreshSpin",
    )
    # --- 31i. Recent spins must re-render when the ledger refreshes ---
    # After a spin, the completion callback calls refreshActivity(),
    # which fetches the new ledger — but nothing re-rendered the spin
    # recent list from it, so the list kept showing "no spins yet"
    # even though the spin was recorded (caught by the step-31
    # harness: the list text still said so after a real spin).
    html = replace_once(
        html,
        """        if (typeof renderMyTopups === "function") renderMyTopups();
        if (typeof renderHistory === "function") renderHistory();
        if (typeof window.LC_renderWithdraw === "function") window.LC_renderWithdraw();""",
        """        if (typeof renderMyTopups === "function") renderMyTopups();
        if (typeof renderHistory === "function") renderHistory();
        if (typeof renderSpinRecent === "function") renderSpinRecent();
        if (typeof window.LC_renderWithdraw === "function") window.LC_renderWithdraw();""",
        "refreshActivity renders recent spins",
    )
    # ---- 32. Faster play: shot speed + glide (feel/physics only) ----
    # The user (2026-11-30 19:43): the coins and the striker all feel a
    # bit too slow — make them a bit faster so everything moves well.
    # Player shot curve 6 + 25*power (max ~31) -> 8 + 32*power (max 40):
    # +29% at full power, ~+30% across the range. Friction 0.988 ->
    # 0.990 per step, so a ball glides ~100x its speed instead of ~83x
    # (+20% travel). The bot's physics model is re-derived for the new
    # friction (0.010 loss per unit distance, 120x coin travel) and its
    # speed cap scales by the same factor (26 -> 33), so bot shots stay
    # calibrated to the new physics. The drag smoothing (rAF 0.4 lerp)
    # is untouched — this is the motion AFTER a shot, not the drag feel.
    # No visuals, geometry, rules, fouls, turnover/bonus/spin or entry
    # fees are touched.
    # Real physics: coins + striker lose less speed per step.
    html = replace_once(
        html,
        "        b.vx *= 0.988; b.vy *= 0.988;",
        "        b.vx *= 0.990; b.vy *= 0.990;",
        "physicsStep friction 0.988 -> 0.990",
    )
    # The bot's rest-point simulation must use the same friction, or
    # its foul / follow-up predictions would lie about the new physics.
    html = replace_once(
        html,
        "        x += vx; y += vy; vx *= 0.988; vy *= 0.988;",
        "        x += vx; y += vy; vx *= 0.990; vy *= 0.990;",
        "botStrikerPath friction 0.988 -> 0.990",
    )
    html = replace_once(
        html,
        "       (0.988/step) and cushion bounce (0.82) from (x,y) with velocity",
        "       (0.990/step) and cushion bounce (0.82) from (x,y) with velocity",
        "botStrikerPath friction comment",
    )
    # Bot power model, re-derived for 0.990: a ball stops after ~100x
    # its speed, so a struck coin travels ~120x contact speed * cos(cut)
    # (was ~100x); the striker loses 0.010 per unit travelled (was 0.012).
    html = replace_once(
        html,
        """         and stops after ~83x its speed (friction 0.988/step), so it
         travels ~100 * contact speed * cos(cut). The striker itself""",
        """         and stops after ~100x its speed (friction 0.990/step), so it
         travels ~120 * contact speed * cos(cut). The striker itself""",
        "bot power model comment (travel factor)",
    )
    html = replace_once(
        html,
        "         loses exactly 0.012 * distance to friction on the way in",
        "         loses exactly 0.010 * distance to friction on the way in",
        "bot power model comment (loss per distance)",
    )
    html = replace_once(
        html,
        "      var vc = (o.d2 * 1.15) / (100 * cosCut);",
        "      var vc = (o.d2 * 1.15) / (120 * cosCut);",
        "bot coin travel factor 100 -> 120",
    )
    html = replace_once(
        html,
        "        rawSpeed = (vc + 0.012 * o.dAfter) / o.cushion + 0.012 * o.dBefore;",
        "        rawSpeed = (vc + 0.010 * o.dAfter) / o.cushion + 0.010 * o.dBefore;",
        "bot bank shot friction loss",
    )
    html = replace_once(
        html,
        "        rawSpeed = vc + 0.012 * o.d1;",
        "        rawSpeed = vc + 0.010 * o.d1;",
        "bot direct shot friction loss",
    )
    # Bot speed cap scales with the player curve (26 -> 33, same ~x1.29
    # as the player max 31 -> 40), so hard/long shots keep headroom.
    html = replace_once(
        html,
        "      if (rawSpeed > 26) pMake *= 0.5;",
        "      if (rawSpeed > 33) pMake *= 0.5;",
        "bot over-power penalty threshold",
    )
    html = replace_once(
        html,
        "      var speed = Math.min(26, Math.max(8, rawSpeed));",
        "      var speed = Math.min(33, Math.max(8, rawSpeed));",
        "bot speed clamp 26 -> 33",
    )
    html = replace_once(
        html,
        """      var vContact = o.kind === "bank"
        ? Math.max(0, (speed - 0.012 * o.dBefore) * o.cushion - 0.012 * o.dAfter)
        : Math.max(0, speed - 0.012 * o.d1);""",
        """      var vContact = o.kind === "bank"
        ? Math.max(0, (speed - 0.010 * o.dBefore) * o.cushion - 0.010 * o.dAfter)
        : Math.max(0, speed - 0.010 * o.d1);""",
        "bot contact-speed friction loss",
    )
    # Break shot: same x1.29 scale as the player curve.
    html = replace_once(
        html,
        "sigma: 0.012, pMake: 0.25, speed: 26,",
        "sigma: 0.012, pMake: 0.25, speed: 33,",
        "bot break shot speed 26 -> 33",
    )
    # Player shot: 6 + 25*power (max ~31) -> 8 + 32*power (max 40).
    html = replace_once(
        html,
        "        const speed = 6 + C.power * 25;",
        "        const speed = 8 + C.power * 32;",
        "player shot speed 6+25p -> 8+32p",
    )
    # No stale physics constant may survive in the built file.
    if "0.988" in html or "6 + C.power * 25" in html:
        print("FAIL: step 32: stale speed/friction constant still present")
        sys.exit(1)

    # ---- 33. First-deposit bonus replaces the 15% per-topup bonus ----
    # The user (2026-12-01 01:17): first deposit 300 → +100, 500 →
    # +200, 1000 → +500 — and the 15% bonus on every topup is REMOVED
    # entirely. First means the account has no prior APPROVED topup
    # (the server's has_deposited flag, set only on approval — a
    # rejected topup does not consume it; manual coin adds are not
    # topups). Any other first amount, and every later topup, gets no
    # bonus. The bonus is still a separate "bonus" ledger row and still
    # does NOT add to the turnover target (server-side, steps 30/33).
    # --- 33a. Client knows whether this account has deposited ---
    html = replace_once(
        html,
        """      matches: [],
      spin: null,""",
        """      matches: [],
      hasDeposited: false,
      spin: null,""",
        "S.hasDeposited initial state",
    )
    html = replace_once(
        html,
        "      S.profile.payoutMethod = p.payoutMethod; S.profile.payoutNumber = p.payoutNumber;",
        """      S.profile.payoutMethod = p.payoutMethod; S.profile.payoutNumber = p.payoutNumber;
      S.hasDeposited = !!p.hasDeposited;""",
        "applyProfile stores hasDeposited",
    )
    # --- 33b. First-deposit bonus preview helper (tiered, fixed) ---
    html = replace_once(
        html,
        "    /* ================= Nagad send-money popup ================= */",
        """    /* First-deposit bonus preview (tiered, FIXED): first approved
       topup of 300 → +100, 500 → +200, 1000 → +500. Any other amount,
       and every later topup, gets no bonus. The server is authoritative
       at approval time; this is only the preview before submit. */
    function firstDepositBonus(amt) {
      if (S.hasDeposited) return 0;
      if (amt === 300) return 100;
      if (amt === 500) return 200;
      if (amt === 1000) return 500;
      return 0;
    }
    /* ================= Nagad send-money popup ================= */""",
        "firstDepositBonus helper",
    )
    # --- 33c. Popup previews: tiered bonus, line hides when none ---
    # Nagad static default (300, first deposit): +100 / 400.
    html = replace_once(
        html,
        """🎁 বোনাস +<b class="num" id="nagadBonus">45</b> কয়েন — মোট <b class="num" id="nagadTotal">345</b> কয়েন পাবে""",
        """🎁 বোনাস +<b class="num" id="nagadBonus">100</b> কয়েন — মোট <b class="num" id="nagadTotal">400</b> কয়েন পাবে""",
        "nagad popup bonus static default",
    )
    html = replace_once(
        html,
        """      $("nagadAmt").textContent = amt;
      var _nb = Math.ceil(amt * 0.15);
      if ($("nagadBonus")) { $("nagadBonus").textContent = _nb; $("nagadTotal").textContent = amt + _nb; }""",
        """      $("nagadAmt").textContent = amt;
      var _nb = firstDepositBonus(amt);
      if ($("nagadBonusLine")) $("nagadBonusLine").style.display = _nb > 0 ? "" : "none";
      if ($("nagadBonus")) { $("nagadBonus").textContent = _nb; $("nagadTotal").textContent = amt + _nb; }""",
        "nagad popup bonus JS",
    )
    # bKash static default (300, first deposit): +100 / 400.
    html = replace_once(
        html,
        """🎁 বোনাস +<b class="num" id="bkashBonus">45</b> কয়েন — মোট <b class="num" id="bkashTotal">345</b> কয়েন পাবে""",
        """🎁 বোনাস +<b class="num" id="bkashBonus">100</b> কয়েন — মোট <b class="num" id="bkashTotal">400</b> কয়েন পাবে""",
        "bkash popup bonus static default",
    )
    html = replace_once(
        html,
        """      $("bkashAmt").textContent = amt;
      var _bb = Math.ceil(amt * 0.15);
      if ($("bkashBonus")) { $("bkashBonus").textContent = _bb; $("bkashTotal").textContent = amt + _bb; }""",
        """      $("bkashAmt").textContent = amt;
      var _bb = firstDepositBonus(amt);
      if ($("bkashBonusLine")) $("bkashBonusLine").style.display = _bb > 0 ? "" : "none";
      if ($("bkashBonus")) { $("bkashBonus").textContent = _bb; $("bkashTotal").textContent = amt + _bb; }""",
        "bkash popup bonus JS",
    )
    # --- 33d. "My Topup Requests": a 0 bonus shows no bonus tag ---
    html = replace_once(
        html,
        """(r.bonus != null ? ' · 🎁 +' + r.bonus + ' বোনাস' : "")""",
        """(r.bonus > 0 ? ' · 🎁 +' + r.bonus + ' বোনাস' : "")""",
        "my topups hide zero bonus",
    )
    # No 15% deposit-bonus math may survive in the built player shell.
    # (blip() sound volumes of 0.15 and the CSS 115% shine are
    # unrelated and stay; the spin wheel's "15%" odds live in
    # src/spin.js, not in this file.)
    if "amt * 0.15" in html or "Math.ceil(amt * 0.15)" in html:
        print("FAIL: step 33: stale 15% deposit-bonus math still present")
        sys.exit(1)

    # ---- 34. Home banner carousel (auto-sliding, 3 slides) ----
    # The user (2026-12-01 01:19) sent 3 casino-style reference banners
    # (glossy teal/green + gold, bold Bangla headline, gold pills, art on
    # the right, dots at the bottom) and wants the same STYLE at the top
    # of Home, above the Carrom card. Style only: the design is original
    # (CSS/SVG art from the game's own coins, wheel and board — no copied
    # photos) and the numbers are the USER'S own: first-deposit tiers
    # 300 → +100, 500 → +200, 1000 → +500 (never the reference's
    # "100% / 25000"), Refer & Earn 150 bonus, Spin Wheel grand prize
    # 10000. Slides: 1 → Add Coins, 2 → Refer & Earn, 3 → Spin Wheel.
    # Auto-advance every 4.5s, dots + swipe + tap-to-open; auto-advance
    # pauses while the finger is down.
    # --- 34a. Carousel CSS (glossy teal/green + gold, like the refs) ---
    html = replace_once(
        html,
        "      .game-card.spin { background: linear-gradient(135deg, #3d1a5c 0%, #7b2fbe 55%, #2a0a45 130%); }",
        """      .game-card.spin { background: linear-gradient(135deg, #3d1a5c 0%, #7b2fbe 55%, #2a0a45 130%); }
      /* ---------- Home banner carousel ---------- */
      .banner-carousel { position: relative; overflow: hidden; border-radius: 20px; margin-bottom: 16px; box-shadow: 0 10px 24px rgba(6,60,44,.25); touch-action: pan-y; }
      .banner-track { display: flex; transition: transform .5s ease; }
      .banner-slide { flex: 0 0 100%; min-height: 148px; position: relative; overflow: hidden; display: flex; align-items: center; gap: 8px; padding: 18px 18px 28px; color: #fff; cursor: pointer; }
      .banner-slide::before { content: ""; position: absolute; inset: 0; background: radial-gradient(120% 130% at 12% -20%, rgba(255,255,255,.35), transparent 55%); pointer-events: none; }
      .banner-bonus { background: linear-gradient(120deg, #0a5c46 0%, #0e9f7a 48%, #0b7a5f 100%); }
      .banner-refer { background: linear-gradient(120deg, #0a4d5c 0%, #0e8a9f 48%, #0a5c46 100%); }
      .banner-spin { background: linear-gradient(120deg, #3d1a5c 0%, #7b2fbe 50%, #0a5c46 110%); }
      .banner-text { position: relative; flex: 1; min-width: 0; }
      .banner-kicker { font-size: .8rem; font-weight: 800; letter-spacing: .04em; color: #ffe9a8; margin-bottom: 4px; }
      .banner-head { font-size: 1.35rem; font-weight: 800; line-height: 1.25; text-shadow: 0 2px 10px rgba(0,0,0,.35); }
      .banner-sub { font-size: .9rem; font-weight: 600; color: rgba(255,255,255,.92); margin-top: 3px; }
      .banner-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
      .banner-pill { background: linear-gradient(180deg, #ffe9a8, var(--gold) 60%, #d99a06); color: #231a02; font-weight: 800; font-size: .82rem; border-radius: 999px; padding: 4px 10px; box-shadow: 0 2px 6px rgba(0,0,0,.25); white-space: nowrap; }
      .banner-art { position: relative; flex: 0 0 96px; width: 96px; height: 96px; filter: drop-shadow(0 6px 10px rgba(0,0,0,.3)); }
      .banner-dots { position: absolute; left: 0; right: 0; bottom: 8px; display: flex; justify-content: center; gap: 6px; z-index: 2; }
      .banner-dot { width: 8px; height: 8px; border-radius: 999px; border: none; padding: 0; background: rgba(255,255,255,.45); cursor: pointer; transition: width .25s ease, background .25s ease; }
      .banner-dot.on { width: 22px; background: var(--gold); }
      @media (prefers-reduced-motion: reduce) { .banner-track { transition: none; } }""",
        "banner carousel CSS",
    )
    # --- 34b. Carousel HTML at the top of Home, above the Carrom card ---
    html = replace_once(
        html,
        """        </div>

        <div class="games-label">🎮 Games</div>""",
        """        </div>

        <div class="banner-carousel" id="bannerCarousel" aria-roledescription="carousel" aria-label="অফার">
          <div class="banner-track" id="bannerTrack">
            <article class="banner-slide banner-bonus" data-nav="rewards" tabindex="0" role="group" aria-roledescription="slide" aria-label="১ / ৩">
              <div class="banner-text">
                <div class="banner-kicker">🎁 প্রথম ডিপোজিট বোনাস</div>
                <div class="banner-head">প্রথম টপআপেই বোনাস!</div>
                <div class="banner-pills"><span class="banner-pill">৩০০ → +১০০</span><span class="banner-pill">৫০০ → +২০০</span><span class="banner-pill">১০০০ → +৫০০</span></div>
              </div>
              <svg class="banner-art" viewBox="0 0 110 110" aria-hidden="true">
                <defs><radialGradient id="bnGoldA" cx="35%" cy="30%" r="80%"><stop offset="0%" stop-color="#ffe9a8"/><stop offset="55%" stop-color="#f5b90d"/><stop offset="100%" stop-color="#c47f06"/></radialGradient></defs>
                <circle cx="34" cy="74" r="23" fill="url(#bnGoldA)" stroke="#8a5c00" stroke-width="2"/>
                <circle cx="34" cy="74" r="16" fill="none" stroke="#fff3c4" stroke-width="2" opacity=".7"/>
                <circle cx="76" cy="62" r="27" fill="url(#bnGoldA)" stroke="#8a5c00" stroke-width="2"/>
                <circle cx="76" cy="62" r="19" fill="none" stroke="#fff3c4" stroke-width="2" opacity=".7"/>
                <text x="76" y="71" text-anchor="middle" font-size="25" font-weight="800" fill="#7a5200">৳</text>
                <circle cx="62" cy="26" r="12" fill="url(#bnGoldA)" stroke="#8a5c00" stroke-width="2"/>
                <path d="M102 16 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 z" fill="#fff3c4"/>
                <path d="M12 30 l1.6 5 5 1.6 -5 1.6 -1.6 5 -1.6 -5 -5 -1.6 5 -1.6 z" fill="#fff3c4"/>
              </svg>
            </article>
            <article class="banner-slide banner-refer" data-nav="refer" tabindex="0" role="group" aria-roledescription="slide" aria-label="২ / ৩">
              <div class="banner-text">
                <div class="banner-kicker">👥 Refer &amp; Earn</div>
                <div class="banner-head">বন্ধুকে রেফার করো</div>
                <div class="banner-sub">বন্ধুর ৩০০+ টপআপে তুমি পাবে</div>
                <div class="banner-pills"><span class="banner-pill">🎁 ১৫০ বোনাস</span></div>
              </div>
              <svg class="banner-art" viewBox="0 0 110 110" aria-hidden="true">
                <defs><radialGradient id="bnGoldB" cx="35%" cy="30%" r="80%"><stop offset="0%" stop-color="#ffe9a8"/><stop offset="55%" stop-color="#f5b90d"/><stop offset="100%" stop-color="#c47f06"/></radialGradient></defs>
                <circle cx="36" cy="40" r="15" fill="#e8f6f0"/>
                <path d="M14 98 Q14 68 36 68 Q58 68 58 98 Z" fill="#e8f6f0"/>
                <circle cx="78" cy="62" r="24" fill="url(#bnGoldB)" stroke="#8a5c00" stroke-width="2"/>
                <circle cx="78" cy="62" r="17" fill="none" stroke="#fff3c4" stroke-width="2" opacity=".7"/>
                <text x="78" y="70" text-anchor="middle" font-size="22" font-weight="800" fill="#7a5200">৳</text>
                <circle cx="60" cy="26" r="12" fill="url(#bnGoldB)" stroke="#8a5c00" stroke-width="2"/>
                <text x="60" y="31" text-anchor="middle" font-size="15" font-weight="800" fill="#7a5200">+</text>
              </svg>
            </article>
            <article class="banner-slide banner-spin" data-nav="spin" tabindex="0" role="group" aria-roledescription="slide" aria-label="৩ / ৩">
              <div class="banner-text">
                <div class="banner-kicker">🎡 Spin Wheel</div>
                <div class="banner-head">ফ্রি স্পিন জিতে নাও!</div>
                <div class="banner-sub">২০০০ টাকার বেটে ১ ফ্রি স্পিন</div>
                <div class="banner-pills"><span class="banner-pill">🏆 গ্র্যান্ড প্রাইজ ১০০০০</span></div>
              </div>
              <svg class="banner-art" viewBox="0 0 110 110" aria-hidden="true">
                <circle cx="55" cy="58" r="46" fill="#2a0a45"/>
                <path d="M55 58 L101 58 L88 91 Z" fill="#f5b90d"/>
                <path d="M55 58 L88 91 L55 104 Z" fill="#d93a2b"/>
                <path d="M55 58 L55 104 L22 91 Z" fill="#7b2fbe"/>
                <path d="M55 58 L22 91 L9 58 Z" fill="#2fbf71"/>
                <path d="M55 58 L9 58 L22 25 Z" fill="#2f7fbf"/>
                <path d="M55 58 L22 25 L55 12 Z" fill="#f08a1d"/>
                <path d="M55 58 L55 12 L88 25 Z" fill="#0e9f7a"/>
                <path d="M55 58 L88 25 L101 58 Z" fill="#9aa0a6"/>
                <circle cx="55" cy="58" r="46" fill="none" stroke="#f5b90d" stroke-width="3"/>
                <circle cx="55" cy="58" r="12" fill="#f5b90d" stroke="#8a5c00" stroke-width="2"/>
                <path d="M55 4 L48 16 L62 16 Z" fill="#f5b90d"/>
              </svg>
            </article>
          </div>
          <div class="banner-dots" id="bannerDots">
            <button type="button" class="banner-dot on" data-dot="0" aria-label="স্লাইড ১"></button>
            <button type="button" class="banner-dot" data-dot="1" aria-label="স্লাইড ২"></button>
            <button type="button" class="banner-dot" data-dot="2" aria-label="স্লাইড ৩"></button>
          </div>
        </div>

        <div class="games-label">🎮 Games</div>""",
        "banner carousel HTML",
    )
    # --- 34c. Carousel behaviour: auto-advance, dots, swipe, tap ---
    html = replace_once(
        html,
        '    $("coinPlus").addEventListener("click", () => showView("rewards"));',
        """    $("coinPlus").addEventListener("click", () => showView("rewards"));

    /* ================= Home banner carousel ================= */
    /* 3 slides, auto-advance every 4.5s, dots + swipe + tap-to-open.
       Slide 1 → Add Coins (first-deposit bonus), slide 2 → Refer &
       Earn, slide 3 → Spin Wheel. A tap is a short touch with almost
       no movement; a sideways swipe changes the slide instead. The
       auto-advance pauses while the finger is down and resumes after.
       Dots are real buttons, so a dot tap must not also count as a
       slide tap (guarded by the .banner-dots closest() check). */
    const bannerTrack = $("bannerTrack"), bannerDots = document.querySelectorAll("#bannerDots .banner-dot");
    let bannerIdx = 0, bannerTimer = null, bannerDown = null;
    const BANNER_N = 3, BANNER_MS = 4500;
    const bannerReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function bannerGo(i, user) {
      bannerIdx = ((i % BANNER_N) + BANNER_N) % BANNER_N;
      if (bannerTrack) bannerTrack.style.transform = "translateX(-" + (bannerIdx * 100) + "%)";
      bannerDots.forEach((d, k) => d.classList.toggle("on", k === bannerIdx));
      if (user) bannerRestart();
    }
    function bannerRestart() {
      if (bannerTimer) { clearInterval(bannerTimer); bannerTimer = null; }
      if (!bannerReduced) bannerTimer = setInterval(() => bannerGo(bannerIdx + 1), BANNER_MS);
    }
    function bannerNav(i) { showView(["rewards", "refer", "spin"][i]); }
    bannerDots.forEach(d => d.addEventListener("click", () => bannerGo(+d.dataset.dot, true)));
    const bannerCarousel = $("bannerCarousel");
    if (bannerCarousel) {
      bannerCarousel.addEventListener("pointerdown", (e) => {
        bannerDown = { x: e.clientX, y: e.clientY, t: Date.now() };
        if (bannerTimer) { clearInterval(bannerTimer); bannerTimer = null; }
      });
      bannerCarousel.addEventListener("pointerup", (e) => {
        if (!bannerDown) return;
        const dx = e.clientX - bannerDown.x, dy = e.clientY - bannerDown.y;
        const dt = Date.now() - bannerDown.t; bannerDown = null;
        if (e.target.closest(".banner-dots")) { bannerRestart(); return; }
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
          bannerGo(bannerIdx + (dx < 0 ? 1 : -1), true);
        } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 600) {
          bannerNav(bannerIdx);
        } else {
          bannerRestart();
        }
      });
      bannerCarousel.addEventListener("pointercancel", () => { bannerDown = null; bannerRestart(); });
      bannerCarousel.addEventListener("pointerleave", () => { if (bannerDown) { bannerDown = null; bannerRestart(); } });
      bannerCarousel.addEventListener("keydown", (e) => {
        if (e.target.classList && e.target.classList.contains("banner-slide") && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault(); bannerNav(bannerIdx);
        }
      });
    }
    bannerRestart();""",
        "banner carousel JS",
    )
    # The carousel must be exactly 3 slides + 3 dots, and the reference
    # banner's "100% / 25000" numbers must never appear in the shell.
    if html.count('class="banner-slide ') != 3 or html.count('class="banner-dot ') + html.count('class="banner-dot"') != 3:
        print("FAIL: step 34: carousel slide/dot count wrong")
        sys.exit(1)
    if "১০০%" in html or "২৫০০০" in html or "100% বোনাস" in html:
        print("FAIL: step 34: reference banner numbers present in shell")
        sys.exit(1)
    # ---- 35. Live winners ticker (real events only) ----
    # The user (2026-12-01 01:24) wants a small toast/pill popping up
    # every few seconds in the gap between the Carrom card and the Spin
    # Wheel card on Home — "017*****08 5000 tk jitechen",
    # "018*****76 10000 tk withdraw diyechen". REAL DATA ONLY (same
    # standing as the fair-bot refusal): the ticker shows ONLY real
    # server events — finished match wins (prize = 2x entry) and
    # admin-confirmed COMPLETED withdraws (money actually sent). Numbers
    # are masked server-side (first 3 + ***** + last 2); the client
    # never sees a full number and nothing is ever invented — with no
    # real events the ticker stays completely hidden. Style: gold/green
    # pill matching the game, coin icon, slide-up/fade, one event every
    # 4s, re-polled every 30s; the cycle runs only while Home is shown.
    # --- 35a. Ticker CSS (gold/green pill, slide-up/fade) ---
    html = replace_once(
        html,
        "      @media (prefers-reduced-motion: reduce) { .banner-track { transition: none; } }",
        """      @media (prefers-reduced-motion: reduce) { .banner-track { transition: none; } }
      /* ---------- Live winners ticker ---------- */
      .winners-ticker { display: none; margin: 2px 0 16px; justify-content: center; }
      .winners-ticker.show { display: flex; }
      .winners-pill { display: flex; align-items: center; gap: 8px; max-width: 100%; background: linear-gradient(120deg, #0a5c46 0%, #0e9f7a 55%, #0b7a5f 100%); border: 1px solid rgba(245,185,13,.65); border-radius: 999px; padding: 8px 14px; color: #fff; font-weight: 700; font-size: .92rem; box-shadow: 0 6px 16px rgba(6,60,44,.25); }
      .winners-coin { flex: 0 0 auto; width: 22px; height: 22px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffe9a8, #f5b90d 55%, #c47f06); color: #7a5200; font-weight: 800; font-size: .8rem; display: flex; align-items: center; justify-content: center; }
      .winners-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .winners-pill.swap { animation: winnersIn .45s ease; }
      @keyframes winnersIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      @media (prefers-reduced-motion: reduce) { .winners-pill.swap { animation: none; } }""",
        "winners ticker CSS",
    )
    # --- 35b. Ticker HTML between the Carrom card and the Spin card ---
    html = replace_once(
        html,
        """          <button class="btn btn-gold" data-find="carrom">Find a match</button>
        </div>

        <div class="game-card spin">""",
        """          <button class="btn btn-gold" data-find="carrom">Find a match</button>
        </div>

        <div class="winners-ticker" id="winnersTicker" aria-live="polite">
          <div class="winners-pill" id="winnersPill"><span class="winners-coin" aria-hidden="true">৳</span><span class="winners-text" id="winnersText"></span></div>
        </div>

        <div class="game-card spin">""",
        "winners ticker HTML",
    )
    # --- 35c. Ticker behaviour: fetch, cycle, poll, hide when empty ---
    html = replace_once(
        html,
        """    bannerRestart();

    /* ================= Edit profile ================= */""",
        """    bannerRestart();

    /* ================= Live winners ticker ================= */
    /* Real events only: the server's recentEvents returns finished
       match wins (prize = 2x entry) and admin-paid withdraws, with the
       number already masked server-side. Nothing is ever invented here
       — with no real events the ticker stays hidden. One event every
       4s, re-polled every 30s so new wins/withdraws appear without a
       reload. The cycle runs only while Home is shown. */
    let winnersEvents = [], winnersIdx = 0, winnersTimer = null, winnersPoll = null;
    const TICKER_MS = 4000, TICKER_POLL_MS = 30000;
    function winnersShow(i) {
      const wrap = $("winnersTicker"), pill = $("winnersPill"), txt = $("winnersText");
      if (!wrap || !pill || !txt || !winnersEvents.length) return;
      const ev = winnersEvents[i % winnersEvents.length];
      txt.textContent = ev.masked + " " + ev.amount + " tk " + (ev.type === "win" ? "জিতেছেন" : "withdraw দিয়েছেন");
      pill.classList.remove("swap"); void pill.offsetWidth; pill.classList.add("swap");
      wrap.classList.add("show");
    }
    function winnersCycle() {
      if (!winnersEvents.length) return;
      winnersIdx = (winnersIdx + 1) % winnersEvents.length;
      winnersShow(winnersIdx);
    }
    function winnersStop() {
      if (winnersTimer) { clearInterval(winnersTimer); winnersTimer = null; }
      if (winnersPoll) { clearInterval(winnersPoll); winnersPoll = null; }
    }
    function winnersStart() {
      winnersStop();
      if (!winnersEvents.length) return;
      winnersShow(winnersIdx % winnersEvents.length);
      winnersTimer = setInterval(winnersCycle, TICKER_MS);
      winnersPoll = setInterval(refreshWinners, TICKER_POLL_MS);
    }
    function refreshWinners() {
      return window.LC_API.call("recentEvents", {}).then(function (d) {
        winnersEvents = (d && d.events) || [];
        if (winnersIdx >= winnersEvents.length) winnersIdx = 0;
        if (!winnersEvents.length) {
          const wrap = $("winnersTicker");
          if (wrap) wrap.classList.remove("show");
          winnersStop();
          return d;
        }
        winnersStart();
        return d;
      }).catch(function () { /* ticker stays as shown on error */ });
    }

    /* ================= Edit profile ================= */""",
        "winners ticker JS",
    )
    # --- 35d. Load the ticker on Home (and stop it when leaving Home) ---
    html = replace_once(
        html,
        '      if ((id === "home" || id === "spin") && window.LC_API.getToken()) refreshSpin();',
        """      if ((id === "home" || id === "spin") && window.LC_API.getToken()) refreshSpin();
      if (id === "home" && window.LC_API.getToken()) refreshWinners(); else winnersStop();""",
        "winners ticker on showView home",
    )
    # --- 35e. Load the ticker on login/restore, next to the spins ---
    html = replace_once(
        html,
        '        refreshSpin().catch(function () { /* spins stay as shown */ });',
        """        refreshSpin().catch(function () { /* spins stay as shown */ });
        refreshWinners().catch(function () { /* ticker stays hidden */ });""",
        "winners ticker on enterApp",
    )
    # The ticker must exist exactly once, sit between the Carrom card and
    # the Spin card, and carry no hardcoded example number — a fake
    # "017*****08" in the shell would be a fabricated event.
    if html.count('id="winnersTicker"') != 1 or html.count('id="winnersText"') != 1:
        print("FAIL: step 35: winners ticker element missing/duplicated")
        sys.exit(1)
    _ci = html.find('class="game-card carrom"')
    _ti = html.find('id="winnersTicker"')
    _si = html.find('class="game-card spin"')
    if not (0 < _ci < _ti < _si):
        print("FAIL: step 35: ticker is not between the Carrom and Spin cards")
        sys.exit(1)
    if "017*****08" in html or "018*****76" in html:
        print("FAIL: step 35: hardcoded fake ticker number in shell")
        sys.exit(1)

    # ---- 36. Remove the two user-marked sections (2026-12-01) ----
    # (1) Spin screen: the "পুরস্কার ও সম্ভাবনা" odds table and the
    # "তোমার সাম্প্রতিক স্পিন" recent-spins list are gone. The wheel,
    # the SPIN button and the no-spins note stay. (The user asked for
    # the odds table on 2026-11-30 and removed it himself — final.)
    # (2) Home: the green greeting/welcome card ("আসসালামু আলাইকুম,
    # Alex / আজ Carrom খেলবে?" + LEVEL box) is gone, so the banner
    # carousel is now the very top of Home. Games/Carrom/Spin cards,
    # the ticker and the bottom nav stay.
    # --- 36a. Spin view HTML: drop the odds table + recent spins ---
    html = replace_once(
        html,
        """        </div>
        <div class="sec-label">পুরস্কার ও সম্ভাবনা</div>
        <table class="odds-table" id="spinOddsTable"></table>
        <div class="sec-label">তোমার সাম্প্রতিক স্পিন</div>
        <div id="spinRecentList"></div>
      </section>""",
        """        </div>
      </section>""",
        "spin: remove odds table + recent spins",
    )
    # --- 36b. Odds-table CSS (now unused) ---
    html = replace_once(
        html,
        """      .odds-table { width: 100%; border-collapse: collapse; font-size: .92rem; }
      .odds-table th, .odds-table td { padding: 7px 8px; border-bottom: 1px solid var(--line); text-align: left; }
      .odds-table th { color: var(--ink-faint); font-size: .78rem; text-transform: uppercase; letter-spacing: .06em; }
      .odds-table td.num { text-align: right; font-weight: 700; }
      .odds-dot { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-right: 7px; vertical-align: -1px; }
""",
        "",
        "spin: remove odds-table CSS",
    )
    # --- 36c. Spin JS: drop the odds render + the recent-spins call ---
    html = remove_span(
        html,
        '      if ($("spinOddsTable")) {',
        "      drawSpinWheel();",
        "spin: remove odds render",
    )
    # --- 36d. Spin JS: drop the renderSpinRecent function entirely ---
    html = remove_span(
        html,
        "    function renderSpinRecent() {",
        '    if ($("spinBtn"))',
        "spin: remove renderSpinRecent",
    )
    # --- 36e. refreshActivity: drop the renderSpinRecent call ---
    html = replace_once(
        html,
        '        if (typeof renderSpinRecent === "function") renderSpinRecent();\n',
        "",
        "spin: remove renderSpinRecent call in refreshActivity",
    )
    # --- 36f. Spin JS header comment: no odds table any more ---
    html = replace_once(
        html,
        """       wheel to land on the segment the server returned. The odds in
       the table below the wheel are the server's weights (grand
       prizes 1 in 10,000 each). */""",
        """       wheel to land on the segment the server returned. No odds
       table is shown on this screen (removed 2026-12-01). */""",
        "spin: fix stale odds-table comment",
    )
    # --- 36g. Home HTML: drop the whole greeting/welcome card ---
    html = remove_span(
        html,
        '        <div class="welcome">',
        '        <div class="banner-carousel"',
        "home: remove greeting card",
    )
    # --- 36h. Welcome CSS (now unused) ---
    html = remove_span(
        html,
        "      /* Welcome banner */",
        "      /* Section heading on home */",
        "home: remove welcome CSS",
    )
    # --- 36i. Welcome sync: keep only the Add Coins balance sync ---
    html = replace_once(
        html,
        """    /* Keep the home welcome banner in sync with the saved profile */
    (function () {
      function syncWelcome() {
        try {
          var wn = document.getElementById("welcomeName");
          if (!wn) return;
          wn.textContent = S.profile.name;
          document.getElementById("welcomeLevel").textContent = S.level || levelOf(S.xp);
          var _into = (typeof S.xpInto === "number") ? S.xpInto : (S.xp % 200);
          document.getElementById("welcomeXpFill").style.width = ((_into / (S.xpNext || 200)) * 100) + "%";
          var bal = document.getElementById("addCoinBalance");
          if (bal) bal.textContent = S.coins;
        } catch (e) { /* state not ready yet */ }
      }
      syncWelcome();
      setInterval(syncWelcome, 600);
    })();""",
        """    /* Keep the Add Coins balance in sync with the saved profile.
       (The home welcome card was removed 2026-12-01, step 36.) */
    (function () {
      function syncCoinBalance() {
        try {
          var bal = document.getElementById("addCoinBalance");
          if (bal) bal.textContent = S.coins;
        } catch (e) { /* state not ready yet */ }
      }
      syncCoinBalance();
      setInterval(syncCoinBalance, 600);
    })();""",
        "home: trim welcome sync to balance only",
    )
    # --- 36j. Guards: removed sections gone, kept elements present ---
    for _gone in (
        'id="spinOddsTable"', 'id="spinRecentList"',
        "পুরস্কার ও সম্ভাবনা", "তোমার সাম্প্রতিক স্পিন",
        "renderSpinRecent", 'class="welcome"', 'id="welcomeName"',
        'id="welcomeLevel"', 'id="welcomeXpFill"', "syncWelcome",
        "odds-table", "odds-dot",
    ):
        if _gone in html:
            print(f"FAIL: step 36: removed section still present: {_gone}")
            sys.exit(1)
    for _kept in (
        'id="spinCanvas"', 'id="spinBtn"', 'id="spinLockedNote"',
        "এখন কোনো ফ্রি স্পিন নেই", 'id="bannerCarousel"',
        'class="game-card carrom"', 'class="game-card spin"',
        'id="winnersTicker"', 'id="bottomNav"', 'id="addCoinBalance"',
    ):
        if _kept not in html:
            print(f"FAIL: step 36: kept element missing: {_kept}")
            sys.exit(1)
    # The banner carousel is now the first element inside #view-home.
    if 'id="view-home">\n        <div class="banner-carousel"' not in html:
        print("FAIL: step 36: banner carousel is not the first element on Home")
        sys.exit(1)

    # ---- 37. Currency word: "coin"/"কয়েন" -> "taka"/"টাকা" ----
    # The user (2026-12-01 01:39): every visible "coin"/"কয়েন" in the
    # game must read "taka"/"টাকা" — balance, entry fees, win amounts,
    # spin prizes, topup, withdraw, history, refer bonus, banner, the
    # ticker ("5000 টাকা জিতেছেন"). The gold coin icon (C badge) stays
    # as a visual; only the WORD changes. Internal identifiers stay:
    # the DB `coins` column, `S.coins`/`user.coins`, `applyCoinChange`,
    # `COIN_R`, `carromSetupCoins`, CSS classes (`coin-ic`, `coin-dot`,
    # `coin-pill`, `winners-coin`) and JS comments — renaming those
    # would break the API/database/styles. One exception to the plain
    # swap: the help text about the CARROM PIECES ("নিজের রঙের কয়েন")
    # is not currency — the pieces are গুটি in Bangla, so those three
    # lines say গুটি ("নিজের রঙের টাকা পকেটে ফেললে" would be nonsense).
    # --- 37a. Carrom pieces are গুটি, not টাকা ---
    html = replace_once(
        html,
        "নিজের রঙের কয়েন পকেটে ফেললে ১০ পয়েন্ট আর আবার শট। লাল কয়েন পকেটে ফেললেও ১০ পয়েন্ট আর আবার শট।",
        "নিজের রঙের গুটি পকেটে ফেললে ১০ পয়েন্ট আর আবার শট। লাল গুটি পকেটে ফেললেও ১০ পয়েন্ট আর আবার শট।",
        "help: carrom pieces are গুটি (1)",
    )
    html = replace_once(
        html,
        "স্ট্রাইকার পকেটে পড়লে ফাউল — নিজের একটা কয়েন বোর্ডে ফিরে আসবে আর পালা চলে যাবে।",
        "স্ট্রাইকার পকেটে পড়লে ফাউল — নিজের একটা গুটি বোর্ডে ফিরে আসবে আর পালা চলে যাবে।",
        "help: carrom pieces are গুটি (2)",
    )
    html = replace_once(
        html,
        "লাল কয়েন না ফেলা পর্যন্ত ম্যাচ শেষ হবে না — লাল ক্লিয়ার করার পর নিজের সব কয়েন শেষ করলেই ম্যাচ শেষ; বেশি পয়েন্ট পেলেই জয়।",
        "লাল গুটি না ফেলা পর্যন্ত ম্যাচ শেষ হবে না — লাল ক্লিয়ার করার পর নিজের সব গুটি শেষ করলেই ম্যাচ শেষ; বেশি পয়েন্ট পেলেই জয়।",
        "help: carrom pieces are গুটি (3)",
    )
    # --- 37b. Suffixed forms first (so the bare swap can't eat them) ---
    html = replace_all(html, "কয়েনের", "টাকার", "কয়েনের -> টাকার", expect=1)
    html = replace_all(html, "কয়েনগুলো", "টাকাগুলো", "কয়েনগুলো -> টাকাগুলো", expect=1)
    # --- 37c. Bare "কয়েন" -> "টাকা" everywhere else ---
    # 57 "কয়েন" substrings in the step-36 build: 5 became গুটি above,
    # 1 was "কয়েনের", 1 was "কয়েনগুলো" — 50 remain.
    html = replace_all(html, "কয়েন", "টাকা", "কয়েন -> টাকা", expect=50)
    # --- 37d. Visible English "coin"/"coins" fragments ---
    # (Identifiers like S.coins / COIN_R / coin-ic and JS comments are
    # NOT touched — only the fragments a player can actually see.)
    html = replace_all(html, " coins · ", " টাকা · ", "coins-dot -> taka-dot", expect=3)
    html = replace_all(html, '+ " coins"', '+ " টাকা"', '+" coins" -> +" taka"', expect=2)
    html = replace_once(html, "<small>coins</small>", "<small>taka</small>", "small coins -> taka")
    html = replace_all(html, '<span class="topup-unit">coins</span>', '<span class="topup-unit">taka</span>', "topup-unit coins -> taka", expect=2)
    html = replace_all(html, " coins টপআপের জন্য", " টাকা টপআপের জন্য", "coins topup -> taka topup", expect=2)
    html = replace_all(html, " coins-এর ", " টাকার ", "coins-er -> takar", expect=2)
    html = replace_all(html, "Add coins", "Add taka", "Add coins -> Add taka", expect=3)
    html = replace_once(html, "<h2>Add Coins</h2>", "<h2>Add Taka</h2>", "Add Coins heading -> Add Taka")
    html = replace_once(html, "পরিমাণ লিখে Add Coins চাপলে", "পরিমাণ লিখে Add Taka চাপলে", "Add Coins hint -> Add Taka")
    html = replace_once(html, 'id="topupBtn" style="min-height:50px; font-size:1.05rem;">Add Coins</button>', 'id="topupBtn" style="min-height:50px; font-size:1.05rem;">Add Taka</button>', "Add Coins button -> Add Taka")
    html = replace_once(html, "— Add Coins চাপলে টপআপ পপআপ খুলবে।", "— Add Taka চাপলে টপআপ পপআপ খুলবে।", "Add Coins hint 2 -> Add Taka")
    html = replace_once(html, "<h3>Coin Top Up</h3>", "<h3>Taka Top Up</h3>", "Coin Top Up -> Taka Top Up")
    html = replace_once(html, "<h3>🪙 Coins</h3>", "<h3>🪙 টাকা</h3>", "Coins help heading -> Taka")
    html = replace_once(html, 'aria-label="Coin balance"', 'aria-label="Taka balance"', "Coin balance aria -> Taka balance")
    # Ticker: "5000 tk জিতেছেন" -> "5000 টাকা জিতেছেন".
    html = replace_once(
        html,
        'txt.textContent = ev.masked + " " + ev.amount + " tk " + (ev.type === "win" ? "জিতেছেন" : "withdraw দিয়েছেন");',
        'txt.textContent = ev.masked + " " + ev.amount + " টাকা " + (ev.type === "win" ? "জিতেছেন" : "withdraw দিয়েছেন");',
        "ticker tk -> টাকা",
    )
    # --- 37e. Guards: no visible "coin"/"কয়েন" may remain ---
    # (Bare "Add Coins" is NOT guarded — it still appears in JS comments
    # like "shown in the Add Coins view"; only the visible fragments are
    # guarded, one by one.)
    if "কয়েন" in html:
        print("FAIL: step 37: visible 'কয়েন' still present")
        for i, line in enumerate(html.split("\n"), 1):
            if "কয়েন" in line:
                print(f"  line {i}: {line.strip()[:120]}")
        sys.exit(1)
    for _gone in (
        "<h2>Add Coins</h2>", "Add Coins চাপলে", ">Add Coins</button>",
        "<b>Add coins</b>", "Add coins থেকে", 'aria-label="Add coins"',
        "Coin Top Up", "Coins</h3>", "Coin balance", ">coins<",
        " coins · ", "coins-এর", '" coins"', " tk ", " coins টপআপ",
    ):
        if _gone in html:
            print(f"FAIL: step 37: visible coin wording still present: {_gone}")
            sys.exit(1)
    for _kept in (
        "জিতলে টাকা দ্বিগুণ", "টাকা হিস্ট্রি", "Add Taka",
        "নিজের রঙের গুটি", "টাকা কম!", "coin-ic", "coin-pill",
    ):
        if _kept not in html:
            print(f"FAIL: step 37: expected taka wording missing: {_kept}")
            sys.exit(1)

    # ---- 38. Ticker card is always visible (honest empty state) ----
    # The user (2026-12-01 01:52): "tumi web a just oi card ta add
    # koro asol win lagbe nah" — just add the card, no real win needed.
    # So the pill is now ALWAYS on Home: with real events it cycles
    # them exactly as before; with none it shows one honest line —
    # "🏆 এখনো win হয়নি — তুমিই প্রথম জিতো!" — with no number,
    # no name, no amount, nothing that could pass for a real win.
    # The hard rule is unchanged: NO fabricated/sample/demo/generated
    # entries anywhere in the game code, ever (same standing as the
    # rigged-bot and fake-ticker refusals). The empty state is a plain
    # honest message, not a fake event.
    # --- 38a. CSS: the ticker is always shown (no .show gate) ---
    html = replace_once(
        html,
        """      .winners-ticker { display: none; margin: 2px 0 16px; justify-content: center; }
      .winners-ticker.show { display: flex; }""",
        """      .winners-ticker { display: flex; margin: 2px 0 16px; justify-content: center; }""",
        "winners ticker always visible CSS",
    )
    # The empty-state line is long for a 375px phone — it ellipsised
    # ("জিতো!" cut off) at .92rem. Slightly smaller pill text so the
    # whole honest line fits on one line.
    html = replace_once(
        html,
        "font-weight: 700; font-size: .92rem; box-shadow: 0 6px 16px rgba(6,60,44,.25);",
        "font-weight: 700; font-size: .88rem; box-shadow: 0 6px 16px rgba(6,60,44,.25);",
        "winners pill font-size for the long empty line",
    )
    # --- 38b. HTML: the honest line is the pill's initial text, so the
    # card reads correctly even before the first recentEvents fetch ---
    html = replace_once(
        html,
        '<span class="winners-coin" aria-hidden="true">৳</span><span class="winners-text" id="winnersText"></span>',
        '<span class="winners-coin" aria-hidden="true">৳</span><span class="winners-text" id="winnersText">🏆 এখনো win হয়নি — তুমিই প্রথম জিতো!</span>',
        "winners ticker initial empty-state text",
    )
    # --- 38c. JS: show the honest line when there are no events, and
    # keep the 30s poll running so a first real event appears ---
    html = replace_once(
        html,
        """       — with no real events the ticker stays hidden. One event every
       4s, re-polled every 30s so new wins/withdraws appear without a
       reload. The cycle runs only while Home is shown. */""",
        """       — the card is ALWAYS visible now (step 38): with events it
       cycles them; with none it shows one honest line — no number,
       no name, no amount, nothing that could pass for a real win.
       One event every 4s, re-polled every 30s so new wins/withdraws
       appear without a reload. The cycle runs only while Home is shown. */""",
        "winners ticker JS comment",
    )
    html = replace_once(
        html,
        """    function winnersShow(i) {
      const wrap = $("winnersTicker"), pill = $("winnersPill"), txt = $("winnersText");
      if (!wrap || !pill || !txt || !winnersEvents.length) return;
      const ev = winnersEvents[i % winnersEvents.length];
      txt.textContent = ev.masked + " " + ev.amount + " টাকা " + (ev.type === "win" ? "জিতেছেন" : "withdraw দিয়েছেন");
      pill.classList.remove("swap"); void pill.offsetWidth; pill.classList.add("swap");
      wrap.classList.add("show");
    }""",
        """    const WINNERS_EMPTY = "🏆 এখনো win হয়নি — তুমিই প্রথম জিতো!";
    function winnersShow(i) {
      const pill = $("winnersPill"), txt = $("winnersText");
      if (!pill || !txt) return;
      if (!winnersEvents.length) {
        txt.textContent = WINNERS_EMPTY;
      } else {
        const ev = winnersEvents[i % winnersEvents.length];
        txt.textContent = ev.masked + " " + ev.amount + " টাকা " + (ev.type === "win" ? "জিতেছেন" : "withdraw দিয়েছেন");
      }
      pill.classList.remove("swap"); void pill.offsetWidth; pill.classList.add("swap");
    }""",
        "winnersShow empty state",
    )
    html = replace_once(
        html,
        """    function winnersStart() {
      winnersStop();
      if (!winnersEvents.length) return;
      winnersShow(winnersIdx % winnersEvents.length);
      winnersTimer = setInterval(winnersCycle, TICKER_MS);
      winnersPoll = setInterval(refreshWinners, TICKER_POLL_MS);
    }""",
        """    function winnersStart() {
      winnersStop();
      winnersShow(winnersIdx % Math.max(1, winnersEvents.length));
      if (winnersEvents.length) winnersTimer = setInterval(winnersCycle, TICKER_MS);
      winnersPoll = setInterval(refreshWinners, TICKER_POLL_MS);
    }""",
        "winnersStart always shows + polls",
    )
    html = replace_once(
        html,
        """    function refreshWinners() {
      return window.LC_API.call("recentEvents", {}).then(function (d) {
        winnersEvents = (d && d.events) || [];
        if (winnersIdx >= winnersEvents.length) winnersIdx = 0;
        if (!winnersEvents.length) {
          const wrap = $("winnersTicker");
          if (wrap) wrap.classList.remove("show");
          winnersStop();
          return d;
        }
        winnersStart();
        return d;
      }).catch(function () { /* ticker stays as shown on error */ });
    }""",
        """    function refreshWinners() {
      return window.LC_API.call("recentEvents", {}).then(function (d) {
        winnersEvents = (d && d.events) || [];
        if (winnersIdx >= winnersEvents.length) winnersIdx = 0;
        winnersStart();
        return d;
      }).catch(function () { /* ticker stays as shown on error */ });
    }""",
        "refreshWinners never hides",
    )
    html = replace_once(
        html,
        '        refreshWinners().catch(function () { /* ticker stays hidden */ });',
        '        refreshWinners().catch(function () { /* ticker shows its honest empty line */ });',
        "winners ticker on enterApp comment",
    )
    # --- 38d. Guards: always visible, honest line has no digits ---
    if ".winners-ticker { display: flex;" not in html:
        print("FAIL: step 38: winners ticker is not always visible")
        sys.exit(1)
    if ".winners-ticker.show" in html or 'wrap.classList.add("show")' in html:
        print("FAIL: step 38: stale .show gate still present on the ticker")
        sys.exit(1)
    _m38 = re.search(r'WINNERS_EMPTY = "([^"]*)"', html)
    if not _m38 or any(c.isdigit() for c in _m38.group(1)):
        print("FAIL: step 38: empty-state line missing or contains a digit")
        sys.exit(1)
    if 'id="winnersText">' + _m38.group(1) + "</span>" not in html:
        print("FAIL: step 38: empty-state line is not the pill's initial text")
        sys.exit(1)

    if "ludo" in html.lower():
        print("FAIL: ludo removal: 'ludo' still present after steps 19-20")
        for i, line in enumerate(html.split("\n"), 1):
            if "ludo" in line.lower():
                print(f"  line {i}: {line.strip()[:120]}")
        sys.exit(1)

    OUT.write_text(html, encoding="utf-8")
    print(f"OK: wrote {OUT} ({len(html)} chars)")


if __name__ == "__main__":
    main()

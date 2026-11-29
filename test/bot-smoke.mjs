// Headless smoke test for the advanced Carrom bot (NOT part of npm test).
//
// Slices the bot block AND the page's real physics (physicsStep /
// ballsMoving) out of public/index.html, runs them in a vm sandbox
// against fixed board positions, and reports:
//   1. which shot the bot picks on each position and why (top 3 by EV),
//   2. a Monte-Carlo make/foul rate for the picked shot, simulated with
//      the page's actual physics (200 trials per position).
//
// Usage: node test/bot-smoke.mjs

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "public", "index.html"), "utf8");

function slice(startMarker, endMarker, label) {
  const i = html.indexOf(startMarker);
  const j = html.indexOf(endMarker, i + startMarker.length);
  if (i === -1 || j === -1) throw new Error(`slice not found: ${label}`);
  return html.slice(i, j);
}

const botSrc = slice(
  "/* ==== ADVANCED BOT (start) ====",
  "/* ==== ADVANCED BOT (end) ==== */",
  "bot block",
);
const setupSrc = slice("    function carromSetupCoins() {", "    function resetStriker()", "setup");
const physicsSrc =
  slice("    function physicsStep() {", "    function resolveCarromTurn", "physicsStep") +
  slice("    function ballsMoving() {", "    function physicsStep() {", "ballsMoving");

// ---- sandbox: page globals the bot/physics need ----
const CW = 760;
const PLAY = { l: 46, t: 46, r: 714, b: 714 };
const POCKETS = [[62, 62], [698, 62], [62, 698], [698, 698]];
const POCKET_R = 27, COIN_R = 16, STRIKER_R = 21;
const BASE_Y = { you: 622, opp: 138 }, BASE_X = [150, 610];

function freshC(coins) {
  return {
    opp: { name: "Bot", level: 9 },
    coins: coins.map((c) => ({ ...c, vx: 0, vy: 0, active: true })),
    striker: { x: CW / 2, y: BASE_Y.opp, vx: 0, vy: 0, active: true },
    turn: "opp",
    score: { you: 20, opp: 10 },
    moving: false, over: false, shotPocketed: null,
  };
}

const ctx = {
  CW, PLAY, POCKETS, POCKET_R, COIN_R, STRIKER_R, BASE_Y, BASE_X,
  C: freshC([]),
  S: { inGame: "carrom" },
  blip: () => {},
  drawCarrom: () => {},
  carromShoot: () => {},
  resolveCarromTurn: () => {},
  setTimeout: (fn) => { fn(); return 0; },
  console,
  Math,
};
vm.createContext(ctx);
vm.runInContext(setupSrc, ctx);
vm.runInContext(physicsSrc, ctx);
vm.runInContext(botSrc, ctx);

function randn() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function coin(x, y, type) { return { x, y, vx: 0, vy: 0, type, active: true }; }

const positions = {
  "A opening setup": () => {
    ctx.C = freshC([]);
    ctx.C.coins = vm.runInContext("carromSetupCoins()", ctx);
    ctx.C.score = { you: 20, opp: 10 };
  },
  "B red near bottom-right pocket": () => {
    ctx.C = freshC([
      coin(620, 620, "R"), coin(500, 450, "B"), coin(300, 250, "B"),
      coin(300, 300, "W"), coin(450, 550, "W"), coin(200, 500, "W"),
    ]);
    ctx.C.score = { you: 20, opp: 10 };
  },
  "C blocked direct line": () => {
    ctx.C = freshC([
      coin(400, 400, "B"), coin(300, 500, "W"), // white sits on B(400,400)->(62,698)
      coin(550, 300, "B"), coin(250, 250, "W"), coin(620, 620, "R"),
    ]);
    ctx.C.score = { you: 20, opp: 10 };
  },
  "D foul trap (striker would follow into a pocket)": () => {
    ctx.C = freshC([
      coin(500, 600, "B"), coin(250, 300, "B"), coin(380, 380, "R"),
      coin(300, 300, "W"), coin(600, 300, "W"),
    ]);
    ctx.C.score = { you: 20, opp: 10 };
  },
  "E only shot is a foul trap": () => {
    ctx.C = freshC([
      coin(500, 600, "B"), coin(250, 250, "B"),
      coin(300, 300, "W"), coin(620, 300, "W"),
    ]);
    ctx.C.score = { you: 20, opp: 10 };
  },
};

function topCandidatesAll() {
  // Re-run the enumeration the bot does, returning ALL candidates by EV.
  const saved = ctx.C;
  const out = [];
  const myCoins = saved.coins.filter((c) => c.active && (c.type === "B" || c.type === "R"));
  for (const c of myCoins) {
    for (const pk of POCKETS) {
      const d = vm.runInContext("botEvalDirect", ctx)(c, pk);
      if (d) out.push(d);
      const b = vm.runInContext("botEvalBank", ctx)(c, pk);
      if (b) out.push(b);
    }
  }
  out.sort((a, b) => b.ev - a.ev);
  return out;
}

function simulateShot(pick, trials) {
  let made = 0, fouled = 0, otherMade = 0, nothing = 0;
  const target = pick.coin;
  const ti = ctx.C.coins.indexOf(target); // track by index, not by coords (a coin that merely moves is NOT pocketed)
  const pristine = ctx.C.coins.map((c) => ({ ...c }));
  for (let t = 0; t < trials; t++) {
    ctx.C.coins = pristine.map((c) => ({ ...c, vx: 0, vy: 0 }));
    ctx.C.striker = { x: pick.sx, y: BASE_Y.opp, vx: 0, vy: 0, active: true };
    ctx.C.shotPocketed = [];
    const ang = Math.atan2(pick.aimY - ctx.C.striker.y, pick.aimX - ctx.C.striker.x) + randn() * pick.sigma;
    ctx.C.striker.vx = Math.cos(ang) * pick.speed;
    ctx.C.striker.vy = Math.sin(ang) * pick.speed;
    let steps = 0;
    while (vm.runInContext("ballsMoving()", ctx) && steps < 5000) {
      vm.runInContext("physicsStep()", ctx);
      steps++;
    }
    const pk = ctx.C.shotPocketed || [];
    const targetGone = !ctx.C.coins[ti].active;
    const otherGone = ctx.C.coins.some((c, i) => i !== ti && !c.active);
    if (pk.includes("STRIKER")) fouled++;
    else if (targetGone) made++;
    else if (otherGone) otherMade++;
    else nothing++;
  }
  ctx.C.coins = pristine.map((c) => ({ ...c }));
  return { made, fouled, otherMade, nothing };
}

console.log("=== Advanced bot smoke test ===\n");
for (const [name, setup] of Object.entries(positions)) {
  setup();
  const pick = vm.runInContext("botChooseShot()", ctx);
  console.log(`--- ${name} ---`);
  if (!pick) { console.log("  bot picks: NOTHING (would pass the turn)\n"); continue; }
  console.log(`  bot picks: ${pick.reason} | kind=${pick.kind} speed=${pick.speed.toFixed(1)} sigma=${pick.sigma.toFixed(4)}`);
  console.log("  top 3 candidates:");
  for (const c of topCandidatesAll().slice(0, 3)) {
    console.log(`    EV=${c.ev.toFixed(1)} ${c.reason}`);
  }
  const mc = simulateShot(pick, 200);
  console.log(
    `  Monte-Carlo (200 trials, real page physics): made target ${((mc.made / 2)).toFixed(0)}% | ` +
    `striker fouled ${((mc.fouled / 2)).toFixed(0)}% | pocketed something else ${((mc.otherMade / 2)).toFixed(0)}% | nothing ${((mc.nothing / 2)).toFixed(0)}%`,
  );
  // Also Monte-Carlo the best BANK candidate (if any), to check the
  // bank make rate against the model's x0.55 penalty.
  const banks = topCandidatesAll().filter((c) => c.kind === "bank");
  if (banks.length && pick.kind !== "bank") {
    const b = banks[0];
    const mb = simulateShot(b, 200);
    console.log(
      `  best bank: ${b.reason} | Monte-Carlo: made ${((mb.made / 2)).toFixed(0)}% | fouled ${((mb.fouled / 2)).toFixed(0)}% | other ${((mb.otherMade / 2)).toFixed(0)}% | nothing ${((mb.nothing / 2)).toFixed(0)}%\n`,
    );
  } else {
    console.log("");
  }
}
console.log("done");

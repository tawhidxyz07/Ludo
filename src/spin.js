// Spin wheel (step 31) — pure module, no DB or HTTP dependency so the
// e2e test can import the draw function directly for a Monte-Carlo check.
//
// The wheel has 8 EQUAL-sized segments (45° each, user-approved design).
// The draw is a genuine weighted random: the two grand prizes are 1 in
// 10,000 spins each (0.01%) — almost never, but genuinely winnable —
// and the rest of the weight spreads over the small prizes, with 0 the
// most common. Nothing here is scripted per player and no outcome is
// ever forced: the server draws once per spin with crypto randomness
// (randomInt) and the client only animates to the segment the server
// returned. Odds are shown to the player in the wheel screen's table.
//
// Weights sum to exactly 10,000. Expected value per spin:
// (10000 + 5000 + 100*18 + 50*180 + 20*1500 + 15*1500 + 10*1800) / 10000
// = 9.63 coins — a spin is a small reward for heavy play, not a payout
// machine, while the grand prizes stay real lottery odds.

import { randomInt } from "node:crypto";

// Order is the order around the wheel, clockwise from the top. Big and
// small prizes alternate so the wheel looks balanced.
export const SPIN_SEGMENTS = [
  { prize: 10000, weight: 1, odds: "1 in 10,000", color: "#f6c453", text: "#5a3c00" },
  { prize: 15, weight: 1500, odds: "15%", color: "#81c784", text: "#12351a" },
  { prize: 5000, weight: 1, odds: "1 in 10,000", color: "#d93a2b", text: "#ffffff" },
  { prize: 10, weight: 1800, odds: "18%", color: "#a5d6a7", text: "#12351a" },
  { prize: 100, weight: 18, odds: "0.18%", color: "#1b5e20", text: "#ffffff" },
  { prize: 0, weight: 5000, odds: "50%", color: "#8d8d8d", text: "#ffffff" },
  { prize: 50, weight: 180, odds: "1.8%", color: "#2e7d32", text: "#ffffff" },
  { prize: 20, weight: 1500, odds: "15%", color: "#66bb6a", text: "#12351a" },
];

export const SPIN_TOTAL_WEIGHT = SPIN_SEGMENTS.reduce(
  (s, seg) => s + seg.weight,
  0,
);

// One free spin is earned per 2000 taka wagered (startMatch entries,
// win or lose). Spins accumulate: wagered 4000 → 2 spins.
export const SPIN_WAGER_PER_SPIN = 2000;

export function spinsEarnedFor(wagered) {
  return Math.floor((wagered ?? 0) / SPIN_WAGER_PER_SPIN);
}

// Draw one prize. randInt is injectable for tests; the default is
// crypto randomness over [0, SPIN_TOTAL_WEIGHT).
export function drawSpinPrize(randIntFn = randomInt) {
  const roll = randIntFn(0, SPIN_TOTAL_WEIGHT);
  let acc = 0;
  for (let i = 0; i < SPIN_SEGMENTS.length; i++) {
    acc += SPIN_SEGMENTS[i].weight;
    if (roll < acc) return { index: i, ...SPIN_SEGMENTS[i] };
  }
  // Unreachable (roll < total by construction) — last segment as a guard.
  const i = SPIN_SEGMENTS.length - 1;
  return { index: i, ...SPIN_SEGMENTS[i] };
}

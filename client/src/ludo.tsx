import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar, type Persona, type Profile } from "./shared";

// Standard 52-cell main track, (row, col) on a 15x15 board.
const TRACK: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7],
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14],
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7],
  [14, 6], [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0],
  [6, 0],
];

const START = [0, 13]; // red = you, green = opponent
const HOME_COL: [number, number][][] = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
];
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const YARD: [number, number][][] = [
  [[2.2, 2.2], [2.2, 4.3], [4.3, 2.2], [4.3, 4.3]],
  [[2.2, 10.2], [2.2, 12.3], [4.3, 10.2], [4.3, 12.3]],
];
const FINISH_POS: [number, number][][] = [
  [[7.6, 6.2], [7.6, 7.0], [8.4, 6.6], [6.8, 6.6]],
  [[7.6, 8.6], [7.6, 7.8], [6.8, 8.2], [8.4, 8.2]],
];
const COLORS = ["#e23b3b", "#1faf62"];
const COLOR_DARK = ["#a11d1d", "#0d7a3f"];

type Tokens = [number[], number[]]; // per player: -1 yard, 0..55 progress, 56 finished

function tokenPos(player: number, tokenIdx: number, progress: number): [number, number] {
  if (progress === -1) return YARD[player]![tokenIdx]!;
  if (progress === 56) return FINISH_POS[player]![tokenIdx]!;
  if (progress >= 51) {
    const cell = HOME_COL[player]![progress - 51]!;
    return [cell[0] + 0.5, cell[1] + 0.5];
  }
  const cell = TRACK[(START[player]! + progress) % 52]!;
  return [cell[0] + 0.5, cell[1] + 0.5];
}

function movableTokens(tokens: number[], dice: number): number[] {
  const out: number[] = [];
  tokens.forEach((p, i) => {
    if (p === -1 && dice === 6) out.push(i);
    else if (p >= 0 && p < 56 && p + dice <= 56) out.push(i);
  });
  return out;
}

function cellBg(r: number, c: number): string | undefined {
  // Yards
  if (r < 6 && c < 6) return "#f6c9c9";
  if (r < 6 && c > 8) return "#c9ecd6";
  if (r > 8 && c > 8) return "#fdf0bd";
  if (r > 8 && c < 6) return "#c3d9f7";
  // Home columns
  if (r === 7 && c >= 1 && c <= 5) return "#f3a3a3";
  if (c === 7 && r >= 1 && r <= 5) return "#93dcb0";
  if (r === 7 && c >= 9 && c <= 13) return "#f7dd7e";
  if (c === 7 && r >= 9 && r <= 13) return "#9dbcf0";
  // Start cells
  if (r === 6 && c === 1) return "#f3a3a3";
  if (r === 0 && c === 8) return "#93dcb0";
  if (r === 8 && c === 13) return "#f7dd7e";
  if (r === 14 && c === 6) return "#9dbcf0";
  // Center
  if (r >= 6 && r <= 8 && c >= 6 && c <= 8) return "#efe9dc";
  return "#ffffff";
}

function isTrackCell(r: number, c: number): boolean {
  if (r >= 6 && r <= 8) return true;
  if (c >= 6 && c <= 8) return true;
  return false;
}

const DICE_FACE = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

export function LudoGame({
  profile,
  opponent,
  onExit,
  onFinish,
}: {
  profile: Profile;
  opponent: Persona;
  onExit: () => void;
  onFinish: (won: boolean) => void;
}) {
  const [tokens, setTokens] = useState<Tokens>([
    [-1, -1, -1, -1],
    [-1, -1, -1, -1],
  ]);
  const [turn, setTurn] = useState(0);
  const [dice, setDice] = useState(6);
  const [phase, setPhase] = useState<"roll" | "move" | "over">("roll");
  const [rolling, setRolling] = useState(false);
  const [winner, setWinner] = useState<number | null>(null);
  const [message, setMessage] = useState("আপনার পালা — ডাইস ছুঁড়ুন");
  const stateRef = useRef({ tokens, turn, phase });
  stateRef.current = { tokens, turn, phase };
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const finishedRef = useRef(false);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  }, []);

  useEffect(() => {
    const stash = timers.current;
    return () => stash.forEach(clearTimeout);
  }, []);

  const doMove = useCallback(
    (player: number, tokenIdx: number, roll: number) => {
      const cur = stateRef.current.tokens;
      const mine = [...cur[player]!];
      const from = mine[tokenIdx]!;
      const to = from === -1 ? 0 : from + roll;
      mine[tokenIdx] = to;
      let captured = false;
      const next: Tokens = [ [...cur[0]!], [...cur[1]!] ];
      next[player] = mine;
      if (to >= 0 && to <= 50) {
        const globalIdx = (START[player]! + to) % 52;
        if (!SAFE.has(globalIdx)) {
          const foe = 1 - player;
          const foeTokens = [...next[foe]!];
          foeTokens.forEach((p, i) => {
            if (p >= 0 && p <= 50 && (START[foe]! + p) % 52 === globalIdx) {
              foeTokens[i] = -1;
              captured = true;
            }
          });
          next[foe] = foeTokens;
        }
      }
      const finishedOne = to === 56;
      const won = mine.every((p) => p === 56);
      setTokens(next);
      stateRef.current = { ...stateRef.current, tokens: next };
      if (won) {
        setWinner(player);
        setPhase("over");
        setMessage(player === 0 ? "অভিনন্দন! আপনি জিতেছেন 🏆" : `${opponent.name} জিতেছে`);
        if (!finishedRef.current) {
          finishedRef.current = true;
          onFinish(player === 0);
        }
        return;
      }
      const extra = roll === 6 || captured || finishedOne;
      if (captured) {
        setMessage(player === 0 ? "দারুণ! প্রতিপক্ষের গুটি কেটেছেন — আবার চাল" : "আপনার গুটি কাটা পড়ল!");
      } else if (finishedOne) {
        setMessage(player === 0 ? "একটা গুটি ঘরে পৌঁছেছে — আবার চাল" : "প্রতিপক্ষের গুটি ঘরে পৌঁছাল");
      }
      if (extra) {
        setPhase("roll");
        if (player === 1) later(() => botRoll(), 900);
        else setMessage((m) => (captured || finishedOne ? m : "আবার ডাইস ছুঁড়ুন"));
      } else {
        const nextPlayer = 1 - player;
        setTurn(nextPlayer);
        setPhase("roll");
        if (nextPlayer === 1) {
          setMessage(`${opponent.name}-এর পালা…`);
          later(() => botRoll(), 1000);
        } else {
          setMessage("আপনার পালা — ডাইস ছুঁড়ুন");
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opponent.name, later],
  );

  const botRoll = useCallback(() => {
    const s = stateRef.current;
    if (s.phase === "over") return;
    setRolling(true);
    let ticks = 0;
    const iv = setInterval(() => {
      setDice(1 + Math.floor(Math.random() * 6));
      ticks++;
      if (ticks > 5) {
        clearInterval(iv);
        const roll = 1 + Math.floor(Math.random() * 6);
        setDice(roll);
        setRolling(false);
        const mine = stateRef.current.tokens[1]!;
        const options = movableTokens(mine, roll);
        if (options.length === 0) {
          setMessage("প্রতিপক্ষ চাল পায়নি — আপনার পালা");
          setTurn(0);
          setPhase("roll");
          return;
        }
        // Bot choice: capture > leave yard > finish > advance furthest.
        let best = options[0]!;
        let bestScore = -Infinity;
        for (const idx of options) {
          const from = mine[idx]!;
          const to = from === -1 ? 0 : from + roll;
          let score = to + Math.random() * 4;
          if (from === -1) score += 18;
          if (to === 56) score += 22;
          if (to <= 50) {
            const g = (START[1]! + to) % 52;
            if (SAFE.has(g)) score += 8;
            const foe = stateRef.current.tokens[0]!;
            if (
              !SAFE.has(g) &&
              foe.some((p) => p >= 0 && p <= 50 && (START[0]! + p) % 52 === g)
            ) {
              score += 30;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            best = idx;
          }
        }
        later(() => doMove(1, best, roll), 450);
      }
    }, 70);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doMove, later]);

  const rollDice = () => {
    if (turn !== 0 || phase !== "roll" || rolling) return;
    setRolling(true);
    let ticks = 0;
    const iv = setInterval(() => {
      setDice(1 + Math.floor(Math.random() * 6));
      ticks++;
      if (ticks > 5) {
        clearInterval(iv);
        const roll = 1 + Math.floor(Math.random() * 6);
        setDice(roll);
        setRolling(false);
        const options = movableTokens(stateRef.current.tokens[0]!, roll);
        if (options.length === 0) {
          setMessage(`${roll} এসেছে — কোনো চাল নেই`);
          setPhase("roll");
          setTurn(1);
          setMessage(`${roll} — চাল নেই। ${opponent.name}-এর পালা…`);
          later(() => botRoll(), 1000);
        } else {
          setPhase("move");
          setMessage(`${roll} এসেছে — হলুদ ঝলকানো গুটি চাপুন`);
        }
      }
    }, 70);
  };

  const myMovable = turn === 0 && phase === "move" ? movableTokens(tokens[0]!, dice) : [];
  const finishedCount = (p: number) => tokens[p]!.filter((t) => t === 56).length;

  const PlayerBar = ({ player }: { player: number }) => {
    const isYou = player === 0;
    const active = turn === player && phase !== "over";
    return (
      <div
        className={`flex items-center gap-3 rounded-2xl bg-[var(--surface)] px-3 py-2 ring-1 ring-[var(--border)] ${
          active ? "anim-turn" : ""
        }`}
      >
        <Avatar
          avatar={isYou ? profile.avatar : opponent.avatar}
          size={42}
          ring={active}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">
            {isYou ? profile.name : opponent.name}{" "}
            <span aria-hidden>{isYou ? profile.flag : opponent.flag}</span>
          </p>
          <p className="text-xs text-[var(--dim)]">
            লেভেল {isYou ? profile.level : opponent.level} · ঘরে {finishedCount(player)}/4
          </p>
        </div>
        <span
          className="rounded-full px-2 py-1 text-[11px] font-bold text-white"
          style={{ background: COLORS[player] }}
        >
          {active ? (isYou ? "YOUR TURN" : "OPPONENT TURN") : isYou ? "আপনি" : "প্রতিপক্ষ"}
        </span>
      </div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-md px-3 pb-8">
      <div className="flex items-center gap-2 pb-3 pt-safe">
        <button
          type="button"
          onClick={onExit}
          aria-label="ম্যাচ ছেড়ে বের হোন"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-lg shadow-sm ring-1 ring-[var(--border)]"
        >
          ←
        </button>
        <h1 className="flex-1 text-lg font-bold">লুডো ম্যাচ</h1>
        <span className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-bold ring-1 ring-[var(--border)]">
          1 vs 1
        </span>
      </div>

      <PlayerBar player={1} />

      {/* Board */}
      <div className="relative mx-auto my-3 aspect-square w-full max-w-[430px] overflow-hidden rounded-2xl shadow-lg ring-1 ring-black/20">
        <div
          className="grid h-full w-full"
          style={{
            gridTemplateColumns: "repeat(15, 1fr)",
            gridTemplateRows: "repeat(15, 1fr)",
          }}
        >
          {Array.from({ length: 225 }, (_, i) => {
            const r = Math.floor(i / 15);
            const c = i % 15;
            const inYard = (r < 6 && c < 6) || (r < 6 && c > 8) || (r > 8 && c > 8) || (r > 8 && c < 6);
            const track = isTrackCell(r, c);
            const center = r >= 6 && r <= 8 && c >= 6 && c <= 8;
            if (inYard) {
              return <div key={i} style={{ background: cellBg(r, c) }} />;
            }
            if (center) {
              return <div key={i} style={{ background: cellBg(r, c) }} />;
            }
            return (
              <div
                key={i}
                className="flex items-center justify-center border border-black/10 text-[8px] text-amber-600"
                style={{ background: track ? cellBg(r, c) : "#e8e2d2" }}
              >
                {track && SAFE.has(TRACK.findIndex(([tr, tc]) => tr === r && tc === c)) ? "★" : ""}
              </div>
            );
          })}
        </div>
        {/* Yard inner white squares */}
        {[
          { top: "6.6%", left: "6.6%", color: COLORS[0] },
          { top: "6.6%", left: "66.6%", color: COLORS[1] },
        ].map((y, i) => (
          <div
            key={i}
            className="absolute h-[26.6%] w-[26.6%] rounded-xl bg-white/90 shadow-inner"
            style={{ top: y.top, left: y.left }}
          />
        ))}
        {/* Tokens */}
        {[0, 1].map((player) =>
          tokens[player]!.map((p, ti) => {
            const [rr, cc] = tokenPos(player, ti, p);
            const sameCell = tokens.flatMap((pl, ppi) =>
              pl.map((pp, tti) => ({ ppi, tti, pp })),
            ).filter(({ ppi, tti, pp }) => {
              if (ppi === player && tti === ti) return false;
              if (pp === -1 || pp !== p || p === -1) return false;
              const [ar, ac] = tokenPos(ppi, tti, pp);
              return ar === rr && ac === cc;
            });
            const off = sameCell.length > 0 ? (ti % 2 === 0 ? -0.16 : 0.16) : 0;
            const isMovable = player === 0 && myMovable.includes(ti);
            return (
              <button
                key={`${player}-${ti}`}
                type="button"
                aria-label={`${player === 0 ? "আপনার" : "প্রতিপক্ষের"} গুটি ${ti + 1}`}
                disabled={!isMovable}
                onClick={() => isMovable && doMove(0, ti, dice)}
                className="absolute z-10 min-h-0 -translate-x-1/2 -translate-y-1/2"
                style={{
                  top: `${((rr + off) / 15) * 100}%`,
                  left: `${((cc + (sameCell.length > 0 ? off : 0)) / 15) * 100}%`,
                  width: "6.4%",
                  height: "6.4%",
                }}
              >
                <span
                  className={`block h-full w-full rounded-full border-2 border-white shadow-md ${
                    isMovable ? "anim-turn" : ""
                  }`}
                  style={{
                    background: `radial-gradient(circle at 35% 30%, #ffffff88, transparent 45%), ${COLORS[player]}`,
                    outline: `2px solid ${COLOR_DARK[player]}`,
                  }}
                />
              </button>
            );
          }),
        )}
      </div>

      <PlayerBar player={0} />

      <p aria-live="polite" className="mt-3 text-center text-sm font-semibold">
        {message}
      </p>

      <div className="mt-3 flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={rollDice}
          disabled={turn !== 0 || phase !== "roll" || rolling}
          aria-label="ডাইস ছুঁড়ুন"
          className={`flex h-20 w-20 items-center justify-center rounded-2xl bg-[var(--surface)] text-5xl shadow-lg ring-2 ring-[var(--gold)] disabled:opacity-40 ${
            rolling ? "anim-dice" : ""
          }`}
        >
          {DICE_FACE[dice]}
        </button>
        <div className="text-sm text-[var(--dim)]">
          {phase === "over" ? (
            <button
              type="button"
              onClick={onExit}
              className="rounded-xl bg-[var(--gold-bright)] px-4 py-2.5 font-bold text-[#3d2700]"
            >
              হোমে ফিরুন
            </button>
          ) : turn === 0 ? (
            phase === "roll" ? (
              <>ডাইসে চাপ দিন</>
            ) : (
              <>গুটি বেছে নিন</>
            )
          ) : (
            <>অপেক্ষা করুন…</>
          )}
        </div>
      </div>
      {winner !== null && (
        <p className="mt-2 text-center text-xs text-[var(--dim)]">
          ম্যাচ শেষ — XP আপনার প্রোফাইলে যোগ হয়েছে
        </p>
      )}
    </div>
  );
}

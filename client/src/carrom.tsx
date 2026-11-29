import { useEffect, useRef, useState } from "react";
import { Avatar, bn, type Persona, type Profile } from "./shared";

const S = 400; // logical board size
const FIELD = 34;
const POCKET_R = 16;
const COIN_R = 10.5;
const STRIKER_R = 13;
const BASE_Y = [318, 82]; // you, opponent
const BASE_MIN = 108;
const BASE_MAX = 292;
const POCKETS: [number, number][] = [
  [FIELD, FIELD],
  [S - FIELD, FIELD],
  [FIELD, S - FIELD],
  [S - FIELD, S - FIELD],
];

type CoinColor = "w" | "b" | "r";
interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  active: boolean;
}
interface Coin extends Body {
  color: CoinColor;
}

function initialCoins(): Coin[] {
  const coins: Coin[] = [];
  const cx = S / 2;
  const cy = S / 2;
  coins.push({ x: cx, y: cy, vx: 0, vy: 0, r: COIN_R, active: true, color: "r" });
  const ring = (count: number, radius: number, offset: number) => {
    for (let i = 0; i < count; i++) {
      const a = offset + (i / count) * Math.PI * 2;
      coins.push({
        x: cx + Math.cos(a) * radius,
        y: cy + Math.sin(a) * radius,
        vx: 0,
        vy: 0,
        r: COIN_R,
        active: true,
        color: i % 2 === 0 ? "w" : "b",
      });
    }
  };
  ring(6, 23, 0);
  ring(12, 46, Math.PI / 12);
  return coins;
}

const COIN_FILL: Record<CoinColor, string> = {
  w: "#f7f1de",
  b: "#2b2b30",
  r: "#d92b2b",
};
const POINTS = 10;

export function CarromGame({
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coinsRef = useRef<Coin[]>(initialCoins());
  const strikerRef = useRef<Body>({
    x: S / 2,
    y: BASE_Y[0]!,
    vx: 0,
    vy: 0,
    r: STRIKER_R,
    active: true,
  });
  const turnRef = useRef(0);
  const movingRef = useRef(false);
  const shotRef = useRef<{ coins: Coin[]; striker: boolean } | null>(null);
  const pocketedRef = useRef<[Coin[], Coin[]]>([[], []]);
  const aimRef = useRef<{ angle: number; power: number } | null>(null);
  const dragRef = useRef<{
    mode: "none" | "slide" | "aim";
    startX: number;
    startY: number;
    strikerX: number;
  }>({ mode: "none", startX: 0, startY: 0, strikerX: S / 2 });
  const shotsRef = useRef(0);
  const finishedRef = useRef(false);
  const scoresRef = useRef<[number, number]>([0, 0]);

  const [turn, setTurn] = useState(0);
  const [scores, setScores] = useState<[number, number]>([0, 0]);
  const [coinCounts, setCoinCounts] = useState<[number, number]>([0, 0]);
  const [phase, setPhase] = useState<"aim" | "moving" | "over">("aim");
  const [aimPower, setAimPower] = useState(0);
  const [message, setMessage] = useState("আপনার পালা — স্ট্রাইকার টেনে পজিশন করুন, তারপর টেনে ছেড়ে শট করুন");
  const [result, setResult] = useState<string | null>(null);

  // ---------- physics ----------
  const stepPhysics = () => {
    const bodies: Body[] = [
      ...coinsRef.current.filter((c) => c.active),
      ...(strikerRef.current.active ? [strikerRef.current] : []),
    ];
    for (const b of bodies) {
      b.x += b.vx;
      b.y += b.vy;
      b.vx *= 0.988;
      b.vy *= 0.988;
      if (Math.abs(b.vx) < 0.05) b.vx = 0;
      if (Math.abs(b.vy) < 0.05) b.vy = 0;
      // walls
      if (b.x - b.r < FIELD) { b.x = FIELD + b.r; b.vx = Math.abs(b.vx) * 0.74; }
      if (b.x + b.r > S - FIELD) { b.x = S - FIELD - b.r; b.vx = -Math.abs(b.vx) * 0.74; }
      if (b.y - b.r < FIELD) { b.y = FIELD + b.r; b.vy = Math.abs(b.vy) * 0.74; }
      if (b.y + b.r > S - FIELD) { b.y = S - FIELD - b.r; b.vy = -Math.abs(b.vy) * 0.74; }
      // pockets
      for (const [px, py] of POCKETS) {
        const d = Math.hypot(b.x - px, b.y - py);
        if (d < POCKET_R + 2) {
          b.active = false;
          b.vx = 0;
          b.vy = 0;
          if (b === (strikerRef.current as Body)) {
            if (shotRef.current) shotRef.current.striker = true;
          } else {
            const coin = b as Coin;
            if (shotRef.current) shotRef.current.coins.push(coin);
          }
        }
      }
    }
    // collisions
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i]!;
        const c = bodies[j]!;
        if (!a.active || !c.active) continue;
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const dist = Math.hypot(dx, dy);
        const min = a.r + c.r;
        if (dist > 0 && dist < min) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (min - dist) / 2;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          c.x += nx * overlap;
          c.y += ny * overlap;
          const ma = a === (strikerRef.current as Body) ? 2.2 : 1;
          const mc = c === (strikerRef.current as Body) ? 2.2 : 1;
          const rvx = c.vx - a.vx;
          const rvy = c.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const impulse = (-(1.92) * vn) / (1 / ma + 1 / mc);
            a.vx -= (impulse / ma) * nx;
            a.vy -= (impulse / ma) * ny;
            c.vx += (impulse / mc) * nx;
            c.vy += (impulse / mc) * ny;
          }
        }
      }
    }
  };

  const anyMoving = () => {
    const all: Body[] = [...coinsRef.current, strikerRef.current];
    return all.some(
      (b) => b.active && (Math.abs(b.vx) > 0 || Math.abs(b.vy) > 0),
    );
  };

  const placeStriker = (player: number) => {
    const st = strikerRef.current;
    st.x = S / 2;
    st.y = BASE_Y[player]!;
    st.vx = 0;
    st.vy = 0;
    st.active = true;
  };

  const endGame = (finalScores: [number, number]) => {
    setPhase("over");
    const won = finalScores[0] > finalScores[1];
    const draw = finalScores[0] === finalScores[1];
    setResult(
      draw
        ? "ম্যাচ ড্র হয়েছে!"
        : won
          ? "অভিনন্দন! আপনি জিতেছেন 🏆"
          : `${opponent.name} জিতেছে`,
    );
    if (!finishedRef.current) {
      finishedRef.current = true;
      onFinish(won);
    }
  };

  const resolveTurn = () => {
    const shot = shotRef.current ?? { coins: [], striker: false };
    shotRef.current = null;
    const shooter = turnRef.current;
    const mine = pocketedRef.current[shooter]!;
    const newScores: [number, number] = [...scoresRef.current] as [number, number];
    let scored = false;
    for (const coin of shot.coins) {
      const owner = coin.color === "r" ? shooter : coin.color === "w" ? 0 : 1;
      pocketedRef.current[owner]!.push(coin);
      newScores[owner] = (newScores[owner] ?? 0) + POINTS;
      if (owner === shooter) scored = true;
    }
    const newCounts: [number, number] = [
      pocketedRef.current[0]!.length,
      pocketedRef.current[1]!.length,
    ];

    let foul = false;
    if (shot.striker) {
      foul = true;
      // Penalty: return the shooter's most recent pocketed coin to the centre.
      const back = mine.pop();
      if (back) {
        newScores[shooter] = (newScores[shooter] ?? 0) - POINTS;
        back.active = true;
        back.x = S / 2 + (Math.random() * 16 - 8);
        back.y = S / 2 + (Math.random() * 16 - 8);
        back.vx = 0;
        back.vy = 0;
        newCounts[shooter] = mine.length;
      }
    }
    scoresRef.current = newScores;
    setScores(newScores);
    setCoinCounts(newCounts);

    const remaining = coinsRef.current.filter((c) => c.active).length;
    if (remaining === 0 || shotsRef.current >= 80) {
      endGame(newScores);
      return;
    }

    const again = scored && !foul;
    const next = again ? shooter : 1 - shooter;
    turnRef.current = next;
    setTurn(next);
    placeStriker(next);
    setPhase("aim");
    if (foul) {
      setMessage(
        shooter === 0
          ? "ফাউল! স্ট্রাইকার পকেটে — একটি কয়েন বোর্ডে ফিরল"
          : "প্রতিপক্ষের ফাউল — স্ট্রাইকার পকেটে গেছে",
      );
    } else if (again) {
      setMessage(shooter === 0 ? "দারুণ! আবার আপনার শট" : `${opponent.name} আবার শট পেল`);
    } else {
      setMessage(next === 0 ? "আপনার পালা" : `${opponent.name}-এর পালা…`);
    }
    if (next === 1) {
      setTimeout(() => botPlay(), 1100);
    }
  };

  const shoot = (angle: number, power: number) => {
    const st = strikerRef.current;
    const speed = 5 + power * 16.5;
    st.vx = Math.cos(angle) * speed;
    st.vy = Math.sin(angle) * speed;
    shotRef.current = { coins: [], striker: false };
    shotsRef.current += 1;
    movingRef.current = true;
    setPhase("moving");
    setAimPower(0);
    aimRef.current = null;
  };

  // ---------- bot ----------
  const botPlay = () => {
    if (finishedRef.current || turnRef.current !== 1) return;
    const st = strikerRef.current;
    const targets = coinsRef.current.filter((c) => c.active && c.color !== "w");
    const pool = targets.length > 0 ? targets : coinsRef.current.filter((c) => c.active);
    if (pool.length === 0) return;
    // Choose coin + pocket with the cleanest line from the top baseline.
    let best: { angle: number; x: number; power: number } | null = null;
    let bestScore = Infinity;
    for (const coin of pool) {
      for (const [px, py] of POCKETS) {
        const gx = coin.x + ((coin.x - px) / Math.hypot(coin.x - px, coin.y - py)) * (COIN_R + STRIKER_R);
        const gy = coin.y + ((coin.y - py) / Math.hypot(coin.x - px, coin.y - py)) * (COIN_R + STRIKER_R);
        const sx = Math.min(BASE_MAX, Math.max(BASE_MIN, gx));
        const dist = Math.hypot(gx - sx, gy - BASE_Y[1]!);
        const score = dist + Math.abs(gx - sx) * 2.2;
        if (score < bestScore) {
          bestScore = score;
          best = {
            angle: Math.atan2(gy - BASE_Y[1]!, gx - sx),
            x: sx,
            power: Math.min(0.95, 0.35 + dist / 330),
          };
        }
      }
    }
    if (!best) return;
    // Slide the striker into place, pause, then shoot with a little error.
    const startX = st.x;
    const targetX = best.x;
    let step = 0;
    const slide = setInterval(() => {
      step++;
      st.x = startX + (targetX - startX) * (step / 10);
      if (step >= 10) {
        clearInterval(slide);
        setTimeout(() => {
          if (finishedRef.current || turnRef.current !== 1) return;
          const err = (Math.random() - 0.5) * 0.055;
          shoot(best!.angle + err, best!.power);
        }, 420);
      }
    }, 45);
  };

  // ---------- render loop ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    let raf = 0;
    const draw = () => {
      // physics
      if (movingRef.current) {
        stepPhysics();
        stepPhysics();
        if (!anyMoving()) {
          movingRef.current = false;
          resolveTurn();
        }
      }
      // ----- draw board -----
      const g = ctx2d;
      g.clearRect(0, 0, S, S);
      // frame
      g.fillStyle = "#7a4a21";
      g.fillRect(0, 0, S, S);
      g.fillStyle = "#96602c";
      g.fillRect(6, 6, S - 12, S - 12);
      // play surface
      g.fillStyle = "#f6e3b4";
      g.fillRect(FIELD - 14, FIELD - 14, S - 2 * (FIELD - 14), S - 2 * (FIELD - 14));
      g.strokeStyle = "#b3543f";
      g.lineWidth = 2;
      g.strokeRect(FIELD, FIELD, S - 2 * FIELD, S - 2 * FIELD);
      // centre art
      g.beginPath();
      g.arc(S / 2, S / 2, 52, 0, Math.PI * 2);
      g.strokeStyle = "#c2452d";
      g.lineWidth = 2;
      g.stroke();
      g.beginPath();
      g.arc(S / 2, S / 2, 20, 0, Math.PI * 2);
      g.fillStyle = "#e8b4a0";
      g.fill();
      g.stroke();
      // baselines
      for (const y of BASE_Y) {
        g.beginPath();
        g.moveTo(BASE_MIN, y);
        g.lineTo(BASE_MAX, y);
        g.strokeStyle = "#333";
        g.lineWidth = 2.5;
        g.stroke();
        for (const x of [BASE_MIN, BASE_MAX]) {
          g.beginPath();
          g.arc(x, y, 9, 0, Math.PI * 2);
          g.fillStyle = "#d92b2b";
          g.fill();
          g.strokeStyle = "#7a1d1d";
          g.lineWidth = 1.5;
          g.stroke();
        }
      }
      // pockets
      for (const [px, py] of POCKETS) {
        g.beginPath();
        g.arc(px, py, POCKET_R, 0, Math.PI * 2);
        g.fillStyle = "#191919";
        g.fill();
        g.strokeStyle = "#5b3413";
        g.lineWidth = 3;
        g.stroke();
      }
      // aim guide
      const aim = aimRef.current;
      const st = strikerRef.current;
      if (aim && turnRef.current === 0 && st.active) {
        const dx = Math.cos(aim.angle);
        const dy = Math.sin(aim.angle);
        // first contact: coin or wall
        let t = 340;
        let hitCoin: Coin | null = null;
        for (const coin of coinsRef.current) {
          if (!coin.active) continue;
          const ox = coin.x - st.x;
          const oy = coin.y - st.y;
          const proj = ox * dx + oy * dy;
          if (proj <= 0) continue;
          const perp2 = ox * ox + oy * oy - proj * proj;
          const rr = (COIN_R + STRIKER_R) * (COIN_R + STRIKER_R);
          if (perp2 < rr) {
            const thit = proj - Math.sqrt(rr - perp2);
            if (thit < t) {
              t = thit;
              hitCoin = coin;
            }
          }
        }
        // wall distance
        const wallT = (() => {
          let m = Infinity;
          if (dx > 0.001) m = Math.min(m, (S - FIELD - STRIKER_R - st.x) / dx);
          if (dx < -0.001) m = Math.min(m, (FIELD + STRIKER_R - st.x) / dx);
          if (dy > 0.001) m = Math.min(m, (S - FIELD - STRIKER_R - st.y) / dy);
          if (dy < -0.001) m = Math.min(m, (FIELD + STRIKER_R - st.y) / dy);
          return m;
        })();
        const endT = Math.min(t, wallT);
        const ex = st.x + dx * endT;
        const ey = st.y + dy * endT;
        g.beginPath();
        g.setLineDash([7, 6]);
        g.moveTo(st.x, st.y);
        g.lineTo(ex, ey);
        g.strokeStyle = "rgba(160,90,0,0.9)";
        g.lineWidth = 2.5;
        g.stroke();
        g.setLineDash([]);
        if (hitCoin && t <= wallT) {
          // predicted coin direction
          const nx = (hitCoin.x - ex) / (COIN_R + STRIKER_R);
          const ny = (hitCoin.y - ey) / (COIN_R + STRIKER_R);
          g.beginPath();
          g.moveTo(hitCoin.x, hitCoin.y);
          g.lineTo(hitCoin.x + nx * 44, hitCoin.y + ny * 44);
          g.strokeStyle = "rgba(201,43,43,0.85)";
          g.lineWidth = 2.5;
          g.stroke();
          g.beginPath();
          g.arc(ex, ey, STRIKER_R, 0, Math.PI * 2);
          g.strokeStyle = "rgba(120,60,0,0.7)";
          g.lineWidth = 1.5;
          g.stroke();
        } else if (wallT < t) {
          // bounce preview: reflect the direction off the wall that was hit
          const reflectX =
            Math.abs(ex - (FIELD + STRIKER_R)) < 1.5 ||
            Math.abs(ex - (S - FIELD - STRIKER_R)) < 1.5;
          const bdx = reflectX ? -dx : dx;
          const bdy = reflectX ? dy : -dy;
          g.beginPath();
          g.setLineDash([4, 6]);
          g.moveTo(ex, ey);
          g.lineTo(ex + bdx * 52, ey + bdy * 52);
          g.strokeStyle = "rgba(160,90,0,0.55)";
          g.lineWidth = 2;
          g.stroke();
          g.setLineDash([]);
        }
      }
      // coins
      for (const coin of coinsRef.current) {
        if (!coin.active) continue;
        g.beginPath();
        g.arc(coin.x, coin.y, COIN_R, 0, Math.PI * 2);
        g.fillStyle = COIN_FILL[coin.color];
        g.fill();
        g.strokeStyle = coin.color === "b" ? "#000" : "#a67c2e";
        g.lineWidth = 1.6;
        g.stroke();
        g.beginPath();
        g.arc(coin.x, coin.y, 4, 0, Math.PI * 2);
        g.strokeStyle = coin.color === "r" ? "#fff" : "#c2452d";
        g.lineWidth = 1.2;
        g.stroke();
      }
      // striker
      if (st.active) {
        g.beginPath();
        g.arc(st.x, st.y, STRIKER_R, 0, Math.PI * 2);
        g.fillStyle = "#fdf6e0";
        g.fill();
        g.strokeStyle = "#8a5a13";
        g.lineWidth = 2.4;
        g.stroke();
        g.beginPath();
        g.arc(st.x, st.y, 5, 0, Math.PI * 2);
        g.fillStyle = "#d92b2b";
        g.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- pointer controls ----------
  const toBoard = (e: React.PointerEvent): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * S,
      ((e.clientY - rect.top) / rect.height) * S,
    ];
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (turnRef.current !== 0 || phase !== "aim" || movingRef.current) return;
    const [x, y] = toBoard(e);
    const st = strikerRef.current;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const nearStriker = Math.hypot(x - st.x, y - st.y) <= STRIKER_R + 16;
    dragRef.current = {
      mode: nearStriker ? "slide" : "aim",
      startX: x,
      startY: y,
      strikerX: st.x,
    };
    if (!nearStriker) {
      updateAim(x, y);
    }
  };

  const updateAim = (x: number, y: number) => {
    const st = strikerRef.current;
    const dx = st.x - x;
    const dy = st.y - y;
    const dist = Math.hypot(dx, dy);
    if (dist < 12) {
      aimRef.current = null;
      setAimPower(0);
      return;
    }
    const power = Math.min(1, dist / 165);
    aimRef.current = { angle: Math.atan2(dy, dx), power };
    setAimPower(power);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (drag.mode === "none") return;
    const [x, y] = toBoard(e);
    const st = strikerRef.current;
    if (drag.mode === "slide") {
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      if (Math.hypot(dx, dy) > 42 && Math.abs(dy) > 18) {
        drag.mode = "aim";
        updateAim(x, y);
        return;
      }
      st.x = Math.min(BASE_MAX, Math.max(BASE_MIN, drag.strikerX + dx));
      return;
    }
    updateAim(x, y);
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    if (drag.mode === "aim" && aimRef.current && aimRef.current.power > 0.14) {
      shoot(aimRef.current.angle, aimRef.current.power);
    } else {
      aimRef.current = null;
      setAimPower(0);
    }
    dragRef.current = { mode: "none", startX: 0, startY: 0, strikerX: S / 2 };
  };

  const ScoreBar = ({ player }: { player: number }) => {
    const isYou = player === 0;
    const active = turn === player && phase !== "over";
    return (
      <div
        className={`relative flex min-w-0 flex-1 items-center gap-2 rounded-2xl bg-[var(--surface)] px-2.5 py-2 ring-1 ring-[var(--border)] ${
          active ? "anim-turn" : ""
        }`}
      >
        {active && (
          <span className="absolute -top-2 right-2 z-10 rounded-full bg-[var(--gold-bright)] px-1.5 py-px text-[8px] font-extrabold text-[#4a2f00] shadow">
            {isYou ? "YOUR TURN" : "OPPONENT TURN"}
          </span>
        )}
        <Avatar avatar={isYou ? profile.avatar : opponent.avatar} size={38} ring={active} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <p className="min-w-0 flex-1 truncate text-[13px] font-bold leading-tight">
              {isYou ? profile.name : opponent.name}
            </p>
            <p className="shrink-0 text-base font-extrabold tabular-nums leading-none">
              {bn(scores[player]!)}
            </p>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
            <span className="shrink-0 rounded bg-[var(--accent-strong)] px-1 font-bold text-white">
              Lv {isYou ? profile.level : opponent.level}
            </span>
            <span aria-hidden className="shrink-0">{isYou ? profile.flag : opponent.flag}</span>
            <span
              aria-label={isYou ? "সাদা কয়েন" : "কালো কয়েন"}
              className="inline-block h-3 w-3 shrink-0 rounded-full ring-1 ring-black/30"
              style={{ background: isYou ? "#f7f1de" : "#2b2b30" }}
            />
            <span className="shrink-0 tabular-nums">{bn(coinCounts[player]!)}</span>
          </div>
        </div>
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
        <h1 className="flex-1 text-lg font-bold">ক্যারম ম্যাচ</h1>
        <span className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-bold ring-1 ring-[var(--border)]">
          1 vs 1
        </span>
      </div>

      {/* Premium scoreboard directly above the board */}
      <div className="flex items-stretch gap-2">
        <ScoreBar player={0} />
        <div className="flex shrink-0 items-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--gold-bright)] text-sm font-extrabold text-[#4a2f00] shadow-md ring-2 ring-white/60">
            VS
          </span>
        </div>
        <ScoreBar player={1} />
      </div>

      <div className="relative mx-auto mt-3 w-full max-w-[430px]">
        <canvas
          ref={canvasRef}
          width={S}
          height={S}
          aria-label="ক্যারম বোর্ড"
          className="block w-full touch-none rounded-2xl shadow-xl"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      </div>

      {/* Power meter */}
      <div className="mt-3">
        <div className="flex items-center justify-between text-xs font-semibold text-[var(--dim)]">
          <span>পাওয়ার</span>
          <span>{bn(Math.round(aimPower * 100))}%</span>
        </div>
        <div className="mt-1 h-3 overflow-hidden rounded-full bg-[var(--surface-2)] ring-1 ring-[var(--border)]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500 transition-[width] duration-75"
            style={{ width: `${aimPower * 100}%` }}
          />
        </div>
      </div>

      <p aria-live="polite" className="mt-3 text-center text-sm font-semibold">
        {result ?? message}
      </p>
      {phase !== "over" && turn === 0 && (
        <p className="mt-1 text-center text-xs text-[var(--dim)]">
          স্ট্রাইকার ধরে ডানে-বামে স্লাইড করুন • বোর্ডে টেনে লক্ষ্য ঠিক করুন (360°) • ছেড়ে দিলেই শট
        </p>
      )}
      {phase === "over" && (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={onExit}
            className="rounded-xl bg-[var(--gold-bright)] px-5 py-2.5 font-bold text-[#3d2700] shadow"
          >
            হোমে ফিরুন
          </button>
          <p className="mt-2 text-xs text-[var(--dim)]">ম্যাচ শেষ — XP আপনার প্রোফাইলে যোগ হয়েছে</p>
        </div>
      )}
    </div>
  );
}

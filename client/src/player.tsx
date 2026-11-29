import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { FIELDS } from "./fields";
import {
AVATARS, Avatar, CoinPill, CopyButton, FieldError, FLAGS, KindTag, Modal,
PageHeader, StatusChip, bn, coins, errMsg, fullDate, inputCls, primaryBtn,
randomPersona, timeAgo, type MeData, type Persona, type Profile,
} from "./shared";
import { LudoGame } from "./ludo";
import { CarromGame } from "./carrom";

type Page =
  | "home" | "topup" | "withdraw" | "profile" | "editProfile" | "refer"
  | "history" | "settings" | "help" | "finding-ludo" | "finding-carrom"
  | "ludo" | "carrom";

export function PlayerApp({
  token,
  onLogout,
}: {
  token: string;
  onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState<Page>("home");
  const [persona, setPersona] = useState<Persona>(() => randomPersona());
  const [gameKey, setGameKey] = useState(0);

  const me = useQuery({
    queryKey: ["me", token],
    queryFn: () => api.me({ token }),
    staleTime: 0,
    refetchInterval: 20000,
  });
  const activity = useQuery({
    queryKey: ["activity", token],
    queryFn: () => api.myActivity({ token }),
    staleTime: 0,
    refetchInterval: 20000,
  });

  const recordMatch = useMutation({
    mutationFn: async (args: { game: "ludo" | "carrom"; won: boolean }) =>
      await api.recordMatch({ token, game: args.game, won: args.won }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me", token] }),
  });

  if (me.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <p className="text-sm font-semibold text-[var(--dim)]">লোড হচ্ছে…</p>
      </div>
    );
  }
  if (me.error || !me.data) {
    const msg = me.error ? errMsg(me.error) : "";
    const isBanned = msg.includes("ব্যান");
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-4xl" aria-hidden>{isBanned ? "🚫" : "⏱️"}</p>
        <p className="font-semibold">
          {isBanned ? "এই অ্যাকাউন্টটি ব্যান করা হয়েছে" : "সেশন শেষ হয়ে গেছে"}
        </p>
        <p className="text-sm text-[var(--dim)]">{msg}</p>
        <button type="button" onClick={onLogout} className={primaryBtn}>
          আবার লগইন করুন
        </button>
      </div>
    );
  }

  const data: MeData = me.data;
  const profile = data.profile;
  const go = (p: Page) => {
    setPage(p);
    window.scrollTo({ top: 0 });
  };
  const startFinding = (game: "ludo" | "carrom") => {
    setPersona(randomPersona());
    go(game === "ludo" ? "finding-ludo" : "finding-carrom");
  };
  const startGame = (game: "ludo" | "carrom") => {
    setGameKey((k) => k + 1);
    go(game);
  };

  return (
    <div className="mx-auto min-h-dvh w-full max-w-md">
      {page === "home" && (
        <HomePage
          data={data}
          onTopup={() => go("topup")}
          onWithdraw={() => go("withdraw")}
          onProfile={() => go("profile")}
          onRefer={() => go("refer")}
          onHistory={() => go("history")}
          onPlay={startFinding}
        />
      )}
      {page === "topup" && (
        <TopupPage token={token} profile={profile} onBack={() => go("home")} onHistory={() => go("history")} />
      )}
      {page === "withdraw" && (
        <WithdrawPage
          token={token}
          profile={profile}
          withdraws={activity.data?.withdraws ?? []}
          onBack={() => go("home")}
        />
      )}
      {page === "profile" && (
        <ProfilePage
          data={data}
          onBack={() => go("home")}
          onEdit={() => go("editProfile")}
          onTopup={() => go("topup")}
          onWithdraw={() => go("withdraw")}
          onRefer={() => go("refer")}
          onHistory={() => go("history")}
          onSettings={() => go("settings")}
          onHelp={() => go("help")}
          onLogout={onLogout}
        />
      )}
      {page === "editProfile" && (
        <EditProfilePage token={token} profile={profile} onBack={() => go("profile")} />
      )}
      {page === "refer" && (
        <ReferPage data={data} onBack={() => go("home")} />
      )}
      {page === "history" && (
        <HistoryPage
          topups={activity.data?.topups ?? []}
          withdraws={activity.data?.withdraws ?? []}
          history={activity.data?.history ?? []}
          loading={activity.isPending}
          onBack={() => go("home")}
        />
      )}
      {page === "settings" && (
        <SettingsPage
          profile={profile}
          onBack={() => go("profile")}
          onEdit={() => go("editProfile")}
          onWithdraw={() => go("withdraw")}
          onHelp={() => go("help")}
          onLogout={onLogout}
        />
      )}
      {page === "help" && <HelpPage onBack={() => go("profile")} />}
      {(page === "finding-ludo" || page === "finding-carrom") && (
        <FindingPage
          game={page === "finding-ludo" ? "ludo" : "carrom"}
          persona={persona}
          onCancel={() => go("home")}
          onStart={() => startGame(page === "finding-ludo" ? "ludo" : "carrom")}
        />
      )}
      {page === "ludo" && (
        <LudoGame
          key={gameKey}
          profile={profile}
          opponent={persona}
          onExit={() => go("home")}
          onFinish={(won) => recordMatch.mutate({ game: "ludo", won })}
        />
      )}
      {page === "carrom" && (
        <CarromGame
          key={gameKey}
          profile={profile}
          opponent={persona}
          onExit={() => go("home")}
          onFinish={(won) => recordMatch.mutate({ game: "carrom", won })}
        />
      )}
    </div>
  );
}

// ---------- Home ----------

function HomePage({
  data,
  onTopup,
  onWithdraw,
  onProfile,
  onRefer,
  onHistory,
  onPlay,
}: {
  data: MeData;
  onTopup: () => void;
  onWithdraw: () => void;
  onProfile: () => void;
  onRefer: () => void;
  onHistory: () => void;
  onPlay: (game: "ludo" | "carrom") => void;
}) {
  const p = data.profile;
  return (
    <div className="px-4 pb-8">
      {/* Top bar */}
      <div className="flex items-center gap-3 pb-3 pt-safe">
        <button
          type="button"
          onClick={onProfile}
          aria-label="প্রোফাইল খুলুন"
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <Avatar avatar={p.avatar} size={42} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold">{p.name}</span>
            <span className="block text-xs text-[var(--dim)]">
              {p.code} · লেভেল {p.level}
            </span>
          </span>
        </button>
        <CoinPill amount={p.coins} onClick={onTopup} />
      </div>

      {/* Welcome banner */}
      <section className="card-shine rounded-3xl bg-gradient-to-br from-[#0b3d2e] via-[#14624a] to-[#0b3d2e] p-5 text-white shadow-lg">
        <p className="text-sm text-emerald-100/90">স্বাগতম,</p>
        <h2 className="mt-0.5 truncate text-2xl font-extrabold">
          {p.name} <span aria-hidden>{p.flag}</span>
        </h2>
        <div className="mt-3 flex items-center gap-3">
          <span className="rounded-full bg-[var(--gold-bright)] px-2.5 py-1 text-xs font-extrabold text-[#4a2f00]">
            LEVEL {p.level}
          </span>
          <div className="flex-1">
            <div className="h-2.5 overflow-hidden rounded-full bg-black/30">
              <div
                className="h-full rounded-full bg-[var(--gold-bright)]"
                style={{ width: `${(p.xpIntoLevel / p.xpForNextLevel) * 100}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] text-emerald-100/80">
              XP {bn(p.xpIntoLevel)}/{bn(p.xpForNextLevel)} — পরের লেভেল
            </p>
          </div>
        </div>
        {(data.pendingTopups > 0 || data.pendingWithdraws > 0) && (
          <button
            type="button"
            onClick={onHistory}
            className="mt-3 w-full rounded-xl bg-white/15 px-3 py-2 text-left text-sm font-semibold ring-1 ring-white/25"
          >
            ⏳ যাচাই চলছে:{" "}
            {data.pendingTopups > 0 && `টপআপ ${bn(data.pendingTopups)}টি`}
            {data.pendingTopups > 0 && data.pendingWithdraws > 0 && " · "}
            {data.pendingWithdraws > 0 && `উইথড্র ${bn(data.pendingWithdraws)}টি`} — দেখুন
          </button>
        )}
      </section>

      {/* Game cards */}
      <section className="mt-4 space-y-3">
        <div className="card-shine rounded-3xl bg-gradient-to-br from-[#8f1d1d] via-[#c22e2e] to-[#7a1414] p-5 text-white shadow-lg">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 text-4xl ring-1 ring-white/30" aria-hidden>
              🎲
            </span>
            <div className="flex-1">
              <h3 className="text-xl font-extrabold">লুডো</h3>
              <p className="text-sm text-red-100/90">ক্লাসিক বোর্ড গেম</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onPlay("ludo")}
            className="mt-4 w-full rounded-xl bg-[var(--gold-bright)] py-3 font-extrabold text-[#3d2700] shadow-md active:scale-[0.99]"
          >
            Find a match
          </button>
        </div>

        <div className="card-shine rounded-3xl bg-gradient-to-br from-[#7a4a21] via-[#a5662a] to-[#5f3715] p-5 text-white shadow-lg">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 text-4xl ring-1 ring-white/30" aria-hidden>
              🎯
            </span>
            <div className="flex-1">
              <h3 className="text-xl font-extrabold">ক্যারম</h3>
              <p className="text-sm text-amber-100/90">স্ট্রাইকার দিয়ে পকেট করুন</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onPlay("carrom")}
            className="mt-4 w-full rounded-xl bg-[var(--gold-bright)] py-3 font-extrabold text-[#3d2700] shadow-md active:scale-[0.99]"
          >
            Find a match
          </button>
        </div>
      </section>

      {/* Quick actions */}
      <section className="mt-4 grid grid-cols-4 gap-2">
        {[
          { label: "কয়েন যোগ", icon: "➕", fn: onTopup },
          { label: "উইথড্র", icon: "💸", fn: onWithdraw },
          { label: "রেফার", icon: "🎁", fn: onRefer },
          { label: "হিস্ট্রি", icon: "🧾", fn: onHistory },
        ].map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={a.fn}
            className="flex flex-col items-center gap-1.5 rounded-2xl bg-[var(--surface)] py-3.5 shadow-sm ring-1 ring-[var(--border)]"
          >
            <span className="text-2xl" aria-hidden>{a.icon}</span>
            <span className="text-xs font-bold">{a.label}</span>
          </button>
        ))}
      </section>

      <button
        type="button"
        onClick={onProfile}
        className="mt-4 w-full rounded-2xl bg-[var(--surface)] px-4 py-3.5 text-left font-bold shadow-sm ring-1 ring-[var(--border)]"
      >
        👤 আমার প্রোফাইল
        <span className="float-right text-[var(--dim)]">→</span>
      </button>
    </div>
  );
}

// ---------- Matchmaking ----------

function FindingPage({
  game,
  persona,
  onCancel,
  onStart,
}: {
  game: "ludo" | "carrom";
  persona: Persona;
  onCancel: () => void;
  onStart: () => void;
}) {
  const [found, setFound] = useState(false);
  useEffect(() => {
    const t1 = setTimeout(() => setFound(true), 1500);
    const t2 = setTimeout(() => onStart(), 2500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <p className="text-5xl" aria-hidden>{game === "ludo" ? "🎲" : "🎯"}</p>
      {!found ? (
        <>
          <h2 className="mt-4 text-xl font-extrabold">প্রতিপক্ষ খোঁজা হচ্ছে…</h2>
          <div className="mt-5 h-2 w-48 overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-[var(--accent)]" />
          </div>
          <p className="mt-3 text-sm text-[var(--dim)]">অনলাইন প্লেয়ারদের মধ্যে থেকে ম্যাচ করা হচ্ছে</p>
        </>
      ) : (
        <div className="anim-pop">
          <h2 className="mt-4 text-xl font-extrabold">প্রতিপক্ষ পাওয়া গেছে!</h2>
          <div className="mt-5 flex flex-col items-center gap-2 rounded-3xl bg-[var(--surface)] px-8 py-6 ring-1 ring-[var(--border)]">
            <Avatar avatar={persona.avatar} size={64} />
            <p className="font-bold">
              {persona.name} <span aria-hidden>{persona.flag}</span>
            </p>
            <p className="text-sm text-[var(--dim)]">{persona.code} · লেভেল {persona.level}</p>
          </div>
          <p className="mt-3 text-sm font-semibold text-[var(--accent)]">ম্যাচ শুরু হচ্ছে…</p>
        </div>
      )}
      <button
        type="button"
        onClick={onCancel}
        className="mt-8 rounded-xl bg-[var(--surface)] px-5 py-2.5 font-bold ring-1 ring-[var(--border)]"
      >
        বাতিল করুন
      </button>
    </div>
  );
}

// ---------- Topup ----------

function TopupPage({
  token,
  profile,
  onBack,
  onHistory,
}: {
  token: string;
  profile: Profile;
  onBack: () => void;
  onHistory: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<"none" | "method" | "pay" | "done">("none");
  const [method, setMethod] = useState<"bkash" | "nagad">("bkash");
  const [sender, setSender] = useState("");
  const [txnId, setTxnId] = useState("");
  const [payError, setPayError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: async () =>
      await api.submitTopup({
        token,
        amount: Number(amount),
        method,
        senderNumber: sender.trim(),
        txnId: txnId.trim(),
      }),
    onSuccess: () => {
      setStage("done");
      queryClient.invalidateQueries({ queryKey: ["me", token] });
      queryClient.invalidateQueries({ queryKey: ["activity", token] });
    },
    onError: (e) => setPayError(errMsg(e)),
  });

  const openMethod = () => {
    setError(null);
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 300) {
      setError("কমপক্ষে 300 কয়েন টপআপ করতে হবে");
      return;
    }
    setStage("method");
  };

  return (
    <div className="pb-8">
      <PageHeader title="কয়েন যোগ করুন" onBack={onBack} />
      <div className="px-4">
        <section className="rounded-3xl bg-[var(--surface)] p-5 shadow-sm ring-1 ring-[var(--border)]">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gold-bright)] text-2xl" aria-hidden>
              🪙
            </span>
            <div>
              <h2 className="text-lg font-extrabold">Top Up</h2>
              <p className="text-sm text-[var(--dim)]">বর্তমান ব্যালেন্স: <b className="tabular-nums">{coins(profile.coins)}</b> কয়েন</p>
            </div>
          </div>
          <div className="mt-4">
            <label htmlFor="topup-amount" className="text-sm font-semibold">
              কত কয়েন যোগ করতে চান?
            </label>
            <input
              id="topup-amount"
              {...FIELDS.submitTopup.amount}
              inputMode="numeric"
              placeholder="300"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
              className={`${inputCls} mt-1 text-center text-2xl font-extrabold tabular-nums`}
            />
            <p className="mt-1.5 text-xs text-[var(--dim)]">সর্বনিম্ন 300 কয়েন</p>
            <FieldError msg={error} />
          </div>
          <button type="button" onClick={openMethod} className={`${primaryBtn} mt-3`}>
            Add
          </button>
          <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            টাকা পাঠানোর পর রিকোয়েস্টটি অ্যাডমিনের কাছে যাবে। যাচাই শেষে অ্যাডমিন
            কয়েন যোগ করবেন — নিজে নিজে কয়েন যোগ হবে না।
          </p>
        </section>
      </div>

      {stage === "method" && (
        <Modal label="পেমেন্ট মাধ্যম বেছে নিন" onClose={() => setStage("none")}>
          <h3 className="text-lg font-extrabold">কিসে টাকা পাঠাবেন?</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            <b className="tabular-nums">{coins(Number(amount) || 0)}</b> কয়েনের টপআপ
          </p>
          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              onClick={() => { setMethod("bkash"); setPayError(null); setStage("pay"); }}
              className="flex w-full items-center gap-3 rounded-2xl bg-[#e2136e] px-4 py-4 text-left text-white shadow"
            >
              <span className="text-2xl font-extrabold italic">bKash</span>
              <span className="ml-auto text-sm font-semibold">বিকাশ →</span>
            </button>
            <button
              type="button"
              onClick={() => { setMethod("nagad"); setPayError(null); setStage("pay"); }}
              className="flex w-full items-center gap-3 rounded-2xl bg-[#ee4023] px-4 py-4 text-left text-white shadow"
            >
              <span className="text-2xl font-extrabold">নগদ</span>
              <span className="ml-auto text-sm font-semibold">Nagad →</span>
            </button>
          </div>
          <button type="button" onClick={() => setStage("none")} className="mt-4 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বাতিল
          </button>
        </Modal>
      )}

      {stage === "pay" && (
        <Modal label="পেমেন্টের তথ্য দিন" onClose={() => setStage("none")}>
          <h3 className="text-lg font-extrabold">
            {method === "bkash" ? "বিকাশ" : "নগদ"} — টাকা পাঠান
          </h3>
          <div className="mt-3 rounded-2xl bg-[var(--surface-2)] p-4 ring-1 ring-[var(--border)]">
            <p className="text-sm">এই নম্বরে Send Money করুন:</p>
            <p className="mt-1 flex items-center gap-2 text-xl font-extrabold tracking-wide">
              018••••••••
              <CopyButton text="018" label="নম্বর কপি করুন" />
            </p>
            <p className="mt-1 text-xs text-[var(--dim)]">ডেমো নম্বর — আসল নম্বর অ্যাডমিন জানিয়ে দেবেন</p>
            <p className="mt-2 text-sm font-semibold tabular-nums">পরিমাণ: {coins(Number(amount) || 0)} টাকা</p>
          </div>
          <form
            className="mt-4 space-y-3"
            onSubmit={(ev: FormEvent) => {
              ev.preventDefault();
              setPayError(null);
              if (sender.trim().length < 11) return setPayError("যে নম্বর থেকে টাকা পাঠিয়েছেন সেটি দিন (11 ডিজিট)");
              if (txnId.trim().length < 4) return setPayError("Transaction ID টি দিন");
              submit.mutate();
            }}
          >
            <div>
              <label htmlFor="sender-number" className="text-sm font-semibold">আপনার {method === "bkash" ? "বিকাশ" : "নগদ"} নম্বর</label>
              <input
                id="sender-number"
                {...FIELDS.submitTopup.senderNumber}
                type="tel"
                placeholder="01XXXXXXXXX"
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="txn-id" className="text-sm font-semibold">Transaction ID</label>
              <input
                id="txn-id"
                {...FIELDS.submitTopup.txnId}
                placeholder="যেমন: 9HX7K2LM1P"
                value={txnId}
                onChange={(e) => setTxnId(e.target.value.toUpperCase())}
                className={inputCls}
              />
            </div>
            <FieldError msg={payError} />
            <button type="submit" disabled={submit.isPending} className={primaryBtn}>
              {submit.isPending ? "পাঠানো হচ্ছে…" : "Submit করুন"}
            </button>
            <p className="text-center text-xs text-[var(--dim)]">
              Submit করলেই কয়েন যোগ হবে না — অ্যাডমিন যাচাই করে যোগ করবেন
            </p>
          </form>
        </Modal>
      )}

      {stage === "done" && (
        <Modal label="রিকোয়েস্ট পাঠানো হয়েছে" onClose={() => setStage("none")}>
          <div className="text-center">
            <p className="text-5xl" aria-hidden>✅</p>
            <h3 className="mt-2 text-lg font-extrabold">রিকোয়েস্ট পাঠানো হয়েছে</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {coins(Number(amount) || 0)} কয়েনের টপআপ রিকোয়েস্ট অ্যাডমিন প্যানেলে গেছে।
              যাচাই শেষে কয়েন আপনার ব্যালেন্সে যোগ হবে।
            </p>
            <button
              type="button"
              onClick={() => { setStage("none"); onHistory(); }}
              className={`${primaryBtn} mt-4`}
            >
              অবস্থা দেখুন
            </button>
            <button type="button" onClick={() => setStage("none")} className="mt-2 w-full py-1 text-sm font-semibold text-[var(--dim)]">
              বন্ধ করুন
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------- Withdraw ----------

function WithdrawPage({
  token,
  profile,
  withdraws,
  onBack,
}: {
  token: string;
  profile: Profile;
  withdraws: import("./shared").RequestRow[];
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [setupStage, setSetupStage] = useState<"none" | "method" | "number">("none");
  const [method, setMethod] = useState<"bkash" | "nagad">(profile.payoutMethod ?? "bkash");
  const [number, setNumber] = useState("");
  const [setupError, setSetupError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [doneId, setDoneId] = useState<number | null>(null);

  const savePayout = useMutation({
    mutationFn: async () => await api.savePayout({ token, method, number: number.trim() }),
    onSuccess: () => {
      setSetupStage("none");
      queryClient.invalidateQueries({ queryKey: ["me", token] });
    },
    onError: (e) => setSetupError(errMsg(e)),
  });

  const withdraw = useMutation({
    mutationFn: async () => await api.submitWithdraw({ token, amount: Number(amount) }),
    onSuccess: (r) => {
      setConfirming(false);
      setDoneId(r.requestId);
      setAmount("");
      queryClient.invalidateQueries({ queryKey: ["me", token] });
      queryClient.invalidateQueries({ queryKey: ["activity", token] });
    },
    onError: (e) => {
      setConfirming(false);
      setError(errMsg(e));
    },
  });

  const saved = profile.payoutMethod && profile.payoutNumber;

  return (
    <div className="pb-8">
      <PageHeader title="উইথড্র" onBack={onBack} />
      <div className="px-4">
        {/* Payout card */}
        <button
          type="button"
          onClick={() => { setSetupError(null); setSetupStage("method"); }}
          aria-label="পেআউট কার্ড — টাকা নেওয়ার মাধ্যম ও নম্বর সেট করুন"
          className="card-shine block w-full rounded-3xl bg-gradient-to-br from-[#0b3d2e] via-[#14624a] to-[#082a1f] p-5 text-left text-white shadow-lg"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-emerald-200/80">Payout Card</p>
              <p className="mt-1 text-lg font-extrabold">টাকা নেওয়ার কার্ড</p>
            </div>
            <span className="text-3xl" aria-hidden>💳</span>
          </div>
          <div className="mt-5 flex h-9 w-12 items-center justify-center rounded-md bg-gradient-to-br from-yellow-200 to-yellow-500 text-[10px] font-bold text-yellow-900">
            CHIP
          </div>
          {saved ? (
            <>
              <p className="mt-4 text-xl font-bold tracking-[0.18em]">
                {profile.payoutNumber!.slice(0, 3)}••••{profile.payoutNumber!.slice(-4)}
              </p>
              <p className="mt-1 text-sm text-emerald-100/90">
                {profile.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"} · {profile.name}
              </p>
              <p className="mt-3 inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-bold ring-1 ring-white/25">
                নম্বর বদলাতে চাপ দিন
              </p>
            </>
          ) : (
            <>
              <p className="mt-4 text-xl font-bold tracking-[0.18em]">•••• •••• ••••</p>
              <p className="mt-1 text-sm text-emerald-100/90">কোনো নম্বর সেভ করা নেই</p>
              <p className="mt-3 inline-block rounded-full bg-[var(--gold-bright)] px-3 py-1 text-xs font-extrabold text-[#3d2700]">
                সেট করতে চাপ দিন
              </p>
            </>
          )}
        </button>

        {/* Withdraw form — only after a number is saved */}
        {saved ? (
          <section className="mt-4 rounded-3xl bg-[var(--surface)] p-5 shadow-sm ring-1 ring-[var(--border)]">
            <h2 className="text-lg font-extrabold">কয়েন উইথড্র করুন</h2>
            <p className="text-sm text-[var(--dim)]">
              ব্যালেন্স: <b className="tabular-nums">{coins(profile.coins)}</b> কয়েন · সর্বনিম্ন 500
            </p>
            <div className="mt-3">
              <label htmlFor="withdraw-amount" className="text-sm font-semibold">পরিমাণ (কয়েন)</label>
              <input
                id="withdraw-amount"
                {...FIELDS.submitWithdraw.amount}
                inputMode="numeric"
                placeholder="500"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                className={`${inputCls} mt-1 text-center text-2xl font-extrabold tabular-nums`}
              />
              <FieldError msg={error} />
            </div>
            <button
              type="button"
              className={`${primaryBtn} mt-3`}
              onClick={() => {
                setError(null);
                const n = Number(amount);
                if (!Number.isInteger(n) || n < 500) return setError("কমপক্ষে 500 কয়েন উইথড্র করতে হবে");
                if (n > profile.coins) return setError("ব্যালেন্সের বেশি উইথড্র করা যাবে না");
                setConfirming(true);
              }}
            >
              Withdraw
            </button>
            <p className="mt-2 text-xs text-[var(--dim)]">
              Submit করলে কয়েন কেটে রিকোয়েস্ট অ্যাডমিনের কাছে যাবে — যাচাইয়ের পর{" "}
              {profile.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"} নম্বর {profile.payoutNumber}-এ টাকা পাঠানো হবে।
            </p>
          </section>
        ) : (
          <p className="mt-4 rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm text-[var(--dim)] ring-1 ring-[var(--border)]">
            উইথড্র করতে আগে উপরের কার্ডে চাপ দিয়ে বিকাশ/নগদ নম্বর সেভ করুন।
          </p>
        )}

        {doneId !== null && (
          <div className="anim-pop mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-100">
            ✅ উইথড্র রিকোয়েস্ট #{doneId} পাঠানো হয়েছে — অবস্থা: পেন্ডিং। অ্যাডমিন টাকা পাঠালে এখানে "টাকা পাঠানো হয়েছে" দেখাবে।
          </div>
        )}

        {/* My withdraw requests */}
        <h3 className="mb-2 mt-6 text-base font-extrabold">আমার উইথড্র রিকোয়েস্ট</h3>
        {withdraws.length === 0 ? (
          <p className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm text-[var(--dim)] ring-1 ring-[var(--border)]">
            এখনো কোনো উইথড্র রিকোয়েস্ট নেই
          </p>
        ) : (
          <ul className="space-y-2">
            {withdraws.map((w) => (
              <li key={w.id} className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                <div className="flex-1">
                  <p className="font-bold tabular-nums">{coins(w.amount)} কয়েন</p>
                  <p className="text-xs text-[var(--dim)]">
                    {w.method === "bkash" ? "বিকাশ" : "নগদ"} · {w.detail} · {timeAgo(w.createdAt)}
                  </p>
                </div>
                <StatusChip status={w.status} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Payout setup: method first, then number */}
      {setupStage === "method" && (
        <Modal label="টাকা নেওয়ার মাধ্যম বেছে নিন" onClose={() => setSetupStage("none")}>
          <h3 className="text-lg font-extrabold">কিসে টাকা নেবেন?</h3>
          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              onClick={() => { setMethod("bkash"); setSetupError(null); setSetupStage("number"); }}
              className="flex w-full items-center gap-3 rounded-2xl bg-[#e2136e] px-4 py-4 text-left text-white shadow"
            >
              <span className="text-2xl font-extrabold italic">bKash</span>
              <span className="ml-auto text-sm font-semibold">বিকাশ →</span>
            </button>
            <button
              type="button"
              onClick={() => { setMethod("nagad"); setSetupError(null); setSetupStage("number"); }}
              className="flex w-full items-center gap-3 rounded-2xl bg-[#ee4023] px-4 py-4 text-left text-white shadow"
            >
              <span className="text-2xl font-extrabold">নগদ</span>
              <span className="ml-auto text-sm font-semibold">Nagad →</span>
            </button>
          </div>
          <button type="button" onClick={() => setSetupStage("none")} className="mt-4 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বাতিল
          </button>
        </Modal>
      )}
      {setupStage === "number" && (
        <Modal label="নম্বর সেভ করুন" onClose={() => setSetupStage("none")}>
          <h3 className="text-lg font-extrabold">{method === "bkash" ? "বিকাশ" : "নগদ"} নম্বর সেভ করুন</h3>
          <form
            className="mt-3 space-y-3"
            onSubmit={(ev: FormEvent) => {
              ev.preventDefault();
              setSetupError(null);
              if (!/^\d{11}$/.test(number.trim())) return setSetupError("সঠিক 11 ডিজিটের নম্বর দিন");
              savePayout.mutate();
            }}
          >
            <div>
              <label htmlFor="payout-number" className="text-sm font-semibold">11 ডিজিটের নম্বর</label>
              <input
                id="payout-number"
                {...FIELDS.savePayout.number}
                type="tel"
                placeholder="01XXXXXXXXX"
                value={number}
                onChange={(e) => setNumber(e.target.value.replace(/[^\d]/g, ""))}
                className={inputCls}
              />
              <FieldError msg={setupError} />
            </div>
            <button type="submit" disabled={savePayout.isPending} className={primaryBtn}>
              {savePayout.isPending ? "সেভ হচ্ছে…" : "নম্বর সেভ করুন"}
            </button>
            <button type="button" onClick={() => setSetupStage("method")} className="w-full py-1 text-sm font-semibold text-[var(--dim)]">
              ← মাধ্যম বদলান
            </button>
          </form>
        </Modal>
      )}

      {confirming && (
        <Modal label="উইথড্র নিশ্চিত করুন" onClose={() => setConfirming(false)}>
          <h3 className="text-lg font-extrabold">নিশ্চিত করছেন?</h3>
          <div className="mt-3 space-y-1.5 rounded-2xl bg-[var(--surface-2)] p-4 text-sm ring-1 ring-[var(--border)]">
            <p>পরিমাণ: <b className="tabular-nums">{coins(Number(amount) || 0)} কয়েন</b></p>
            <p>মাধ্যম: <b>{profile.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"}</b></p>
            <p>নম্বর: <b>{profile.payoutNumber}</b></p>
          </div>
          <FieldError msg={error} />
          <button
            type="button"
            disabled={withdraw.isPending}
            onClick={() => withdraw.mutate()}
            className={`${primaryBtn} mt-4`}
          >
            {withdraw.isPending ? "পাঠানো হচ্ছে…" : "হ্যাঁ, উইথড্র করুন"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="mt-2 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বাতিল
          </button>
        </Modal>
      )}
    </div>
  );
}

// ---------- Profile ----------

function ProfilePage({
  data,
  onBack,
  onEdit,
  onTopup,
  onWithdraw,
  onRefer,
  onHistory,
  onSettings,
  onHelp,
  onLogout,
}: {
  data: MeData;
  onBack: () => void;
  onEdit: () => void;
  onTopup: () => void;
  onWithdraw: () => void;
  onRefer: () => void;
  onHistory: () => void;
  onSettings: () => void;
  onHelp: () => void;
  onLogout: () => void;
}) {
  const p = data.profile;
  const rows: { label: string; icon: string; sub?: string; fn: () => void }[] = [
    { label: "Add coins", icon: "➕", sub: "টপআপ করুন", fn: onTopup },
    {
      label: "Withdraw",
      icon: "💸",
      sub: p.payoutNumber
        ? `${p.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"} · ${p.payoutNumber}`
        : "নম্বর সেভ করা নেই",
      fn: onWithdraw,
    },
    { label: "Refer & Earn", icon: "🎁", sub: `কোড: ${p.referCode}`, fn: onRefer },
    { label: "হিস্ট্রি", icon: "🧾", fn: onHistory },
  ];
  return (
    <div className="pb-8">
      <PageHeader title="প্রোফাইল" onBack={onBack} />
      <div className="px-4">
        <section className="overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]">
          <div className="card-shine bg-gradient-to-br from-[#0b3d2e] via-[#14624a] to-[#0b3d2e] px-5 pb-5 pt-6 text-white">
            <div className="flex items-center gap-4">
              <Avatar avatar={p.avatar} size={68} ring />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-extrabold">
                  {p.name} <span aria-hidden>{p.flag}</span>
                </h2>
                <p className="text-sm text-emerald-100/90">
                  {p.code} · {p.phone}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[var(--gold-bright)] px-2.5 py-0.5 text-xs font-extrabold text-[#4a2f00]">
                    LEVEL {p.level}
                  </span>
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-bold ring-1 ring-white/25">
                    🪙 <span className="tabular-nums">{coins(p.coins)}</span> কয়েন
                  </span>
                  {p.hasDeposited ? (
                    <span className="rounded-full bg-emerald-400/25 px-2.5 py-0.5 text-xs font-bold ring-1 ring-emerald-200/40">
                      ✓ অ্যাক্টিভ অ্যাকাউন্ট
                    </span>
                  ) : (
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold ring-1 ring-white/20">
                      অ্যাক্টিভ নয় — প্রথম টপআপ বাকি
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="mt-4">
              <div className="h-2.5 overflow-hidden rounded-full bg-black/30">
                <div
                  className="h-full rounded-full bg-[var(--gold-bright)]"
                  style={{ width: `${(p.xpIntoLevel / p.xpForNextLevel) * 100}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-emerald-100/80">
                XP {bn(p.xpIntoLevel)}/{bn(p.xpForNextLevel)} — লেভেল {p.level + 1} পেতে
              </p>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-2xl bg-black/25 px-3 py-2">
              <div className="flex-1">
                <p className="text-[11px] text-emerald-100/80">আমার রেফার কোড</p>
                <p className="text-base font-extrabold tracking-widest">{p.referCode}</p>
              </div>
              <CopyButton text={p.referCode} label="রেফার কোড কপি করুন" />
            </div>
          </div>
          <button
            type="button"
            onClick={onEdit}
            className="w-full py-3.5 text-center font-extrabold text-[var(--accent)]"
          >
            ✏️ Edit profile
          </button>
        </section>

        <section className="mt-4 overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]">
          {rows.map((r, i) => (
            <button
              key={r.label}
              type="button"
              onClick={r.fn}
              className={`flex w-full items-center gap-3 px-4 py-3.5 text-left ${i > 0 ? "border-t border-[var(--border)]" : ""}`}
            >
              <span className="text-xl" aria-hidden>{r.icon}</span>
              <span className="flex-1">
                <span className="block font-bold">{r.label}</span>
                {r.sub && <span className="block text-xs text-[var(--dim)]">{r.sub}</span>}
              </span>
              <span className="text-[var(--dim)]">→</span>
            </button>
          ))}
        </section>

        <h3 className="mb-2 mt-6 px-1 text-sm font-extrabold uppercase tracking-wide text-[var(--dim)]">More</h3>
        <section className="overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]">
          <button type="button" onClick={onSettings} className="flex w-full items-center gap-3 border-t border-[var(--border)] px-4 py-3.5 text-left">
            <span className="text-xl" aria-hidden>⚙️</span>
            <span className="flex-1 font-bold">Settings</span>
            <span className="text-[var(--dim)]">→</span>
          </button>
          <button type="button" onClick={onHelp} className="flex w-full items-center gap-3 border-t border-[var(--border)] px-4 py-3.5 text-left">
            <span className="text-xl" aria-hidden>❓</span>
            <span className="flex-1 font-bold">Help & Support</span>
            <span className="text-[var(--dim)]">→</span>
          </button>
          <button type="button" onClick={onLogout} className="flex w-full items-center gap-3 border-t border-[var(--border)] px-4 py-3.5 text-left">
            <span className="text-xl" aria-hidden>🚪</span>
            <span className="flex-1 font-bold text-[var(--danger)]">Log out</span>
          </button>
        </section>
      </div>
    </div>
  );
}

function EditProfilePage({
  token,
  profile,
  onBack,
}: {
  token: string;
  profile: Profile;
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile.name);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [flag, setFlag] = useState(profile.flag);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => await api.updateProfile({ token, name: name.trim(), avatar, flag }),
    onSuccess: () => {
      setSaved(true);
      queryClient.invalidateQueries({ queryKey: ["me", token] });
      setTimeout(onBack, 700);
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="pb-8">
      <PageHeader title="Edit profile" onBack={onBack} />
      <form
        className="space-y-5 px-4"
        onSubmit={(ev: FormEvent) => {
          ev.preventDefault();
          setError(null);
          if (name.trim().length < 2) return setError("নাম কমপক্ষে 2 অক্ষরের হতে হবে");
          save.mutate();
        }}
      >
        <div className="flex justify-center pt-2">
          <Avatar avatar={avatar} size={84} ring />
        </div>
        <div>
          <label htmlFor="edit-name" className="text-sm font-semibold">নাম</label>
          <input
            id="edit-name"
            {...FIELDS.updateProfile.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <p className="text-sm font-semibold" id="avatar-label">অবতার বেছে নিন</p>
          <div className="mt-2 grid grid-cols-6 gap-2" role="group" aria-labelledby="avatar-label">
            {AVATARS.map((a) => (
              <button
                key={a}
                type="button"
                aria-label={`অবতার ${a}`}
                aria-pressed={avatar === a}
                onClick={() => setAvatar(a)}
                className={`flex h-12 items-center justify-center rounded-2xl text-2xl ring-2 ${
                  avatar === a ? "bg-[var(--surface-2)] ring-[var(--gold)]" : "bg-[var(--surface)] ring-[var(--border)]"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-sm font-semibold" id="flag-label">দেশের পতাকা</p>
          <div className="mt-2 grid grid-cols-5 gap-2" role="group" aria-labelledby="flag-label">
            {FLAGS.map((f) => (
              <button
                key={f.flag}
                type="button"
                aria-label={f.name}
                aria-pressed={flag === f.flag}
                onClick={() => setFlag(f.flag)}
                className={`flex h-12 items-center justify-center rounded-2xl text-2xl ring-2 ${
                  flag === f.flag ? "bg-[var(--surface-2)] ring-[var(--gold)]" : "bg-[var(--surface)] ring-[var(--border)]"
                }`}
              >
                {f.flag}
              </button>
            ))}
          </div>
        </div>
        <FieldError msg={error} />
        <button type="submit" disabled={save.isPending} className={primaryBtn}>
          {saved ? "✓ সেভ হয়েছে" : save.isPending ? "সেভ হচ্ছে…" : "সেভ করুন"}
        </button>
      </form>
    </div>
  );
}

// ---------- Refer ----------

function ReferPage({ data, onBack }: { data: MeData; onBack: () => void }) {
  const p = data.profile;
  return (
    <div className="pb-8">
      <PageHeader title="Refer & Earn" onBack={onBack} />
      <div className="px-4">
        <section className="card-shine rounded-3xl bg-gradient-to-br from-[#8a5a00] via-[#c98f04] to-[#8a5a00] p-5 text-white shadow-lg">
          <p className="text-sm text-amber-100/90">বন্ধুদের আমন্ত্রণ জানান, বোনাস পান</p>
          <h2 className="mt-1 text-xl font-extrabold">প্রতি রেফারে 150 কয়েন</h2>
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-black/25 px-4 py-3">
            <div className="flex-1">
              <p className="text-[11px] text-amber-100/80">আপনার রেফার কোড</p>
              <p className="text-2xl font-extrabold tracking-[0.2em]">{p.referCode}</p>
            </div>
            <CopyButton text={p.referCode} label="রেফার কোড কপি করুন" />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-amber-50/90">
            বন্ধু অ্যাকাউন্ট খোলার সময় এই কোড ব্যবহার করলেই হবে — কোডটি তাকে পাঠিয়ে দিন।
          </p>
        </section>

        <section className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-[var(--surface)] px-2 py-3.5 ring-1 ring-[var(--border)]">
            <p className="text-xl font-extrabold tabular-nums">{bn(data.invitedCount)}</p>
            <p className="text-xs text-[var(--dim)]">আমন্ত্রিত বন্ধু</p>
          </div>
          <div className="rounded-2xl bg-[var(--surface)] px-2 py-3.5 ring-1 ring-[var(--border)]">
            <p className="text-xl font-extrabold tabular-nums">{coins(data.referralEarned)}</p>
            <p className="text-xs text-[var(--dim)]">মোট বোনাস পেয়েছেন</p>
          </div>
          <div className="rounded-2xl bg-[var(--surface)] px-2 py-3.5 ring-1 ring-[var(--border)]">
            <p className="text-xl font-extrabold tabular-nums">{bn(data.referralPendingCount)}</p>
            <p className="text-xs text-[var(--dim)]">পেন্ডিং বোনাস</p>
          </div>
        </section>

        <section className="mt-4 rounded-3xl bg-[var(--surface)] p-5 ring-1 ring-[var(--border)]">
          <h3 className="font-extrabold">কীভাবে কাজ করে</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--dim)]">
            <li>বন্ধু আপনার কোড দিয়ে অ্যাকাউন্ট খুলবে।</li>
            <li>বন্ধু <b>300 বা বেশি</b> কয়েনের টপআপ করলে (অ্যাডমিন অনুমোদনের পর) বোনাস তৈরি হবে।</li>
            <li>
              আপনার অ্যাকাউন্ট <b>অ্যাক্টিভ</b> থাকলে (আগে নিজে টপআপ করা থাকলে) সঙ্গে সঙ্গে{" "}
              <b>150 কয়েন</b> পেয়ে যাবেন।
            </li>
            <li>অ্যাক্টিভ না থাকলে বোনাস পেন্ডিং থাকবে — আপনি প্রথম টপআপ করলেই তা ছাড় হয়ে ব্যালেন্সে যোগ হবে।</li>
          </ol>
          {!p.hasDeposited && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-900/25 dark:text-amber-100">
              আপনার অ্যাকাউন্ট এখনো অ্যাক্টিভ নয় — প্রথম টপআপ করলেই অ্যাক্টিভ হবে।
            </p>
          )}
          {data.referrerCode && (
            <p className="mt-3 text-sm text-[var(--dim)]">
              আপনি <b>{data.referrerCode}</b>-এর কোড ব্যবহার করে অ্যাকাউন্ট খুলেছেন।
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------- History ----------

function HistoryPage({
  topups,
  withdraws,
  history,
  loading,
  onBack,
}: {
  topups: import("./shared").RequestRow[];
  withdraws: import("./shared").RequestRow[];
  history: import("./shared").LedgerRow[];
  loading: boolean;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"coins" | "topup" | "withdraw">("coins");
  return (
    <div className="pb-8">
      <PageHeader title="হিস্ট্রি" onBack={onBack} />
      <div className="px-4">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface)] p-1 ring-1 ring-[var(--border)]">
          {(
            [
              ["coins", "কয়েন"],
              ["topup", "টপআপ"],
              ["withdraw", "উইথড্র"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={`rounded-xl py-2 text-sm font-bold ${
                tab === key ? "bg-[var(--accent-strong)] text-white shadow" : "text-[var(--dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-[var(--dim)]">লোড হচ্ছে…</p>
        ) : tab === "coins" ? (
          history.length === 0 ? (
            <Empty text="এখনো কোনো কয়েন লেনদেন হয়নি" />
          ) : (
            <ul className="mt-3 space-y-2">
              {history.map((h) => (
                <li key={h.id} className="rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                  <div className="flex items-center gap-2">
                    <KindTag kind={h.kind} />
                    <span className={`ml-auto text-base font-extrabold tabular-nums ${h.delta >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                      {h.delta >= 0 ? "+" : ""}{coins(h.delta)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm">{h.note}</p>
                  <p className="text-xs text-[var(--dim)]">
                    ব্যালেন্স: <span className="tabular-nums">{coins(h.balanceAfter)}</span> · {fullDate(h.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )
        ) : (
          <RequestList rows={tab === "topup" ? topups : withdraws} kind={tab} />
        )}
      </div>
    </div>
  );
}

function RequestList({ rows, kind }: { rows: import("./shared").RequestRow[]; kind: "topup" | "withdraw" }) {
  if (rows.length === 0) {
    return <Empty text={kind === "topup" ? "এখনো কোনো টপআপ রিকোয়েস্ট নেই" : "এখনো কোনো উইথড্র রিকোয়েস্ট নেই"} />;
  }
  return (
    <ul className="mt-3 space-y-2">
      {rows.map((r) => (
        <li key={r.id} className="rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
          <div className="flex items-center gap-2">
            <p className="font-extrabold tabular-nums">{coins(r.amount)} কয়েন</p>
            <span className="ml-auto"><StatusChip status={r.status} /></span>
          </div>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {r.method === "bkash" ? "বিকাশ" : "নগদ"} · {r.detail}
            {r.txnId && <> · TxID: {r.txnId}</>}
          </p>
          <p className="text-xs text-[var(--dim)]">{fullDate(r.createdAt)} · {timeAgo(r.createdAt)}</p>
        </li>
      ))}
    </ul>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="mt-3 rounded-2xl bg-[var(--surface)] px-4 py-8 text-center text-sm text-[var(--dim)] ring-1 ring-[var(--border)]">
      {text}
    </div>
  );
}

// ---------- Settings & Help ----------

function SettingsPage({
  profile,
  onBack,
  onEdit,
  onWithdraw,
  onHelp,
  onLogout,
}: {
  profile: Profile;
  onBack: () => void;
  onEdit: () => void;
  onWithdraw: () => void;
  onHelp: () => void;
  onLogout: () => void;
}) {
  const rows = [
    { label: "Edit profile", icon: "✏️", sub: "নাম, অবতার, পতাকা", fn: onEdit },
    {
      label: "পেআউট নম্বর",
      icon: "💳",
      sub: profile.payoutNumber
        ? `${profile.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"} · ${profile.payoutNumber}`
        : "সেভ করা নেই",
      fn: onWithdraw,
    },
    { label: "Help & Support", icon: "❓", fn: onHelp },
  ];
  return (
    <div className="pb-8">
      <PageHeader title="Settings" onBack={onBack} />
      <div className="px-4">
        <section className="overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]">
          {rows.map((r, i) => (
            <button
              key={r.label}
              type="button"
              onClick={r.fn}
              className={`flex w-full items-center gap-3 px-4 py-3.5 text-left ${i > 0 ? "border-t border-[var(--border)]" : ""}`}
            >
              <span className="text-xl" aria-hidden>{r.icon}</span>
              <span className="flex-1">
                <span className="block font-bold">{r.label}</span>
                {r.sub && <span className="block text-xs text-[var(--dim)]">{r.sub}</span>}
              </span>
              <span className="text-[var(--dim)]">→</span>
            </button>
          ))}
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center gap-3 border-t border-[var(--border)] px-4 py-3.5 text-left"
          >
            <span className="text-xl" aria-hidden>🚪</span>
            <span className="flex-1 font-bold text-[var(--danger)]">Log out</span>
          </button>
        </section>
        <p className="mt-4 px-1 text-xs leading-relaxed text-[var(--dim)]">
          কয়েন সম্পূর্ণ ভার্চুয়াল — এর কোনো আসল টাকার মূল্য নেই, কেনা-বেচা বা ক্যাশ-আউট করা যায় না।
        </p>
      </div>
    </div>
  );
}

function HelpPage({ onBack }: { onBack: () => void }) {
  const faqs = [
    {
      q: "টপআপ করলে কয়েন সঙ্গে সঙ্গে আসে না কেন?",
      a: "টাকা পাঠানোর পর আপনার রিকোয়েস্ট অ্যাডমিন প্যানেলে যায়। অ্যাডমিন নম্বর ও Transaction ID যাচাই করে কয়েন যোগ করেন — তাই কিছুটা সময় লাগতে পারে। অবস্থা হিস্ট্রি পেজে দেখতে পাবেন।",
    },
    {
      q: "উইথড্র কীভাবে কাজ করে?",
      a: "আগে Payout Card-এ বিকাশ/নগদ নম্বর সেভ করুন। তারপর কমপক্ষে 500 কয়েন উইথড্র করলে কয়েন কেটে রিকোয়েস্ট অ্যাডমিনের কাছে যায়। যাচাইয়ের পর সেভ করা নম্বরে টাকা পাঠানো হয়; রিকোয়েস্ট বাতিল হলে কয়েন ব্যালেন্সে ফেরত আসে।",
    },
    {
      q: "রেফার বোনাস কখন পাব?",
      a: "আপনার কোড দিয়ে অ্যাকাউন্ট খোলা বন্ধু 300+ কয়েন টপআপ করলে 150 কয়েন বোনাস তৈরি হয়। আপনার নিজের অ্যাকাউন্ট অ্যাক্টিভ (আগে টপআপ করা) থাকলে বোনাস সঙ্গে সঙ্গে পাবেন, নাহলে আপনার প্রথম টপআপের পর ছাড় হবে।",
    },
    {
      q: "পাসওয়ার্ড ভুলে গেলে?",
      a: "লগইন পেজে 'পাসওয়ার্ড ভুলে গেছেন?' চাপুন — নম্বরে 6 ডিজিটের কোড যাবে, তা দিয়ে নতুন পাসওয়ার্ড সেট করা যাবে।",
    },
  ];
  return (
    <div className="pb-8">
      <PageHeader title="Help & Support" onBack={onBack} />
      <div className="space-y-3 px-4">
        {faqs.map((f) => (
          <section key={f.q} className="rounded-3xl bg-[var(--surface)] p-4 ring-1 ring-[var(--border)]">
            <h3 className="font-extrabold">{f.q}</h3>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{f.a}</p>
          </section>
        ))}
      </div>
    </div>
  );
}

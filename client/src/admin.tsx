import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { FIELDS } from "./fields";
import {
Avatar, CopyButton, FieldError, KindTag, Modal, PageHeader, StatusChip,
bn, coins, errMsg, fullDate, inputCls, primaryBtn, timeAgo,
type RequestRow,
} from "./shared";

type Overview = ApiResponse<typeof api, "adminOverview">;
type UserHit = ApiResponse<typeof api, "adminSearchUsers">["users"][number];

type AdminPage = "dashboard" | "give" | "topups" | "withdraws" | "users" | "userDetail" | "history";

export function AdminApp({
  adminToken,
  onSetToken,
  onExit,
}: {
  adminToken: string | null;
  onSetToken: (t: string | null) => void;
  onExit: () => void;
}) {
  if (!adminToken) {
    return <AdminGate onSetToken={onSetToken} onExit={onExit} />;
  }
  return <AdminShell adminToken={adminToken} onSetToken={onSetToken} onExit={onExit} />;
}

// ---------- Gate ----------

function AdminGate({
  onSetToken,
  onExit,
}: {
  onSetToken: (t: string) => void;
  onExit: () => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: async () => await api.adminLogin({ password }),
    onSuccess: (r) => onSetToken(r.adminToken),
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-8 pt-safe">
      <button
        type="button"
        onClick={onExit}
        aria-label="ফিরে যান"
        className="flex h-10 w-10 items-center justify-center self-start rounded-full bg-[var(--surface)] text-lg shadow-sm ring-1 ring-[var(--border)]"
      >
        ←
      </button>
      <div className="mt-8 rounded-3xl bg-gradient-to-br from-[#0b3d2e] to-[#082a1f] p-6 text-white shadow-xl">
        <p className="text-4xl" aria-hidden>🛠️</p>
        <h1 className="mt-2 text-2xl font-extrabold">অ্যাডমিন প্যানেল</h1>
        <p className="mt-1 text-sm text-emerald-100/85">পাসওয়ার্ড দিয়ে লগইন করুন</p>
      </div>
      <form
        className="mt-5 space-y-3"
        onSubmit={(ev: FormEvent) => {
          ev.preventDefault();
          setError(null);
          if (password.length < 4) return setError("পাসওয়ার্ড কমপক্ষে 4 অক্ষরের হতে হবে");
          login.mutate();
        }}
      >
        <div>
          <label htmlFor="admin-pass" className="text-sm font-semibold">অ্যাডমিন পাসওয়ার্ড</label>
          <input
            id="admin-pass"
            {...FIELDS.adminLogin.password}
            type="password"
            autoComplete="current-password"
            placeholder="পাসওয়ার্ড"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputCls}
          />
        </div>
        <FieldError msg={error} />
        <button type="submit" disabled={login.isPending} className={primaryBtn}>
          {login.isPending ? "লোড হচ্ছে…" : "লগইন করুন"}
        </button>
        <button
          type="button"
          onClick={onExit}
          className="w-full py-1 text-center text-sm font-semibold text-[var(--dim)]"
        >
          ← গেমে ফিরুন
        </button>
      </form>
    </div>
  );
}

// ---------- Shell ----------

function AdminShell({
  adminToken,
  onSetToken,
  onExit,
}: {
  adminToken: string;
  onSetToken: (t: string | null) => void;
  onExit: () => void;
}) {
  const [page, setPage] = useState<AdminPage>("dashboard");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);

  const overview = useQuery({
    queryKey: ["admin", "overview", adminToken],
    queryFn: () => api.adminOverview({ adminToken }),
    refetchInterval: 15000,
  });

  const logout = useMutation({
    mutationFn: async () => await api.adminLogout({ adminToken }),
    onSettled: () => onSetToken(null),
  });

  const go = (p: AdminPage) => {
    setPage(p);
    window.scrollTo({ top: 0 });
  };

  if (overview.error) {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-bold">অ্যাডমিন সেশন শেষ হয়ে গেছে</p>
        <p className="text-sm text-[var(--dim)]">{errMsg(overview.error)}</p>
        <button type="button" onClick={() => onSetToken(null)} className={primaryBtn}>
          আবার লগইন করুন
        </button>
        <button type="button" onClick={onExit} className="text-sm font-semibold text-[var(--dim)]">
          গেমে ফিরুন
        </button>
      </div>
    );
  }

  const ov = overview.data;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-md">
      {page === "dashboard" && (
        <AdminDashboard
          adminToken={adminToken}
          ov={ov}
          loading={overview.isPending}
          onGo={go}
          onSelectUser={(id) => {
            setSelectedUserId(id);
            go("userDetail");
          }}
          onExit={onExit}
          onLogout={() => logout.mutate()}
        />
      )}
      {page === "give" && (
        <GiveCoinsPage adminToken={adminToken} onBack={() => go("dashboard")} />
      )}
      {page === "topups" && (
        <AdminTopupsPage adminToken={adminToken} onBack={() => go("dashboard")} />
      )}
      {page === "withdraws" && (
        <AdminWithdrawsPage adminToken={adminToken} onBack={() => go("dashboard")} />
      )}
      {page === "users" && (
        <AdminUsersPage
          adminToken={adminToken}
          onBack={() => go("dashboard")}
          onSelect={(id) => {
            setSelectedUserId(id);
            go("userDetail");
          }}
        />
      )}
      {page === "userDetail" && selectedUserId !== null && (
        <AdminUserDetailPage
          adminToken={adminToken}
          userId={selectedUserId}
          onBack={() => go("users")}
        />
      )}
      {page === "history" && (
        <AdminHistoryPage adminToken={adminToken} onBack={() => go("dashboard")} />
      )}
    </div>
  );
}

function AdminDashboard({
  adminToken,
  ov,
  loading,
  onGo,
  onSelectUser,
  onExit,
  onLogout,
}: {
  adminToken: string;
  ov: Overview | undefined;
  loading: boolean;
  onGo: (p: AdminPage) => void;
  onSelectUser: (id: number) => void;
  onExit: () => void;
  onLogout: () => void;
}) {
  const pendingTopups = useQuery({
    queryKey: ["admin", "topups", adminToken, "pending"],
    queryFn: () => api.adminListTopups({ adminToken, status: "pending" }),
    refetchInterval: 15000,
  });
  const users = useQuery({
    queryKey: ["admin", "users", adminToken, ""],
    queryFn: () => api.adminSearchUsers({ adminToken, query: "" }),
    refetchInterval: 15000,
  });
  const stats = [
    { label: "মোট ইউজার", value: ov ? bn(ov.totalUsers) : "…", icon: "👥" },
    { label: "মোট কয়েন (সার্কুলেশন)", value: ov ? coins(ov.totalCoins) : "…", icon: "🪙" },
    { label: "অনুমোদিত টপআপ মোট", value: ov ? coins(ov.approvedTopupTotal) : "…", icon: "📥" },
    { label: "পেইড উইথড্র মোট", value: ov ? coins(ov.paidWithdrawTotal) : "…", icon: "📤" },
    {
      label: "পেন্ডিং মোট",
      value: ov ? `${bn(ov.pendingTopups + ov.pendingWithdraws)}টি` : "…",
      icon: "⏳",
    },
    {
      label: "ব্যান করা ইউজার",
      value: ov ? `${bn(ov.bannedUsers)}জন` : "…",
      icon: "🚫",
    },
  ];
  const sections: { page: AdminPage; label: string; icon: string; sub: string; badge?: number }[] = [
    {
      page: "topups",
      label: "টপআপ রিকোয়েস্ট",
      icon: "📥",
      sub: ov ? `পেন্ডিং ${bn(ov.pendingTopups)}টি · ${coins(ov.pendingTopupAmount)} কয়েন` : "…",
      badge: ov?.pendingTopups,
    },
    {
      page: "withdraws",
      label: "উইথড্র রিকোয়েস্ট",
      icon: "📤",
      sub: ov ? `পেন্ডিং ${bn(ov.pendingWithdraws)}টি · ${coins(ov.pendingWithdrawAmount)} কয়েন` : "…",
      badge: ov?.pendingWithdraws,
    },
    { page: "give", label: "কয়েন দাও", icon: "🪙", sub: "ইউজার আইডি দিয়ে যোগ / কাট / সেট" },
    { page: "users", label: "ইউজার", icon: "👥", sub: "সবার নাম, ইনফো ও ব্যালেন্স — প্রয়োজনে ব্যান করুন" },
    { page: "history", label: "হিস্ট্রি", icon: "🧾", sub: "সব কয়েন লেনদেনের রেকর্ড" },
  ];
  return (
    <div className="px-4 pb-8">
      <div className="flex items-center gap-2 pb-3 pt-safe">
        <button
          type="button"
          onClick={onExit}
          aria-label="গেমে ফিরুন"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-lg shadow-sm ring-1 ring-[var(--border)]"
        >
          ←
        </button>
        <h1 className="flex-1 text-lg font-extrabold">অ্যাডমিন প্যানেল</h1>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--danger)] ring-1 ring-[var(--border)]"
        >
          লগ আউট
        </button>
      </div>

      <section className="card-shine rounded-3xl bg-gradient-to-br from-[#0b3d2e] via-[#14624a] to-[#0b3d2e] p-5 text-white shadow-lg">
        <h2 className="text-xl font-extrabold">কন্ট্রোল রুম</h2>
        <p className="mt-1 text-sm text-emerald-100/85">
          {loading
            ? "লোড হচ্ছে…"
            : ov && ov.pendingTopups + ov.pendingWithdraws > 0
              ? `${bn(ov.pendingTopups + ov.pendingWithdraws)}টি রিকোয়েস্ট যাচাইয়ের অপেক্ষায়`
              : "কোনো পেন্ডিং রিকোয়েস্ট নেই"}
        </p>
      </section>

      <h3 className="mb-2 mt-6 px-1 text-sm font-extrabold uppercase tracking-wide text-[var(--dim)]">
        📥 পেন্ডিং টপআপ — কে submit করেছে
      </h3>
      {pendingTopups.isPending ? (
        <Loading />
      ) : !pendingTopups.data || pendingTopups.data.requests.length === 0 ? (
        <EmptyBox text="এখন কোনো পেন্ডিং টপআপ রিকোয়েস্ট নেই" />
      ) : (
        <>
          <ul className="space-y-2">
            {pendingTopups.data.requests.slice(0, 5).map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onGo("topups")}
                  className="w-full rounded-2xl bg-[var(--surface)] px-4 py-3 text-left ring-1 ring-[var(--border)]"
                >
                  <div className="flex items-center gap-2">
                    <p className="font-extrabold tabular-nums">{coins(r.amount)} কয়েন</p>
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${r.method === "bkash" ? "bg-[#e2136e]" : "bg-[#ee4023]"}`}>
                      {r.method === "bkash" ? "বিকাশ" : "নগদ"}
                    </span>
                    <span className="ml-auto"><StatusChip status={r.status} /></span>
                  </div>
                  <p className="mt-1 text-sm">
                    {r.userName} · <span className="text-[var(--dim)]">{r.userCode}</span>
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    প্রেরক: {r.detail} · TxID: {r.txnId} · {timeAgo(r.createdAt)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
          {pendingTopups.data.requests.length > 5 && (
            <button
              type="button"
              onClick={() => onGo("topups")}
              className="mt-2 w-full py-1 text-center text-sm font-bold text-[var(--accent)]"
            >
              সবগুলো দেখুন ({bn(pendingTopups.data.requests.length)}টি) →
            </button>
          )}
        </>
      )}

      <h3 className="mb-2 mt-6 px-1 text-sm font-extrabold uppercase tracking-wide text-[var(--dim)]">
        👥 সব ইউজার — নাম, ইনফো ও ব্যালেন্স
      </h3>
      {users.isPending ? (
        <Loading />
      ) : !users.data || users.data.users.length === 0 ? (
        <EmptyBox text="এখনো কোনো ইউজার অ্যাকাউন্ট খোলেনি" />
      ) : (
        <>
          <ul className="space-y-2">
            {users.data.users.slice(0, 8).map((u) => (
              <li key={u.profile.id}>
                <button
                  type="button"
                  onClick={() => onSelectUser(u.profile.id)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] px-4 py-3 text-left ring-1 ring-[var(--border)]"
                >
                  <Avatar avatar={u.profile.avatar} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 truncate font-extrabold">
                      <span className="truncate">{u.profile.name}</span>
                      <span aria-hidden>{u.profile.flag}</span>
                      {u.profile.banned && (
                        <span className="shrink-0 rounded-md bg-red-500 px-1.5 py-0.5 text-[11px] font-bold text-white">
                          🚫 ব্যান করা
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">
                      {u.profile.code} · {u.profile.phone} · লেভেল {u.profile.level}
                      {u.pendingTopups + u.pendingWithdraws > 0 &&
                        ` · ⏳ ${bn(u.pendingTopups + u.pendingWithdraws)}টি পেন্ডিং`}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-extrabold tabular-nums">{coins(u.profile.coins)}</span>
                    <span className="text-[11px] text-[var(--dim)]">কয়েন</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {users.data.users.length > 8 && (
            <button
              type="button"
              onClick={() => onGo("users")}
              className="mt-2 w-full py-1 text-center text-sm font-bold text-[var(--accent)]"
            >
              সব ইউজার দেখুন →
            </button>
          )}
          <p className="mt-1 px-1 text-xs text-[var(--dim)]">
            যেকোনো ইউজারে চাপ দিলে তার বিবরণ খুলবে — সেখান থেকে কয়েন দেওয়া ও অ্যাকাউন্ট ব্যান করা যাবে।
          </p>
        </>
      )}

      <section className="mt-4 grid grid-cols-2 gap-2" aria-label="পরিসংখ্যান">
        {stats.map((s) => (
          <div
            key={s.label}
            className="rounded-2xl bg-[var(--surface)] px-4 py-3.5 ring-1 ring-[var(--border)]"
          >
            <p className="text-xs font-semibold text-[var(--dim)]">
              <span aria-hidden>{s.icon}</span> {s.label}
            </p>
            <p className="mt-0.5 text-xl font-extrabold tabular-nums">{s.value}</p>
          </div>
        ))}
      </section>

      <h3 className="mb-2 mt-6 px-1 text-sm font-extrabold uppercase tracking-wide text-[var(--dim)]">
        সেকশন — যেকোনোটিতে চাপ দিলে আলাদা পেজ খুলবে
      </h3>
      <section className="space-y-2">
        {sections.map((s) => (
          <button
            key={s.page}
            type="button"
            onClick={() => onGo(s.page)}
            className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] px-4 py-4 text-left shadow-sm ring-1 ring-[var(--border)]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface-2)] text-xl" aria-hidden>
              {s.icon}
            </span>
            <span className="flex-1">
              <span className="block font-extrabold">{s.label}</span>
              <span className="block text-xs text-[var(--dim)]">{s.sub}</span>
            </span>
            {s.badge !== undefined && s.badge > 0 && (
              <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1.5 text-xs font-extrabold text-white">
                {bn(s.badge)}
              </span>
            )}
            <span className="text-[var(--dim)]">→</span>
          </button>
        ))}
      </section>
    </div>
  );
}

// ---------- Give coins ----------

function GiveCoinsPage({
  adminToken,
  onBack,
}: {
  adminToken: string;
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [mode, setMode] = useState<"add" | "deduct" | "set">("add");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const search = useQuery({
    queryKey: ["admin", "give-search", adminToken, searched],
    queryFn: () => api.adminSearchUsers({ adminToken, query: searched ?? "" }),
    enabled: searched !== null,
  });
  const found: UserHit | undefined = search.data?.users.find(
    (u) => u.profile.code.toLowerCase() === (searched ?? "").toLowerCase(),
  );

  const adjust = useMutation({
    mutationFn: async () =>
      await api.adminAdjustCoins({
        adminToken,
        userCode: code.trim(),
        mode,
        amount: Number(amount),
        note: note.trim(),
      }),
    onSuccess: (r) => {
      setConfirming(false);
      setDoneMsg(
        `✓ ${r.userName} (${r.userCode}) — ${r.delta >= 0 ? "+" : ""}${coins(r.delta)} কয়েন। নতুন ব্যালেন্স: ${coins(r.newBalance)}`,
      );
      setAmount("");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => {
      setConfirming(false);
      setError(errMsg(e));
    },
  });

  return (
    <div className="pb-8">
      <PageHeader title="কয়েন দাও" onBack={onBack} />
      <div className="px-4">
        <section className="rounded-3xl bg-[var(--surface)] p-5 ring-1 ring-[var(--border)]">
          <h2 className="font-extrabold">ধাপ 1 — ইউজার খুঁজুন</h2>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(ev: FormEvent) => {
              ev.preventDefault();
              setDoneMsg(null);
              setError(null);
              if (code.trim().length < 3) return setError("ইউজার আইডি দিন (যেমন LC1001)");
              setSearched(code.trim());
            }}
          >
            <input
              aria-label="ইউজার আইডি"
              {...FIELDS.adminAdjustCoins.userCode}
              placeholder="LC1001"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className={inputCls}
            />
            <button type="submit" className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-bold text-white">
              খুঁজুন
            </button>
          </form>
          {searched !== null && search.isPending && (
            <p className="mt-3 text-sm text-[var(--dim)]">খোঁজা হচ্ছে…</p>
          )}
          {searched !== null && !search.isPending && !found && (
            <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 ring-1 ring-red-200 dark:bg-red-900/25 dark:text-red-200">
              এই আইডিতে কোনো ইউজার নেই
            </p>
          )}
          {found && (
            <div className="anim-pop mt-3 flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3 ring-1 ring-[var(--border)]">
              <Avatar avatar={found.profile.avatar} size={46} />
              <div className="flex-1">
                <p className="font-extrabold">
                  {found.profile.name} <span aria-hidden>{found.profile.flag}</span>
                  {found.profile.banned && (
                    <span className="ml-1.5 rounded-md bg-red-500 px-1.5 py-0.5 align-middle text-[11px] font-bold text-white">
                      🚫 ব্যান করা
                    </span>
                  )}
                </p>
                <p className="text-xs text-[var(--dim)]">
                  {found.profile.code} · {found.profile.phone} · লেভেল {found.profile.level}
                </p>
              </div>
              <p className="text-right">
                <span className="block text-lg font-extrabold tabular-nums">{coins(found.profile.coins)}</span>
                <span className="text-[11px] text-[var(--dim)]">কয়েন</span>
              </p>
            </div>
          )}
        </section>

        {found && (
          <section className="anim-pop mt-4 rounded-3xl bg-[var(--surface)] p-5 ring-1 ring-[var(--border)]">
            <h2 className="font-extrabold">ধাপ 2 — কী করবেন?</h2>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-2)] p-1 ring-1 ring-[var(--border)]">
              {(
                [
                  ["add", "যোগ"],
                  ["deduct", "কাটুন"],
                  ["set", "সেট"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMode(key)}
                  aria-pressed={mode === key}
                  className={`rounded-xl py-2 text-sm font-bold ${
                    mode === key ? "bg-[var(--accent-strong)] text-white shadow" : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <label htmlFor="give-amount" className="text-sm font-semibold">
                {mode === "set" ? "নতুন ব্যালেন্স" : "পরিমাণ (কয়েন)"}
              </label>
              <input
                id="give-amount"
                {...FIELDS.adminAdjustCoins.amount}
                inputMode="numeric"
                placeholder="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                className={`${inputCls} mt-1 text-center text-2xl font-extrabold tabular-nums`}
              />
            </div>
            <div className="mt-3">
              <label htmlFor="give-note" className="text-sm font-semibold">
                নোট <span className="font-normal text-[var(--dim)]">(ঐচ্ছিক — হিস্ট্রিতে দেখাবে)</span>
              </label>
              <input
                id="give-note"
                {...FIELDS.adminAdjustCoins.note}
                placeholder="যেমন: ইভেন্ট বোনাস"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={inputCls}
              />
            </div>
            <FieldError msg={error} />
            <button
              type="button"
              className={`${primaryBtn} mt-3`}
              onClick={() => {
                setError(null);
                const n = Number(amount);
                if (!Number.isInteger(n) || (mode !== "set" && n <= 0)) {
                  return setError("সঠিক পরিমাণ দিন");
                }
                if (mode === "deduct" && n > found.profile.coins) {
                  return setError("ব্যালেন্সের বেশি কাটা যাবে না");
                }
                if (mode === "set" && n === found.profile.coins) {
                  return setError("ব্যালেন্স আগের মতোই আছে");
                }
                setConfirming(true);
              }}
            >
              {mode === "add" ? "কয়েন যোগ করুন" : mode === "deduct" ? "কয়েন কাটুন" : "ব্যালেন্স সেট করুন"}
            </button>
          </section>
        )}

        {doneMsg && (
          <p className="anim-pop mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-100">
            {doneMsg}
          </p>
        )}
      </div>

      {confirming && found && (
        <Modal label="নিশ্চিত করুন" onClose={() => setConfirming(false)}>
          <h3 className="text-lg font-extrabold">নিশ্চিত করছেন?</h3>
          <div className="mt-3 space-y-1.5 rounded-2xl bg-[var(--surface-2)] p-4 text-sm ring-1 ring-[var(--border)]">
            <p>ইউজার: <b>{found.profile.name} ({found.profile.code})</b></p>
            <p>
              কাজ:{" "}
              <b>
                {mode === "add"
                  ? `${coins(Number(amount) || 0)} কয়েন যোগ`
                  : mode === "deduct"
                    ? `${coins(Number(amount) || 0)} কয়েন কাটা`
                    : `ব্যালেন্স ${coins(Number(amount) || 0)} সেট`}
              </b>
            </p>
            <p>
              ফলাফল ব্যালেন্স:{" "}
              <b className="tabular-nums">
                {coins(
                  mode === "add"
                    ? found.profile.coins + (Number(amount) || 0)
                    : mode === "deduct"
                      ? found.profile.coins - (Number(amount) || 0)
                      : Number(amount) || 0,
                )}
              </b>
            </p>
          </div>
          <button
            type="button"
            disabled={adjust.isPending}
            onClick={() => adjust.mutate()}
            className={`${primaryBtn} mt-4`}
          >
            {adjust.isPending ? "হচ্ছে…" : "হ্যাঁ, করুন"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="mt-2 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বাতিল
          </button>
        </Modal>
      )}
    </div>
  );
}

// ---------- Topup requests ----------

function AdminTopupsPage({
  adminToken,
  onBack,
}: {
  adminToken: string;
  onBack: () => void;
}) {
  const [status, setStatus] = useState<"all" | "pending" | "approved" | "rejected">("pending");
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const list = useQuery({
    queryKey: ["admin", "topups", adminToken, status],
    queryFn: () => api.adminListTopups({ adminToken, status }),
    refetchInterval: 15000,
  });

  return (
    <div className="pb-8">
      <PageHeader title="টপআপ রিকোয়েস্ট" onBack={onBack} />
      <div className="px-4">
        <StatusFilter value={status} onChange={setStatus} options={["pending", "approved", "rejected", "all"]} />
        {list.isPending ? (
          <Loading />
        ) : !list.data || list.data.requests.length === 0 ? (
          <EmptyBox text="এই তালিকায় কোনো রিকোয়েস্ট নেই" />
        ) : (
          <ul className="mt-3 space-y-2">
            {list.data.requests.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setSelected(r)}
                  className="w-full rounded-2xl bg-[var(--surface)] px-4 py-3 text-left ring-1 ring-[var(--border)]"
                >
                  <div className="flex items-center gap-2">
                    <p className="font-extrabold tabular-nums">{coins(r.amount)} কয়েন</p>
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${r.method === "bkash" ? "bg-[#e2136e]" : "bg-[#ee4023]"}`}>
                      {r.method === "bkash" ? "বিকাশ" : "নগদ"}
                    </span>
                    <span className="ml-auto"><StatusChip status={r.status} /></span>
                  </div>
                  <p className="mt-1 text-sm">
                    {r.userName} · <span className="text-[var(--dim)]">{r.userCode}</span>
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    প্রেরক: {r.detail} · TxID: {r.txnId} · {timeAgo(r.createdAt)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {selected && (
        <TopupDetail
          adminToken={adminToken}
          req={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function TopupDetail({
  adminToken,
  req,
  onClose,
}: {
  adminToken: string;
  req: RequestRow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [finalStatus, setFinalStatus] = useState<string | null>(null);

  const resolve = useMutation({
    mutationFn: async (decision: "approve" | "reject") =>
      await api.adminResolveTopup({ adminToken, requestId: req.id, decision }),
    onSuccess: (r, decision) => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      setFinalStatus(decision === "approve" ? "approved" : "rejected");
      if (decision === "reject") {
        setResult("রিকোয়েস্ট বাতিল করা হয়েছে।");
      } else {
        let msg = `✓ অনুমোদিত — ${req.userCode}-এর নতুন ব্যালেন্স ${coins(r.newBalance ?? 0)} কয়েন।`;
        if (r.referralPaidTo) msg += ` রেফার বোনাস 150 গেছে ${r.referralPaidTo}-এর কাছে।`;
        if (r.referralPendingFor) msg += ` রেফার বোনাস ${r.referralPendingFor}-এর জন্য পেন্ডিং (সে অ্যাক্টিভ নয়)।`;
        if (r.releasedBonuses > 0) msg += ` এই ইউজারের ${bn(r.releasedBonuses)}টি পেন্ডিং রেফার বোনাস ছাড় হয়েছে।`;
        setResult(msg);
      }
      setConfirming(null);
    },
    onError: (e) => {
      setConfirming(null);
      setError(errMsg(e));
    },
  });

  return (
    <Modal label="টপআপ রিকোয়েস্টের বিবরণ" onClose={onClose}>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-lg font-extrabold">টপআপ #{req.id}</h3>
        <StatusChip status={finalStatus ?? req.status} />
      </div>
      <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface-2)] p-4 text-sm ring-1 ring-[var(--border)]">
        <p>ইউজার: <b>{req.userName} ({req.userCode})</b></p>
        <p>পরিমাণ: <b className="tabular-nums">{coins(req.amount)} কয়েন</b></p>
        <p>মাধ্যম: <b>{req.method === "bkash" ? "বিকাশ (bKash)" : "নগদ (Nagad)"}</b></p>
        <p className="flex items-center gap-2">
          প্রেরকের নম্বর: <b>{req.detail}</b>
          <CopyButton text={req.detail} label="প্রেরকের নম্বর কপি করুন" />
        </p>
        <p className="flex items-center gap-2">
          Transaction ID: <b>{req.txnId}</b>
          {req.txnId && <CopyButton text={req.txnId} label="Transaction ID কপি করুন" />}
        </p>
        <p className="text-[var(--dim)]">পাঠানো হয়েছে: {fullDate(req.createdAt)} ({timeAgo(req.createdAt)})</p>
      </div>

      {result ? (
        <>
          <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-100">
            {result}
          </p>
          <button type="button" onClick={onClose} className={`${primaryBtn} mt-3`}>
            বন্ধ করুন
          </button>
        </>
      ) : req.status === "pending" ? (
        <>
          <FieldError msg={error} />
          {confirming === null ? (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirming("approve")}
                className="rounded-xl bg-emerald-600 py-3 font-extrabold text-white shadow"
              >
                ✓ Approve
              </button>
              <button
                type="button"
                onClick={() => setConfirming("reject")}
                className="rounded-xl bg-red-500 py-3 font-extrabold text-white shadow"
              >
                ✕ Reject
              </button>
            </div>
          ) : (
            <div className="anim-pop mt-4 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200 dark:bg-amber-900/25 dark:ring-amber-800">
              <p className="text-sm font-semibold">
                {confirming === "approve"
                  ? `নিশ্চিত? ${req.userName}-এর ব্যালেন্সে ${coins(req.amount)} কয়েন যোগ হবে।`
                  : "নিশ্চিত? এই রিকোয়েস্ট বাতিল হয়ে যাবে — কোনো কয়েন যোগ হবে না।"}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate(confirming)}
                  className={`rounded-xl py-2.5 font-extrabold text-white ${confirming === "approve" ? "bg-emerald-600" : "bg-red-500"}`}
                >
                  {resolve.isPending ? "হচ্ছে…" : "হ্যাঁ, নিশ্চিত"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(null)}
                  className="rounded-xl bg-[var(--surface)] py-2.5 font-bold ring-1 ring-[var(--border)]"
                >
                  ফিরুন
                </button>
              </div>
            </div>
          )}
          <button type="button" onClick={onClose} className="mt-3 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বন্ধ করুন
          </button>
        </>
      ) : (
        <button type="button" onClick={onClose} className={`${primaryBtn} mt-4`}>
          বন্ধ করুন
        </button>
      )}
    </Modal>
  );
}

// ---------- Withdraw requests ----------

function AdminWithdrawsPage({
  adminToken,
  onBack,
}: {
  adminToken: string;
  onBack: () => void;
}) {
  const [status, setStatus] = useState<"all" | "pending" | "paid" | "rejected">("pending");
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const list = useQuery({
    queryKey: ["admin", "withdraws", adminToken, status],
    queryFn: () => api.adminListWithdraws({ adminToken, status }),
    refetchInterval: 15000,
  });

  return (
    <div className="pb-8">
      <PageHeader title="উইথড্র রিকোয়েস্ট" onBack={onBack} />
      <div className="px-4">
        <StatusFilter value={status} onChange={setStatus} options={["pending", "paid", "rejected", "all"]} />
        {list.isPending ? (
          <Loading />
        ) : !list.data || list.data.requests.length === 0 ? (
          <EmptyBox text="এই তালিকায় কোনো রিকোয়েস্ট নেই" />
        ) : (
          <ul className="mt-3 space-y-2">
            {list.data.requests.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setSelected(r)}
                  className="w-full rounded-2xl bg-[var(--surface)] px-4 py-3 text-left ring-1 ring-[var(--border)]"
                >
                  <div className="flex items-center gap-2">
                    <p className="font-extrabold tabular-nums">{coins(r.amount)} কয়েন</p>
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${r.method === "bkash" ? "bg-[#e2136e]" : "bg-[#ee4023]"}`}>
                      {r.method === "bkash" ? "বিকাশ" : "নগদ"}
                    </span>
                    <span className="ml-auto"><StatusChip status={r.status} /></span>
                  </div>
                  <p className="mt-1 text-sm">
                    {r.userName} · <span className="text-[var(--dim)]">{r.userCode}</span>
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    নম্বর: {r.detail} · {timeAgo(r.createdAt)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {selected && (
        <WithdrawDetail adminToken={adminToken} req={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}

function WithdrawDetail({
  adminToken,
  req,
  onClose,
}: {
  adminToken: string;
  req: RequestRow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<"paid" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const resolve = useMutation({
    mutationFn: async (decision: "paid" | "reject") =>
      await api.adminResolveWithdraw({ adminToken, requestId: req.id, decision }),
    onSuccess: (r, decision) => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      setResult(
        decision === "paid"
          ? `✓ সম্পন্ন — ${req.detail} নম্বরে টাকা পাঠানো হয়েছে বলে চিহ্নিত হলো।`
          : `বাতিল করা হয়েছে — ${coins(req.amount)} কয়েন ${r.refundedTo ?? req.userCode}-এর ব্যালেন্সে ফেরত গেছে।`,
      );
      setConfirming(null);
    },
    onError: (e) => {
      setConfirming(null);
      setError(errMsg(e));
    },
  });

  return (
    <Modal label="উইথড্র রিকোয়েস্টের বিবরণ" onClose={onClose}>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-lg font-extrabold">উইথড্র #{req.id}</h3>
        <StatusChip status={req.status} />
      </div>
      <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface-2)] p-4 text-sm ring-1 ring-[var(--border)]">
        <p>ইউজার: <b>{req.userName} ({req.userCode})</b></p>
        <p>পরিমাণ: <b className="tabular-nums">{coins(req.amount)} কয়েন</b> (ব্যালেন্স থেকে আগেই কাটা হয়েছে)</p>
        <p>মাধ্যম: <b>{req.method === "bkash" ? "বিকাশ (bKash)" : "নগদ (Nagad)"}</b></p>
        <p className="flex items-center gap-2">
          টাকা পাঠানোর নম্বর: <b>{req.detail}</b>
          <CopyButton text={req.detail} label="নম্বর কপি করুন" />
        </p>
        <p className="text-[var(--dim)]">রিকোয়েস্ট: {fullDate(req.createdAt)} ({timeAgo(req.createdAt)})</p>
      </div>

      {result ? (
        <>
          <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-100">
            {result}
          </p>
          <button type="button" onClick={onClose} className={`${primaryBtn} mt-3`}>
            বন্ধ করুন
          </button>
        </>
      ) : req.status === "pending" ? (
        <>
          <FieldError msg={error} />
          {confirming === null ? (
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => setConfirming("paid")}
                className="w-full rounded-xl bg-emerald-600 py-3 font-extrabold text-white shadow"
              >
                ✓ টাকা পাঠানো হয়েছে
              </button>
              <button
                type="button"
                onClick={() => setConfirming("reject")}
                className="w-full rounded-xl bg-red-500 py-3 font-extrabold text-white shadow"
              >
                ✕ বাতিল করুন (কয়েন ফেরত)
              </button>
            </div>
          ) : (
            <div className="anim-pop mt-4 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200 dark:bg-amber-900/25 dark:ring-amber-800">
              <p className="text-sm font-semibold">
                {confirming === "paid"
                  ? `নিশ্চিত? আপনি ${req.detail} নম্বরে ${coins(req.amount)} টাকা পাঠিয়েছেন।`
                  : `নিশ্চিত? রিকোয়েস্ট বাতিল হবে এবং ${coins(req.amount)} কয়েন ইউজারের ব্যালেন্সে ফেরত যাবে।`}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate(confirming)}
                  className={`rounded-xl py-2.5 font-extrabold text-white ${confirming === "paid" ? "bg-emerald-600" : "bg-red-500"}`}
                >
                  {resolve.isPending ? "হচ্ছে…" : "হ্যাঁ, নিশ্চিত"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(null)}
                  className="rounded-xl bg-[var(--surface)] py-2.5 font-bold ring-1 ring-[var(--border)]"
                >
                  ফিরুন
                </button>
              </div>
            </div>
          )}
          <button type="button" onClick={onClose} className="mt-3 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বন্ধ করুন
          </button>
        </>
      ) : (
        <button type="button" onClick={onClose} className={`${primaryBtn} mt-4`}>
          বন্ধ করুন
        </button>
      )}
    </Modal>
  );
}

// ---------- Users ----------

function AdminUsersPage({
  adminToken,
  onBack,
  onSelect,
}: {
  adminToken: string;
  onBack: () => void;
  onSelect: (userId: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const list = useQuery({
    queryKey: ["admin", "users", adminToken, submitted],
    queryFn: () => api.adminSearchUsers({ adminToken, query: submitted }),
  });

  return (
    <div className="pb-8">
      <PageHeader title="ইউজার" onBack={onBack} />
      <div className="px-4">
        <form
          className="flex gap-2"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            setSubmitted(query.trim());
          }}
        >
          <input
            aria-label="ইউজার খুঁজুন"
            {...FIELDS.adminSearchUsers.query}
            placeholder="আইডি, নাম বা নম্বর দিয়ে খুঁজুন"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={inputCls}
          />
          <button type="submit" className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-bold text-white">
            খুঁজুন
          </button>
        </form>
        {list.isPending ? (
          <Loading />
        ) : !list.data || list.data.users.length === 0 ? (
          <EmptyBox text="কোনো ইউজার পাওয়া যায়নি" />
        ) : (
          <ul className="mt-3 space-y-2">
            {list.data.users.map((u) => (
              <li key={u.profile.id}>
                <button
                  type="button"
                  onClick={() => onSelect(u.profile.id)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] px-4 py-3 text-left ring-1 ring-[var(--border)]"
                >
                  <Avatar avatar={u.profile.avatar} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 truncate font-extrabold">
                      <span className="truncate">{u.profile.name}</span>
                      <span aria-hidden>{u.profile.flag}</span>
                      {u.profile.banned && (
                        <span className="shrink-0 rounded-md bg-red-500 px-1.5 py-0.5 text-[11px] font-bold text-white">
                          🚫 ব্যান করা
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">
                      {u.profile.code} · {u.profile.phone} · লেভেল {u.profile.level}
                      {u.pendingTopups + u.pendingWithdraws > 0 &&
                        ` · ⏳ ${bn(u.pendingTopups + u.pendingWithdraws)}টি পেন্ডিং`}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-extrabold tabular-nums">{coins(u.profile.coins)}</span>
                    <span className="text-[11px] text-[var(--dim)]">কয়েন</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AdminUserDetailPage({
  adminToken,
  userId,
  onBack,
}: {
  adminToken: string;
  userId: number;
  onBack: () => void;
}) {
  const detail = useQuery({
    queryKey: ["admin", "user", adminToken, userId],
    queryFn: () => api.adminUserDetail({ adminToken, userId }),
  });
  if (detail.isPending) {
    return (
      <div className="pb-8">
        <PageHeader title="ইউজারের বিবরণ" onBack={onBack} />
        <Loading />
      </div>
    );
  }
  if (!detail.data) {
    return (
      <div className="pb-8">
        <PageHeader title="ইউজারের বিবরণ" onBack={onBack} />
        <EmptyBox text="ইউজার পাওয়া যায়নি" />
      </div>
    );
  }
  const p = detail.data.profile;
  return (
    <div className="pb-8">
      <PageHeader title={`${p.name}`} onBack={onBack} />
      <div className="px-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#0b3d2e] to-[#082a1f] p-5 text-white shadow">
          <div className="flex items-center gap-3">
            <Avatar avatar={p.avatar} size={54} ring />
            <div className="flex-1">
              <p className="text-lg font-extrabold">
                {p.name} <span aria-hidden>{p.flag}</span>
              </p>
              <p className="text-sm text-emerald-100/85">
                {p.code} · {p.phone}
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-extrabold tabular-nums">{coins(p.coins)}</p>
              <p className="text-[11px] text-emerald-100/80">কয়েন · লেভেল {p.level}</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <p className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
              রেফার কোড: <b>{p.referCode}</b>
            </p>
            <p className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
              অবস্থা:{" "}
              <b>
                {p.banned
                  ? "🚫 ব্যান করা"
                  : p.hasDeposited
                    ? "অ্যাক্টিভ ✓"
                    : "অ্যাক্টিভ নয়"}
              </b>
            </p>
            <p className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
              পেআউট:{" "}
              <b>
                {p.payoutNumber
                  ? `${p.payoutMethod === "bkash" ? "বিকাশ" : "নগদ"} ${p.payoutNumber}`
                  : "সেভ নেই"}
              </b>
            </p>
            <p className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
              যোগ দিয়েছেন: <b>{new Date(p.joinedAt).toLocaleDateString("bn-BD")}</b>
            </p>
          </div>
        </section>

        <AdjustInline adminToken={adminToken} userCode={p.code} balance={p.coins} />

        <BanControl adminToken={adminToken} userId={p.id} userName={p.name} userCode={p.code} banned={p.banned} />

        <h3 className="mb-2 mt-6 text-base font-extrabold">কয়েন হিস্ট্রি</h3>
        {detail.data.history.length === 0 ? (
          <EmptyBox text="কোনো লেনদেন নেই" />
        ) : (
          <ul className="space-y-2">
            {detail.data.history.slice(0, 20).map((h) => (
              <li key={h.id} className="rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                <div className="flex items-center gap-2">
                  <KindTag kind={h.kind} />
                  <span className={`ml-auto font-extrabold tabular-nums ${h.delta >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                    {h.delta >= 0 ? "+" : ""}{coins(h.delta)}
                  </span>
                </div>
                <p className="mt-1 text-sm">{h.note}</p>
                <p className="text-xs text-[var(--dim)]">{fullDate(h.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}

        <h3 className="mb-2 mt-6 text-base font-extrabold">রিকোয়েস্টসমূহ</h3>
        {detail.data.topups.length + detail.data.withdraws.length === 0 ? (
          <EmptyBox text="কোনো রিকোয়েস্ট নেই" />
        ) : (
          <ul className="space-y-2">
            {detail.data.topups.map((r) => (
              <li key={`t${r.id}`} className="flex items-center gap-2 rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                <KindTag kind="topup" />
                <span className="flex-1 text-sm">
                  <b className="tabular-nums">{coins(r.amount)}</b> · {r.detail} · TxID {r.txnId}
                </span>
                <StatusChip status={r.status} />
              </li>
            ))}
            {detail.data.withdraws.map((r) => (
              <li key={`w${r.id}`} className="flex items-center gap-2 rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                <KindTag kind="withdraw" />
                <span className="flex-1 text-sm">
                  <b className="tabular-nums">{coins(r.amount)}</b> · {r.detail}
                </span>
                <StatusChip status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function BanControl({
  adminToken,
  userId,
  userName,
  userCode,
  banned,
}: {
  adminToken: string;
  userId: number;
  userName: string;
  userCode: string;
  banned: boolean;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const setBan = useMutation({
    mutationFn: async () => await api.adminSetBan({ adminToken, userId, banned: !banned }),
    onSuccess: (r) => {
      setConfirming(false);
      setMsg(
        r.banned
          ? `🚫 ${r.userName} (${r.userCode})-কে ব্যান করা হয়েছে — সে আর মেইন অ্যাপে লগইন বা খেলতে পারবে না।`
          : `✓ ${r.userName} (${r.userCode})-এর ব্যান তুলে দেওয়া হয়েছে — সে আবার অ্যাপ ব্যবহার করতে পারবে।`,
      );
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => {
      setConfirming(false);
      setError(errMsg(e));
    },
  });

  return (
    <section
      className={`mt-4 rounded-3xl p-4 ring-1 ${
        banned
          ? "bg-red-50 ring-red-200 dark:bg-red-900/20 dark:ring-red-800"
          : "bg-[var(--surface)] ring-[var(--border)]"
      }`}
    >
      <h3 className="font-extrabold">🚫 অ্যাকাউন্ট ব্যান</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {banned
          ? "এই অ্যাকাউন্টটি ব্যান করা আছে — মেইন অ্যাপে লগইন ও কোনো কাজ চলবে না।"
          : "ব্যান করলে এই ইউজার মেইন অ্যাপে আর লগইন করতে পারবে না, চলমান সেশনও সঙ্গে সঙ্গে বন্ধ হয়ে যাবে। ব্যালেন্স ও হিস্ট্রি মুছে যাবে না।"}
      </p>
      <FieldError msg={error} />
      {msg && <p className="mt-2 text-sm font-semibold text-emerald-600">{msg}</p>}
      <button
        type="button"
        onClick={() => {
          setError(null);
          setMsg(null);
          setConfirming(true);
        }}
        className={`mt-3 w-full rounded-xl py-3 font-extrabold text-white shadow ${
          banned ? "bg-emerald-600" : "bg-red-500"
        }`}
      >
        {banned ? "✓ ব্যান তুলে দিন" : "🚫 অ্যাকাউন্ট ব্যান করুন"}
      </button>

      {confirming && (
        <Modal label={banned ? "ব্যান তোলার নিশ্চিতকরণ" : "ব্যানের নিশ্চিতকরণ"} onClose={() => setConfirming(false)}>
          <h3 className="text-lg font-extrabold">নিশ্চিত করছেন?</h3>
          <p className="mt-2 text-sm">
            {banned ? (
              <>
                <b>{userName} ({userCode})</b>-এর ব্যান তুলে দেওয়া হবে — সে আবার মেইন অ্যাপে লগইন করে খেলতে পারবে।
              </>
            ) : (
              <>
                <b>{userName} ({userCode})</b>-কে ব্যান করা হবে — সে মেইন অ্যাপে আর লগইন করতে পারবে না এবং চলমান সেশন সঙ্গে সঙ্গে বন্ধ হয়ে যাবে।
              </>
            )}
          </p>
          <button
            type="button"
            disabled={setBan.isPending}
            onClick={() => setBan.mutate()}
            className={`mt-4 w-full rounded-xl py-3 font-extrabold text-white shadow ${
              banned ? "bg-emerald-600" : "bg-red-500"
            }`}
          >
            {setBan.isPending ? "হচ্ছে…" : banned ? "হ্যাঁ, ব্যান তুলুন" : "হ্যাঁ, ব্যান করুন"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="mt-2 w-full py-1 text-sm font-semibold text-[var(--dim)]">
            বাতিল
          </button>
        </Modal>
      )}
    </section>
  );
}

function AdjustInline({
  adminToken,
  userCode,
  balance,
}: {
  adminToken: string;
  userCode: string;
  balance: number;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"add" | "deduct" | "set">("add");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const adjust = useMutation({
    mutationFn: async () =>
      await api.adminAdjustCoins({ adminToken, userCode, mode, amount: Number(amount), note: "" }),
    onSuccess: (r) => {
      setMsg(`✓ হয়ে গেছে — নতুন ব্যালেন্স ${coins(r.newBalance)} কয়েন`);
      setAmount("");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <section className="mt-4 rounded-3xl bg-[var(--surface)] p-4 ring-1 ring-[var(--border)]">
      <h3 className="font-extrabold">কয়েন অ্যাডজাস্ট করুন</h3>
      <div className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-2)] p-1 ring-1 ring-[var(--border)]">
        {(
          [
            ["add", "যোগ"],
            ["deduct", "কাটুন"],
            ["set", "সেট"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMode(key)}
            aria-pressed={mode === key}
            className={`rounded-xl py-2 text-sm font-bold ${mode === key ? "bg-[var(--accent-strong)] text-white shadow" : "text-[var(--dim)]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          aria-label="কয়েনের পরিমাণ"
          {...FIELDS.adminAdjustCoins.amount}
          inputMode="numeric"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
          className={`${inputCls} text-center font-extrabold tabular-nums`}
        />
        <button
          type="button"
          disabled={adjust.isPending}
          onClick={() => {
            setError(null);
            setMsg(null);
            const n = Number(amount);
            if (!Number.isInteger(n) || (mode !== "set" && n <= 0)) return setError("সঠিক পরিমাণ দিন");
            if (mode === "deduct" && n > balance) return setError("ব্যালেন্সের বেশি কাটা যাবে না");
            adjust.mutate();
          }}
          className="shrink-0 rounded-xl bg-[var(--gold-bright)] px-4 font-extrabold text-[#3d2700] disabled:opacity-50"
        >
          {adjust.isPending ? "…" : "করুন"}
        </button>
      </div>
      <FieldError msg={error} />
      {msg && <p className="mt-2 text-sm font-semibold text-emerald-600">{msg}</p>}
    </section>
  );
}

// ---------- Admin history ----------

function AdminHistoryPage({
  adminToken,
  onBack,
}: {
  adminToken: string;
  onBack: () => void;
}) {
  const [kind, setKind] = useState<"all" | "topup" | "withdraw" | "manual" | "referral">("all");
  const list = useQuery({
    queryKey: ["admin", "history", adminToken, kind],
    queryFn: () => api.adminHistory({ adminToken, kind }),
  });
  return (
    <div className="pb-8">
      <PageHeader title="হিস্ট্রি" onBack={onBack} />
      <div className="px-4">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="ধরন অনুযায়ী ছাঁকুন">
          {(
            [
              ["all", "সব"],
              ["topup", "টপআপ"],
              ["withdraw", "উইথড্র"],
              ["manual", "ম্যানুয়াল"],
              ["referral", "রেফার"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setKind(key)}
              aria-pressed={kind === key}
              className={`rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 ${
                kind === key
                  ? "bg-[var(--accent-strong)] text-white ring-transparent"
                  : "bg-[var(--surface)] ring-[var(--border)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {list.isPending ? (
          <Loading />
        ) : !list.data || list.data.entries.length === 0 ? (
          <EmptyBox text="কোনো রেকর্ড নেই" />
        ) : (
          <ul className="mt-3 space-y-2">
            {list.data.entries.map((h) => (
              <li key={h.id} className="rounded-2xl bg-[var(--surface)] px-4 py-3 ring-1 ring-[var(--border)]">
                <div className="flex items-center gap-2">
                  <KindTag kind={h.kind} />
                  <span className="text-sm font-bold">
                    {h.userName} <span className="font-normal text-[var(--dim)]">({h.userCode})</span>
                  </span>
                  <span className={`ml-auto font-extrabold tabular-nums ${h.delta >= 0 ? "text-emerald-600" : "text-red-500"}`}>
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
        )}
      </div>
    </div>
  );
}

// ---------- shared bits ----------

function StatusFilter<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: T[];
}) {
  const labels: Record<string, string> = {
    pending: "পেন্ডিং",
    approved: "অনুমোদিত",
    paid: "পেইড",
    rejected: "বাতিল",
    all: "সব",
  };
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="স্ট্যাটাস অনুযায়ী ছাঁকুন">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          aria-pressed={value === o}
          className={`rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 ${
            value === o
              ? "bg-[var(--accent-strong)] text-white ring-transparent"
              : "bg-[var(--surface)] ring-[var(--border)]"
          }`}
        >
          {labels[o] ?? o}
        </button>
      ))}
    </div>
  );
}

function Loading() {
  return <p className="py-10 text-center text-sm font-semibold text-[var(--dim)]">লোড হচ্ছে…</p>;
}

function EmptyBox({ text }: { text: string }) {
  return (
    <div className="mt-3 rounded-2xl bg-[var(--surface)] px-4 py-8 text-center text-sm text-[var(--dim)] ring-1 ring-[var(--border)]">
      {text}
    </div>
  );
}

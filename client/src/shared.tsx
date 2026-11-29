import { useState, type ReactNode } from "react";
import { api, type ApiResponse } from "./api";

export type Profile = ApiResponse<typeof api, "me">["profile"];
export type RequestRow = ApiResponse<typeof api, "myActivity">["topups"][number];
export type LedgerRow = ApiResponse<typeof api, "myActivity">["history"][number];
export type MeData = ApiResponse<typeof api, "me">;

export const bn = (n: number): string => n.toLocaleString("bn-BD");
export const en = (n: number): string => n.toLocaleString("en-US");

/** Coin amount shown with the en digits used across the platform's IDs. */
export function coins(n: number): string {
  return en(n);
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "এইমাত্র";
  if (min < 60) return `${bn(min)} মিনিট আগে`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${bn(hr)} ঘণ্টা আগে`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${bn(day)} দিন আগে`;
  return new Date(iso).toLocaleDateString("bn-BD");
}

export function fullDate(iso: string): string {
  return new Date(iso).toLocaleString("bn-BD", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const AVATARS = [
  "😀", "😎", "🦁", "🐯", "⚽", "🏏", "🎮", "👑", "🔥", "🌟", "🦅", "🐉",
];

export const FLAGS: { flag: string; name: string }[] = [
  { flag: "🇧🇩", name: "বাংলাদেশ" },
  { flag: "🇮🇳", name: "ভারত" },
  { flag: "🇵🇰", name: "পাকিস্তান" },
  { flag: "🇳🇵", name: "নেপাল" },
  { flag: "🇱🇰", name: "শ্রীলঙ্কা" },
  { flag: "🇦🇪", name: "সংযুক্ত আরব আমিরাত" },
  { flag: "🇸🇦", name: "সৌদি আরব" },
  { flag: "🇲🇾", name: "মালয়েশিয়া" },
  { flag: "🇬🇧", name: "যুক্তরাজ্য" },
  { flag: "🇺🇸", name: "যুক্তরাষ্ট্র" },
];

export interface Persona {
  name: string;
  avatar: string;
  flag: string;
  level: number;
  code: string;
}

const PERSONA_NAMES = [
  "Ariful Islam", "Rakib Hasan", "Sakib Rahman", "Tanvir Ahmed",
  "Nayeem Khan", "Imran Hossain", "Fahim Chowdhury", "Rifat Ali",
  "Shakibul Hasan", "Mehedi Miraz", "Arman Malik", "Jubayer Rana",
  "Sumon Das", "Rony Talukdar", "Hasan Mahmud", "Sabbir Rahman",
];

export function randomPersona(): Persona {
  const pick = <T,>(arr: T[]): T =>
    arr[Math.floor(Math.random() * arr.length)] ?? arr[0]!;
  return {
    name: pick(PERSONA_NAMES),
    avatar: pick(AVATARS),
    flag: pick(FLAGS).flag,
    level: 3 + Math.floor(Math.random() * 28),
    code: `LC${1000 + Math.floor(Math.random() * 9000)}`,
  };
}

// ---------- small UI pieces ----------

export function CoinPill({ amount, onClick }: { amount: number; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="কয়েন ব্যালেন্স — কয়েন যোগ করুন"
      className="flex items-center gap-1.5 rounded-full bg-[var(--accent-strong)] py-1 pl-1.5 pr-3 text-white shadow-md ring-1 ring-[var(--gold)]/60"
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--gold-bright)] text-sm font-bold text-[#4a2f00]">
        ৳
      </span>
      <span className="text-sm font-bold tabular-nums">{coins(amount)}</span>
      <span className="text-base leading-none text-[var(--gold-bright)]">+</span>
    </button>
  );
}

export function Avatar({
  avatar,
  size = 44,
  ring = false,
}: {
  avatar: string;
  size?: number;
  ring?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-white ${
        ring ? "ring-2 ring-[var(--gold-bright)]" : "ring-1 ring-black/10"
      }`}
      style={{ width: size, height: size, fontSize: size * 0.52 }}
    >
      {avatar}
    </span>
  );
}

export function PageHeader({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack: () => void;
  right?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 bg-[var(--bg)]/95 px-3 pb-2 pt-safe backdrop-blur">
      <button
        type="button"
        onClick={onBack}
        aria-label="পেছনে যান"
        className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-lg shadow-sm ring-1 ring-[var(--border)]"
      >
        ←
      </button>
      <h1 className="flex-1 text-lg font-bold">{title}</h1>
      {right}
    </header>
  );
}

export function StatusChip({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: "পেন্ডিং", cls: "bg-amber-100 text-amber-800 ring-amber-300 dark:bg-amber-900/40 dark:text-amber-200" },
    approved: { label: "অনুমোদিত", cls: "bg-emerald-100 text-emerald-800 ring-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-200" },
    paid: { label: "টাকা পাঠানো হয়েছে", cls: "bg-emerald-100 text-emerald-800 ring-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-200" },
    rejected: { label: "বাতিল", cls: "bg-red-100 text-red-700 ring-red-300 dark:bg-red-900/40 dark:text-red-200" },
  };
  const s = map[status] ?? { label: status, cls: "bg-gray-100 text-gray-700 ring-gray-300" };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${s.cls}`}>
      {s.label}
    </span>
  );
}

export function KindTag({ kind }: { kind: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    topup: { label: "টপআপ", cls: "bg-emerald-600" },
    withdraw: { label: "উইথড্র", cls: "bg-sky-600" },
    manual: { label: "ম্যানুয়াল", cls: "bg-violet-600" },
    referral: { label: "রেফার", cls: "bg-amber-500" },
  };
  const s = map[kind] ?? { label: kind, cls: "bg-gray-500" };
  return (
    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${s.cls}`}>
      {s.label}
    </span>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          setDone(false);
        }
      }}
      className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold ring-1 ring-[var(--border)]"
    >
      {done ? "কপি হয়েছে ✓" : "কপি"}
    </button>
  );
}

export function Modal({
  children,
  onClose,
  label,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
}) {
  return (
    <div
      role="dialog"
      aria-label={label}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="anim-pop max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export function FieldError({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return <p className="mt-1.5 text-sm font-medium text-[var(--danger)]">{msg}</p>;
}

export function errMsg(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "কিছু একটা সমস্যা হয়েছে — আবার চেষ্টা করুন";
}

export const inputCls =
  "w-full rounded-xl bg-[var(--surface)] px-3.5 py-2.5 text-base ring-1 ring-[var(--border)] outline-none focus:ring-2 focus:ring-[var(--accent)]";
export const primaryBtn =
  "w-full rounded-xl bg-[var(--gold-bright)] px-4 py-3 text-base font-bold text-[#3d2700] shadow-md active:scale-[0.99] disabled:opacity-50";
export const greenBtn =
  "rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-white shadow active:scale-[0.99] disabled:opacity-50";

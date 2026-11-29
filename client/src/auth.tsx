import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { FIELDS } from "./fields";
import { FieldError, errMsg, inputCls, primaryBtn } from "./shared";

type AuthResult = ApiResponse<typeof api, "login">;

export function AuthScreen({
  onAuthed,
}: {
  onAuthed: (r: AuthResult) => void;
}) {
  const [tab, setTab] = useState<"login" | "register">("login");
  const [forgot, setForgot] = useState<null | { phone: string; code: string }>(null);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-8 pt-safe">
      <div className="card-shine mt-6 rounded-3xl bg-gradient-to-br from-[#0b3d2e] via-[#116149] to-[#0b3d2e] p-6 text-white shadow-xl">
        <p className="text-4xl" aria-hidden>🎲</p>
        <h1 className="mt-3 text-2xl font-extrabold leading-snug">
          লুডো ও ক্যারম
          <br />
          <span className="text-[var(--gold-bright)]">গেমিং প্ল্যাটফর্ম</span>
        </h1>
        <p className="mt-2 text-sm text-emerald-100/90">
          খেলুন, কয়েন জম করুন, বন্ধুদের রেফার করে বোনাস পান
        </p>
      </div>

      {forgot ? (
        <ForgotForm
          initialPhone={forgot.phone}
          issuedCode={forgot.code}
          onDone={() => setForgot(null)}
        />
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-1 rounded-2xl bg-[var(--surface)] p-1 ring-1 ring-[var(--border)]">
            {(
              [
                ["login", "লগইন"],
                ["register", "অ্যাকাউন্ট খুলুন"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-pressed={tab === key}
                className={`rounded-xl py-2.5 font-bold ${
                  tab === key
                    ? "bg-[var(--accent-strong)] text-white shadow"
                    : "text-[var(--dim)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "login" ? (
            <LoginForm
              onAuthed={onAuthed}
              onForgot={(phone, code) => setForgot({ phone, code })}
            />
          ) : (
            <RegisterForm onAuthed={onAuthed} />
          )}
        </>
      )}

    </div>
  );
}

function LoginForm({
  onAuthed,
  onForgot,
}: {
  onAuthed: (r: AuthResult) => void;
  onForgot: (phone: string, code: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: async () => await api.login({ phone: phone.trim(), password }),
    onSuccess: (r) => onAuthed(r),
    onError: (e) => setError(errMsg(e)),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (phone.trim().length < 11) {
      setError("সঠিক মোবাইল নম্বর দিন");
      return;
    }
    if (!password) {
      setError("পাসওয়ার্ড দিন");
      return;
    }
    login.mutate();
  };

  const startForgot = async () => {
    setForgotError(null);
    if (phone.trim().length < 11) {
      setForgotError("আগে আপনার মোবাইল নম্বরটি লিখুন, তারপর এখানে চাপ দিন");
      return;
    }
    setForgotBusy(true);
    try {
      const r = await api.requestPasswordReset({ phone: phone.trim() });
      onForgot(phone.trim(), r.code);
    } catch (e) {
      setForgotError(errMsg(e));
    } finally {
      setForgotBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <div>
        <label htmlFor="login-phone" className="text-sm font-semibold">মোবাইল নম্বর</label>
        <input
          id="login-phone"
          {...FIELDS.login.phone}
          type="tel"
          autoComplete="tel"
          placeholder="01XXXXXXXXX"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="login-pass" className="text-sm font-semibold">পাসওয়ার্ড</label>
        <input
          id="login-pass"
          {...FIELDS.login.password}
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
        {login.isPending ? "লগইন হচ্ছে…" : "লগইন করুন"}
      </button>
      <div className="text-center">
        <button
          type="button"
          onClick={startForgot}
          disabled={forgotBusy}
          className="py-1 text-sm font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
        >
          {forgotBusy ? "কোড পাঠানো হচ্ছে…" : "পাসওয়ার্ড ভুলে গেছেন?"}
        </button>
        <FieldError msg={forgotError} />
      </div>
    </form>
  );
}

function RegisterForm({ onAuthed }: { onAuthed: (r: AuthResult) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [referCode, setReferCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const register = useMutation({
    mutationFn: async () =>
      await api.register({
        name: name.trim(),
        phone: phone.trim(),
        password,
        referCode: referCode.trim() ? referCode.trim() : undefined,
      }),
    onSuccess: (r) => onAuthed(r),
    onError: (e) => setError(errMsg(e)),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError("আপনার নাম লিখুন");
    if (phone.trim().length < 11) return setError("সঠিক মোবাইল নম্বর দিন");
    if (password.length < 4) return setError("পাসওয়ার্ড কমপক্ষে 4 অক্ষরের হতে হবে");
    register.mutate();
  };

  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <div>
        <label htmlFor="reg-name" className="text-sm font-semibold">আপনার নাম</label>
        <input
          id="reg-name"
          {...FIELDS.register.name}
          autoComplete="name"
          placeholder="যেমন: Tawhid Islam"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="reg-phone" className="text-sm font-semibold">মোবাইল নম্বর</label>
        <input
          id="reg-phone"
          {...FIELDS.register.phone}
          type="tel"
          autoComplete="tel"
          placeholder="01XXXXXXXXX"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="reg-pass" className="text-sm font-semibold">পাসওয়ার্ড</label>
        <input
          id="reg-pass"
          {...FIELDS.register.password}
          type="password"
          autoComplete="new-password"
          placeholder="কমপক্ষে 4 অক্ষর"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="reg-ref" className="text-sm font-semibold">
          রেফার কোড <span className="font-normal text-[var(--dim)]">(যদি থাকে)</span>
        </label>
        <input
          id="reg-ref"
          {...FIELDS.register.referCode}
          placeholder="LC••••••"
          value={referCode}
          onChange={(e) => setReferCode(e.target.value.toUpperCase())}
          className={inputCls}
        />
        <p className="mt-1 text-xs text-[var(--dim)]">
          অ্যাকাউন্ট খুললেই নিজের আলাদা রেফার কোড পেয়ে যাবেন
        </p>
      </div>
      <FieldError msg={error} />
      <button type="submit" disabled={register.isPending} className={primaryBtn}>
        {register.isPending ? "তৈরি হচ্ছে…" : "অ্যাকাউন্ট খুলুন"}
      </button>
    </form>
  );
}

function ForgotForm({
  initialPhone,
  issuedCode,
  onDone,
}: {
  initialPhone: string;
  issuedCode: string;
  onDone: () => void;
}) {
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const reset = useMutation({
    mutationFn: async () =>
      await api.resetPassword({ phone: initialPhone, code: code.trim(), newPassword }),
    onSuccess: () => setDone(true),
    onError: (e) => setError(errMsg(e)),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (code.trim().length !== 6) return setError("6 ডিজিটের কোডটি দিন");
    if (newPassword.length < 4) return setError("নতুন পাসওয়ার্ড কমপক্ষে 4 অক্ষরের হতে হবে");
    reset.mutate();
  };

  if (done) {
    return (
      <div className="anim-pop mt-6 rounded-3xl bg-[var(--surface)] p-6 text-center ring-1 ring-[var(--border)]">
        <p className="text-4xl" aria-hidden>✅</p>
        <h2 className="mt-2 text-lg font-bold">পাসওয়ার্ড বদলানো হয়েছে</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">এবার নতুন পাসওয়ার্ড দিয়ে লগইন করুন</p>
        <button type="button" onClick={onDone} className={`${primaryBtn} mt-4`}>
          লগইনে ফিরুন
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-3">
      <h2 className="text-lg font-bold">পাসওয়ার্ড রিসেট</h2>
      <div className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200 dark:bg-amber-900/20 dark:ring-amber-800">
        <p className="text-sm">
          <span className="font-bold">{initialPhone}</span> নম্বরে 6 ডিজিটের কোড পাঠানো হয়েছে।
        </p>
        <p className="mt-2 text-sm">
          ডেমো সংস্করণে কোডটি এখানেই দেখানো হচ্ছে:{" "}
          <span className="rounded-lg bg-white px-2 py-0.5 text-base font-extrabold tracking-[0.3em] ring-1 ring-amber-300 dark:bg-black/30">
            {issuedCode}
          </span>
        </p>
        <p className="mt-1 text-xs text-[var(--dim)]">আসল সংস্করণে কোডটি SMS/ইমেইলে যাবে। কোডের মেয়াদ 10 মিনিট।</p>
      </div>
      <div>
        <label htmlFor="reset-code" className="text-sm font-semibold">6 ডিজিটের কোড</label>
        <input
          id="reset-code"
          {...FIELDS.resetPassword.code}
          inputMode="numeric"
          placeholder="••••••"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="reset-pass" className="text-sm font-semibold">নতুন পাসওয়ার্ড</label>
        <input
          id="reset-pass"
          {...FIELDS.resetPassword.newPassword}
          type="password"
          autoComplete="new-password"
          placeholder="কমপক্ষে 4 অক্ষর"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className={inputCls}
        />
      </div>
      <FieldError msg={error} />
      <button type="submit" disabled={reset.isPending} className={primaryBtn}>
        {reset.isPending ? "বদলানো হচ্ছে…" : "পাসওয়ার্ড বদলান"}
      </button>
      <button
        type="button"
        onClick={onDone}
        className="w-full py-1 text-center text-sm font-semibold text-[var(--dim)]"
      >
        বাতিল — লগইনে ফিরুন
      </button>
    </form>
  );
}

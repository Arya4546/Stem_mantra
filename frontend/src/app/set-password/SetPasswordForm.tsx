"use client";

import { useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Eye, EyeOff, Loader2, X } from "lucide-react";
import { apiRequest, ApiError } from "@/lib/admin-api";

const RULES = [
  { label: "At least 10 characters", test: (p: string) => p.length >= 10 },
  { label: "An uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { label: "A lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { label: "A number", test: (p: string) => /\d/.test(p) },
];

type State =
  | { kind: "checking" }
  | { kind: "invalid"; message: string }
  | { kind: "ready"; email: string; fullName: string; purpose: "INVITE" | "RESET" }
  | { kind: "done" };

export default function SetPasswordForm() {
  const [state, setState] = useState<State>({ kind: "checking" });
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The token is in the fragment (#token=…), which browsers never send to a server.
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    // Remove it from the address bar and history straight away.
    window.history.replaceState(null, "", window.location.pathname);
    if (!raw) {
      setState({ kind: "invalid", message: "This link is incomplete. Open the link from your email again." });
      return;
    }
    setToken(raw);
    apiRequest<{ email: string; fullName: string; purpose: "INVITE" | "RESET" }>("/auth/password-token", { method: "POST", body: { token: raw } })
      .then(({ data }) => setState({ kind: "ready", ...data }))
      .catch((err: ApiError) => setState({ kind: "invalid", message: err.message }));
  }, []);

  const valid = RULES.every((r) => r.test(password)) && password === confirm;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest("/auth/set-password", { method: "POST", body: { token, password } });
      setPassword("");
      setConfirm("");
      setState({ kind: "done" });
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.fieldErrors.password ?? apiErr.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-slate-200/60 border border-slate-100 p-6 sm:p-10">
      <Image src="/images/logo.png" alt="STEMmantra" width={2708} height={591} className="h-9 w-auto mb-8" priority />

      {state.kind === "checking" && (
        <p className="flex items-center gap-3 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-orange-500" /> Checking your link…
        </p>
      )}

      {state.kind === "invalid" && (
        <>
          <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Link not valid</h1>
          <p className="text-slate-600">{state.message}</p>
          <Link href="/login" className="inline-block mt-6 text-sm font-semibold text-orange-600 hover:underline">
            Go to sign in
          </Link>
        </>
      )}

      {state.kind === "done" && (
        <>
          <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Password saved</h1>
          <p className="text-slate-600">You can now sign in with your email and new password.</p>
          <Link href="/login" className="inline-flex mt-6 items-center justify-center w-full h-12 rounded-2xl bg-orange-500 text-white font-bold hover:bg-orange-600">
            Sign in
          </Link>
        </>
      )}

      {state.kind === "ready" && (
        <>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mb-2">
            {state.purpose === "INVITE" ? `Welcome, ${state.fullName.split(" ")[0]}` : "Choose a new password"}
          </h1>
          <p className="text-slate-500 mb-6">
            {state.purpose === "INVITE" ? "Choose a password for " : "For "}
            <strong className="text-slate-700 break-all">{state.email}</strong>
          </p>

          {error && (
            <p role="alert" className="mb-4 rounded-xl bg-red-50 border border-red-100 px-4 py-3 text-sm font-semibold text-red-600">
              {error}
            </p>
          )}

          <form onSubmit={submit} className="space-y-4" noValidate>
            {/* Lets password managers save the new password against the right account */}
            <input type="email" name="username" autoComplete="username" value={state.email} readOnly hidden />
            <div className="relative">
              <label htmlFor="sp-new" className="sr-only">
                New password
              </label>
              <input
                id="sp-new"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="New password"
                maxLength={128}
                className="w-full h-12 rounded-2xl border border-slate-200 px-4 pr-12 focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600" aria-label={show ? "Hide password" : "Show password"}>
                {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
            <ul className="grid grid-cols-2 gap-1.5 text-xs">
              {RULES.map((rule) => {
                const ok = rule.test(password);
                return (
                  <li key={rule.label} className={ok ? "text-emerald-600 flex items-center gap-1" : "text-slate-400 flex items-center gap-1"}>
                    {ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />} {rule.label}
                  </li>
                );
              })}
            </ul>
            <div>
              <label htmlFor="sp-confirm" className="sr-only">
                Confirm password
              </label>
              <input
                id="sp-confirm"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Confirm password"
                maxLength={128}
                className="w-full h-12 rounded-2xl border border-slate-200 px-4 focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
              {confirm && confirm !== password && <p className="mt-1 text-xs font-semibold text-red-600">The passwords don&apos;t match</p>}
            </div>
            <button type="submit" disabled={!valid || saving} className="w-full h-12 rounded-2xl bg-orange-500 text-white font-bold hover:bg-orange-600 disabled:bg-orange-300 flex items-center justify-center gap-2">
              {saving && <Loader2 className="w-5 h-5 animate-spin" />} Save password
            </button>
          </form>
        </>
      )}
    </div>
  );
}

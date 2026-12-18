"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { api } from "@/lib/api-client";

/** Second login step for admins, shown instead of the admin area until the PIN is right. */
export function AdminPinForm() {
  const { refreshUser } = useAuth();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("/api/auth/admin-pin", { method: "POST", body: { pin } });
    if (r.ok) await refreshUser();
    else {
      setError(r.error);
      setPin("");
    }
    setBusy(false);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-card-border bg-card-bg p-6">
        <h1 className="text-xl font-bold text-foreground">Admin PIN</h1>
        <p className="mt-1 text-sm text-muted">Enter your secret PIN to open the admin area.</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          aria-label="Admin PIN"
          aria-describedby={error ? "pin-error" : undefined}
          autoFocus
          maxLength={12}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          className="mt-4 w-full rounded-xl border border-card-border bg-background px-4 py-3 text-lg tracking-widest text-foreground outline-none focus:border-primary"
        />
        {error && <p id="pin-error" role="alert" className="mt-2 text-sm font-medium text-red-700">{error}</p>}
        <button disabled={busy || pin.length < 6} className="mt-4 w-full rounded-xl bg-primary-hover px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Checking…" : "Open admin"}
        </button>
        <Link href="/" className="mt-2 block py-3 text-center text-sm font-medium text-muted hover:text-foreground">Return to website</Link>
      </form>
    </div>
  );
}

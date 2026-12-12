"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Demo bank: a separate "bank" screen, not part of the FinGuard workspace.
 * It lists the payments FinGuard sent to the bank layer and lets a bank officer
 * approve or reject them. FinGuard learns the decision through its signed bank
 * webhook and updates Bills, Bank Details and the dashboard live.
 */

const KEY_STORE = "demo-bank.key";
// The demo deployment uses the API's default bank key, so it is filled in for convenience.
const DEMO_KEY = process.env.NEXT_PUBLIC_BANK_DEMO_KEY ?? "dev-bank-portal-key";

type Transfer = {
  id: string;
  state: "ACCEPTED" | "SETTLED" | "FAILED" | "REVERSED";
  amount: string;
  bank_reference: string;
  received_at: string;
  payer?: string;
  payee?: string;
  account_holder?: string;
  account_masked?: string;
  ifsc?: string;
  invoice_number?: string;
};

type Listing = { items: Transfer[]; summary: { waiting: number; approved: number; rejected: number } };

class BankError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function bankCall<T>(key: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Bank-Key": key },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new BankError(data?.error?.message ?? `Bank error ${res.status}`, res.status);
  return data as T;
}

function when(iso: string) {
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  return d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

const C = {
  brand: "#ff3b1f", // FinGuard orange (header, buttons)
  onBrand: "#0c0c0d", // black text on orange, and headings
  ink: "#1b2430",
  muted: "#5b6b7f",
  line: "#dde3ea",
  bg: "#f4f6f9",
  ok: "#137a4b",
  okBg: "#e3f4ea",
  bad: "#b42318",
  badBg: "#fdeceb",
};

export default function DemoBankPage() {
  const [key, setKey] = useState<string | null>(null);
  const [draft, setDraft] = useState(DEMO_KEY);
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setKey(sessionStorage.getItem(KEY_STORE));
  }, []);

  useEffect(() => {
    if (!key) return;
    let stop = false;
    const load = async () => {
      try {
        const listing = await bankCall<Listing>(key, "/v1/bank/transfers");
        if (!stop) {
          setData(listing);
          setConnected(true);
        }
      } catch (e) {
        if (stop) return;
        if (e instanceof BankError && e.status === 401) {
          sessionStorage.removeItem(KEY_STORE);
          setKey(null);
          setError("Your access key is no longer valid.");
        } else {
          setConnected(false);
        }
      }
    };
    load();
    const t = window.setInterval(load, 3000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [key]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const listing = await bankCall<Listing>(draft.trim(), "/v1/bank/transfers");
      sessionStorage.setItem(KEY_STORE, draft.trim());
      setData(listing);
      setKey(draft.trim());
    } catch (err) {
      setError(
        err instanceof BankError && err.status === 401
          ? "That access key is not right."
          : err instanceof BankError && err.status === 404
            ? "The FinGuard API running now has no bank yet. Restart the API so it loads the latest code."
            : "Could not reach the bank. Is the FinGuard API running?",
      );
    }
  };

  const signOut = () => {
    sessionStorage.removeItem(KEY_STORE);
    setKey(null);
    setData(null);
  };

  const decide = async (t: Transfer, decision: "APPROVE" | "REJECT") => {
    if (!key) return;
    if (decision === "REJECT" && !window.confirm(`Reject ${t.invoice_number ?? t.bank_reference}? FinGuard will be told immediately.`)) return;
    setBusy(t.id);
    try {
      const r = await bankCall<any>(key, `/v1/bank/transfers/${t.id}/decision`, { decision });
      setToast(`${decision === "APPROVE" ? "Approved" : "Rejected"} ${r.invoice_number ?? r.bank_reference}. FinGuard has been updated.`);
      setData(await bankCall<Listing>(key, "/v1/bank/transfers"));
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const waiting = data?.items.filter((i) => i.state === "ACCEPTED") ?? [];
  const decided = data?.items.filter((i) => i.state !== "ACCEPTED").slice(0, 25) ?? [];

  return (
    <div
      className="demo-bank"
      style={{
        minHeight: "100vh",
        background: C.bg,
        color: C.ink,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      }}
    >
      {/* Keep the dashboard's dark table styles out of the bank's light theme. */}
      <style>{`
        .demo-bank thead { border-bottom: none; }
        .demo-bank tbody tr:hover { background-color: #f3f6fa; }
        .demo-bank input:focus { border-color: ${C.brand}; box-shadow: 0 0 0 3px rgba(255, 59, 31, 0.18); }
      `}</style>
      <header
        style={{ background: C.brand, color: C.onBrand, padding: "16px 28px" }}
        className="flex flex-wrap items-center justify-between gap-4"
      >
        <div className="flex items-center gap-3">
          <div
            style={{ width: 38, height: 38, borderRadius: 8, background: C.onBrand, color: C.brand, fontWeight: 800 }}
            className="grid place-items-center"
          >
            SSB
          </div>
          <div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>Sandbox Settlement Bank</div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>Demo bank &middot; payments desk connected to FinGuard</div>
          </div>
        </div>
        <div className="flex items-center gap-3" style={{ fontSize: 12 }}>
          {key ? (
            <>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: connected ? "#3ddc84" : "#f5b942",
                  display: "inline-block",
                }}
              />
              <span>{connected ? "Live · connected to FinGuard" : "Reconnecting…"}</span>
              <BankButton kind="ghost" onClick={signOut}>
                Sign out
              </BankButton>
            </>
          ) : (
            <Link href="/login" style={{ color: C.onBrand, fontWeight: 600 }}>
              &larr; Back to FinGuard sign-in
            </Link>
          )}
        </div>
      </header>

      <main style={{ maxWidth: 1180, margin: "0 auto", padding: "24px 20px 60px" }}>
        {!key ? (
          <section style={card} className="mx-auto mt-14 max-w-md">
            <h1 style={h1}>Bank officer sign-in</h1>
            <p style={{ color: C.muted, fontSize: 14, margin: 0 }}>
              Payments FinGuard sends after a bill is approved wait here until the bank approves them.
            </p>
            <form onSubmit={signIn} className="mt-4 grid gap-3">
              <label style={{ fontSize: 12, color: C.muted }}>
                Bank access key
                <input
                  type="password"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  required
                  autoComplete="off"
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 4,
                    padding: "10px 12px",
                    border: `1px solid ${C.line}`,
                    borderRadius: 7,
                    background: "#fff",
                    color: C.ink,
                  }}
                />
              </label>
              {draft === DEMO_KEY ? (
                <div style={{ fontSize: 12, color: C.muted }}>The demo access key is already filled in.</div>
              ) : null}
              <BankButton kind="primary" type="submit">
                Sign in to the bank
              </BankButton>
              {error ? <div style={{ color: C.bad, fontSize: 13 }}>{error}</div> : null}
            </form>
          </section>
        ) : (
          <>
            <h1 style={h1}>Incoming payments</h1>
            <p style={{ color: C.muted, fontSize: 14, margin: 0 }}>
              Each payment was approved in FinGuard and passed its payment rules. Approve to pay the vendor, or
              reject it. FinGuard updates the moment you decide.
            </p>

            <div className="my-5 grid gap-3 sm:grid-cols-3">
              <Stat label="Waiting for approval" value={data?.summary.waiting ?? 0} />
              <Stat label="Approved" value={data?.summary.approved ?? 0} color={C.ok} />
              <Stat label="Rejected" value={data?.summary.rejected ?? 0} color={C.bad} />
            </div>

            <section style={card} className="mb-5">
              <h2 style={h2}>Waiting for approval</h2>
              <div className="overflow-x-auto">
                <table style={table}>
                  <thead>
                    <tr>
                      {["Received", "From", "Pay to", "Account", "Amount", "FinGuard bill", ""].map((h) => (
                        <th key={h} style={th}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {waiting.map((t) => (
                      <tr key={t.id}>
                        <td style={{ ...td, color: C.muted, fontSize: 12 }}>{when(t.received_at)}</td>
                        <td style={td}>{t.payer ?? "Unknown company"}</td>
                        <td style={td}>
                          <Payee t={t} />
                        </td>
                        <td style={{ ...td, ...mono }}>{t.account_masked ?? "—"}</td>
                        <td style={{ ...td, fontWeight: 700, whiteSpace: "nowrap" }}>{t.amount}</td>
                        <td style={td}>
                          <div>{t.invoice_number ?? "—"}</div>
                          <div style={{ ...mono, color: C.muted, fontSize: 12 }}>{t.bank_reference}</div>
                        </td>
                        <td style={td}>
                          <div className="flex flex-wrap gap-2">
                            <BankButton kind="approve" disabled={busy !== null} onClick={() => decide(t, "APPROVE")}>
                              {busy === t.id ? "Working…" : "Approve"}
                            </BankButton>
                            <BankButton kind="reject" disabled={busy !== null} onClick={() => decide(t, "REJECT")}>
                              Reject
                            </BankButton>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {waiting.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ ...td, textAlign: "center", color: C.muted, padding: 26 }}>
                          {data ? "No payments waiting. New ones appear here as FinGuard sends them." : "Loading…"}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>

            <section style={card}>
              <h2 style={h2}>Decided</h2>
              <div className="overflow-x-auto">
                <table style={table}>
                  <thead>
                    <tr>
                      {["Received", "From", "Pay to", "Amount", "FinGuard bill", "Status"].map((h) => (
                        <th key={h} style={th}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {decided.map((t) => {
                      const ok = t.state === "SETTLED";
                      return (
                        <tr key={t.id}>
                          <td style={{ ...td, color: C.muted, fontSize: 12 }}>{when(t.received_at)}</td>
                          <td style={td}>{t.payer ?? "Unknown company"}</td>
                          <td style={td}>
                            <Payee t={t} />
                          </td>
                          <td style={{ ...td, fontWeight: 700, whiteSpace: "nowrap" }}>{t.amount}</td>
                          <td style={td}>
                            <div>{t.invoice_number ?? "—"}</div>
                            <div style={{ ...mono, color: C.muted, fontSize: 12 }}>{t.bank_reference}</div>
                          </td>
                          <td style={td}>
                            <span
                              style={{
                                padding: "3px 9px",
                                borderRadius: 999,
                                fontSize: 12,
                                fontWeight: 600,
                                background: ok ? C.okBg : C.badBg,
                                color: ok ? C.ok : C.bad,
                              }}
                            >
                              {ok ? "Approved & paid" : t.state === "REVERSED" ? "Reversed" : "Rejected"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {decided.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ ...td, textAlign: "center", color: C.muted, padding: 26 }}>
                          Nothing decided yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
        <p style={{ fontSize: 12, color: C.muted, marginTop: 28, textAlign: "center" }}>
          Demo bank for demonstrations. No real money moves.
        </p>
      </main>

      {toast ? (
        <div
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            background: C.brand,
            color: C.onBrand,
            padding: "12px 16px",
            borderRadius: 8,
            fontSize: 14,
            maxWidth: 420,
            boxShadow: "0 6px 24px rgba(0,0,0,.18)",
          }}
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function Payee({ t }: { t: Transfer }) {
  return (
    <>
      <div>{t.payee ?? t.account_holder ?? "Vendor"}</div>
      {t.ifsc ? <div style={{ ...mono, color: C.muted, fontSize: 12 }}>{t.ifsc}</div> : null}
    </>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div style={{ ...card, padding: "14px 16px" }}>
      <div style={{ color: C.muted, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4, color: color ?? C.ink }}>{value}</div>
    </div>
  );
}

function BankButton({
  kind,
  children,
  ...rest
}: { kind: "primary" | "approve" | "reject" | "ghost" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const styles: Record<string, React.CSSProperties> = {
    primary: { background: C.brand, color: C.onBrand, border: "1px solid transparent" },
    approve: { background: C.ok, color: "#fff", border: "1px solid transparent" },
    reject: { background: "#fff", color: C.bad, border: "1px solid #f1b8b3" },
    ghost: { background: "transparent", color: C.onBrand, border: `1px solid ${C.onBrand}`, padding: "6px 12px" },
  };
  return (
    <button
      {...rest}
      style={{
        borderRadius: 7,
        padding: "8px 14px",
        fontWeight: 600,
        fontSize: 14,
        cursor: rest.disabled ? "default" : "pointer",
        opacity: rest.disabled ? 0.55 : 1,
        textTransform: "none",
        letterSpacing: "normal",
        ...styles[kind],
      }}
    >
      {children}
    </button>
  );
}

const card: React.CSSProperties = {
  background: "#fff",
  border: `1px solid ${C.line}`,
  borderRadius: 10,
  padding: 20,
};
const h1: React.CSSProperties = { fontSize: 22, margin: "0 0 4px", color: C.onBrand, fontWeight: 700 };
const h2: React.CSSProperties = { fontSize: 16, margin: "0 0 12px", color: C.onBrand, fontWeight: 700 };
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 14 };
const th: React.CSSProperties = {
  textAlign: "left",
  fontSize: 12,
  color: C.muted,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: 0.3,
  padding: "8px 10px",
  borderBottom: `2px solid ${C.line}`,
  background: "transparent",
};
const td: React.CSSProperties = {
  padding: "12px 10px",
  borderBottom: `1px solid ${C.line}`,
  verticalAlign: "top",
  color: C.ink,
};
const mono: React.CSSProperties = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13 };

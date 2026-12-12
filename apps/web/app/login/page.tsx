"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, useRef, Suspense } from "react";
import { useSession } from "@/app/providers";
import { api } from "@/lib/api";
import { PERSONAS } from "@/lib/session";
import { ErrorNote } from "@/components/ui";

const PERSONA_ALIAS_MAP: Record<string, string> = {
  operator: "operator@acme.test",
  manager: "manager@acme.test",
  author: "author@acme.test",
  "policy-author": "author@acme.test",
  auditor: "auditor@acme.test",
  admin: "admin@acme.test",
};

type Me = { memberships: { organization_id: string; organization_name: string; roles: string[] }[] };

function LoginForm() {
  const { setSession } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [subject, setSubject] = useState(PERSONAS[0].subject);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);


  const autoSignedIn = useRef<string | null>(null);
  useEffect(() => {
    const personaParam = searchParams.get("persona");
    if (!personaParam || autoSignedIn.current === personaParam) return;
    autoSignedIn.current = personaParam;
    const targetSubject = PERSONA_ALIAS_MAP[personaParam.toLowerCase()] ?? personaParam;
    if (targetSubject) {
      setSubject(targetSubject);
      (async () => {
        setLoading(true);
        try {
          setSession({ subject: targetSubject, organizationId: null });
          const me = await api<Me>("/v1/me");
          if (me.memberships.length > 0) {
            setSession({ subject: targetSubject, organizationId: me.memberships[0].organization_id });
            router.push("/");
          }
        } catch {
          setSession(null);
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [searchParams, router, setSession]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      setSession({ subject, organizationId: null });
      const me = await api<Me>("/v1/me");
      if (me.memberships.length === 0) throw new Error("This account does not belong to any company.");
      setSession({ subject, organizationId: me.memberships[0].organization_id });
      router.push("/");
    } catch (err) {
      setSession(null);
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <div className="min-h-screen grid lg:grid-cols-12">
        <section
          className="ink-panel lg:col-span-7 xl:col-span-7 flex flex-col justify-between px-5 py-10 sm:p-10 lg:p-14 border-t lg:border-t-0 lg:border-r"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="space-y-8">
            <div className="flex items-center gap-3">
              <span className="wordmark" style={{ fontSize: "1.6rem" }}>
                FIN<span>GUARD</span>
              </span>
              <span className="stamp">Simple &amp; Safe</span>
            </div>

            <div className="space-y-3 max-w-2xl">
              <h1
                className="font-display uppercase"
                style={{
                  fontSize: "clamp(2.5rem, 5vw, 4.2rem)",
                  fontWeight: 900,
                  lineHeight: 0.95,
                  color: "var(--text)",
                }}
              >
                Check every invoice,{" "}
                <span className="block" style={{ color: "var(--accent)" }}>
                  verify tax &amp; pay safely.
                </span>
              </h1>
              <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)", fontSize: "0.95rem" }}>
                Vendor bills arrive by email, FinGuard reads the PDF, checks tax and bank details, and a manager approves before anything is paid.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 pt-2">
              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 1
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Bills Arrive by Email
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Vendors email PDF bills to your FinGuard inbox. Every detail is read from the PDF automatically.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 2
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Checked Instantly
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Each bill gets a 0–100 grade, a GST and tax-math check, and a bank-details check.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 3
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Approved &amp; Paid
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  A manager approves, your rules decide the payment, and every step is recorded.
                </p>
              </div>
            </div>
            <div
              className="rounded-lg border p-5 flex flex-col sm:flex-row sm:items-center gap-4"
              style={{ borderColor: "var(--border)", background: "var(--surface)" }}
            >
              <div className="space-y-1.5 flex-1">
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Bank &middot; demo
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Sandbox Settlement Bank
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  A separate bank screen. Bills approved in FinGuard arrive here as payments; when the bank approves
                  one, FinGuard shows &ldquo;Approved by bank&rdquo; straight away.
                </p>
              </div>
              <Link
                href="/bank"
                className="btn btn-secondary shrink-0 text-center py-2 px-5 text-xs"
                style={{ textDecoration: "none" }}
              >
                Open the demo bank &rarr;
              </Link>
            </div>
          </div>

          <div
            className="pt-8 mt-8 border-t border-dashed flex flex-wrap items-center gap-4 text-xs uppercase tracking-wider"
            style={{ borderColor: "var(--border-subtle)", color: "var(--muted)" }}
          >
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block w-2 h-2 rounded-full"
                style={{ background: "var(--pass)", boxShadow: "0 0 0 3px var(--pass-bg)" }}
              />
              Live status for everyone
            </span>
            <span>&bull;</span>
            <span>Separate inbox</span>
            <span>&bull;</span>
            <span>Strict role separation</span>
          </div>
        </section>

        <section
          className="order-first lg:order-none lg:col-span-5 xl:col-span-5 flex flex-col justify-center px-5 py-8 sm:p-10 lg:p-12"
          style={{ background: "var(--bg)" }}
        >
          <div className="w-full max-w-md mx-auto space-y-6">
            <span className="wordmark lg:hidden" style={{ fontSize: "1.5rem" }}>
              FIN<span>GUARD</span>
            </span>
            <div>
              <h2 className="page-title" style={{ fontSize: "2.1rem" }}>
                Sign in
              </h2>
              <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)", lineHeight: "1.5" }}>
                Demo company: Acme Distributors. Each role sees only the pages for its own job.
              </p>
            </div>

            <form onSubmit={signIn} className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="mb-2 block text-xs font-medium uppercase tracking-wider" style={{ color: "var(--muted)" }}>
                  Choose a role
                </legend>
                {PERSONAS.map((p) => {
                  const active = p.subject === subject;
                  return (
                    <label
                      key={p.subject}
                      className="card flex cursor-pointer items-start gap-3 p-3"
                      style={{
                        background: "var(--surface)",
                        border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                      }}
                    >
                      <input
                        type="radio"
                        name="persona"
                        value={p.subject}
                        checked={active}
                        onChange={() => setSubject(p.subject)}
                        style={{ width: "auto", marginTop: "0.2rem" }}
                      />
                      <span className="space-y-0.5">
                        <span className="block text-sm font-semibold" style={{ color: "var(--text)" }}>
                          {p.label}
                        </span>
                        <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>
                          {p.does}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>

              <ErrorNote error={error} />

              <button type="submit" className="btn btn-primary w-full py-2.5 font-medium" disabled={loading}>
                {loading ? "Signing in\u2026" : "Enter workspace"}
              </button>
            </form>

            <div className="pt-2">
              <Link href="/how-it-works" className="btn btn-secondary w-full block text-center py-2 text-xs" style={{ textDecoration: "none" }}>
                See how it works &rarr;
              </Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading...</div>}>
      <LoginForm />
    </Suspense>
  );
}

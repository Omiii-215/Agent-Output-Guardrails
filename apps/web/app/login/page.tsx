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
  user: "user@acme.test",
  auditor: "auditor@acme.test",
  "policy-author": "author@acme.test",
  author: "author@acme.test",
  publisher: "publisher@acme.test",
  admin: "admin@acme.test",
  globex: "operator@globex.test",
};

type Me = { memberships: { organization_id: string; organization_name: string; roles: string[] }[] };

const PERSONA_DETAILS: Record<
  string,
  {
    role: string;
    roleTag: string;
    tenant: string;
    canDo: string[];
    restriction: string;
  }
> = {
  "operator@acme.test": {
    role: "Finance Operator",
    roleTag: "finance_operator",
    tenant: "Acme Distributors",
    canDo: [
      "View live invoice status, quality scores and GST verification across the org",
      "Allow automatically collected invoices from the separated Intake DB",
      "Upload/correct invoices and trigger automated verification & payout",
      "Import bank and ledger records for reconciliation",
    ],
    restriction: "Can’t publish policies or manage org members",
  },
  "manager@acme.test": {
    role: "Finance Manager",
    roleTag: "manager",
    tenant: "Acme Distributors",
    canDo: [
      "View live status, quality segregation & GST compliance of every invoice",
      "Allow or reject collected invoices from the separated Intake DB",
      "Resolve review findings, use emergency stop & export audit evidence",
      "Oversee automated policy authorization without manual approval queues",
    ],
    restriction: "Can’t publish policy drafts (requires Policy Publisher)",
  },
  "user@acme.test": {
    role: "Organization User",
    roleTag: "user",
    tenant: "Acme Distributors",
    canDo: [
      "View live status of every invoice across collection, verification & payment",
      "Inspect quality scores, missing details & GST verification breakdown",
      "Monitor separated Intake DB records and case history",
    ],
    restriction: "Read-only: can’t mutate invoices or trigger executions",
  },
  "auditor@acme.test": {
    role: "Auditor",
    roleTag: "auditor",
    tenant: "Acme Distributors",
    canDo: [
      "See every invoice’s live status, quality score, GST proof and history",
      "Read the append-only audit log",
      "Export sealed evidence packs",
    ],
    restriction: "Read-only: can’t create or modify records",
  },
  "author@acme.test": {
    role: "Policy Author",
    roleTag: "policy_author",
    tenant: "Acme Distributors",
    canDo: [
      "View live invoice statuses and quality/GST metrics",
      "Write and validate automated policy & spend-limit rules",
    ],
    restriction: "Can’t publish rules directly (Policy Publisher publishes)",
  },
  "publisher@acme.test": {
    role: "Policy Publisher",
    roleTag: "policy_publisher",
    tenant: "Acme Distributors",
    canDo: [
      "View live invoice statuses and quality/GST metrics",
      "Publish validated automation & GST/quality policy versions",
    ],
    restriction: "Can’t author the drafts they publish (four-eyes)",
  },
  "admin@acme.test": {
    role: "Organization Admin",
    roleTag: "org_admin",
    tenant: "Acme Distributors",
    canDo: [
      "View live organization-wide invoice status board",
      "Manage members, roles and operational job queues",
      "Activate the emergency stop on automated payments",
    ],
    restriction: "Can’t modify invoices or author policies",
  },
  "operator@globex.test": {
    role: "Finance Operator",
    roleTag: "finance_operator",
    tenant: "Globex Wholesale (second tenant)",
    canDo: [
      "Works exclusively on Globex’s separated intake DB and core invoices",
      "Full automated verification, GST checks and simulated payout",
    ],
    restriction: "Tenant-isolated: can’t see Acme Distributors data",
  },
  "manager@globex.test": {
    role: "Finance Manager",
    roleTag: "manager",
    tenant: "Globex Wholesale (second tenant)",
    canDo: [
      "View Globex invoice status, quality tiers & GST verification",
      "Allow collected Globex invoices into automated verification",
    ],
    restriction: "Tenant-isolated: can’t see Acme Distributors data",
  },
  "user@globex.test": {
    role: "Organization User",
    roleTag: "user",
    tenant: "Globex Wholesale (second tenant)",
    canDo: [
      "Read-only live visibility into Globex invoice status and quality scores",
    ],
    restriction: "Tenant-isolated and read-only",
  },
};

function LoginForm() {
  const { setSession } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [subject, setSubject] = useState(PERSONAS[0].subject);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const selectedDetails = PERSONA_DETAILS[subject] ?? PERSONA_DETAILS["operator@acme.test"];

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
      if (me.memberships.length === 0) throw new Error("This identity has no active membership.");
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
              <span className="stamp">Automated Control</span>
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
                Automated invoice intake,{" "}
                <span className="block" style={{ color: "var(--accent)" }}>
                  GST verification &amp; reliable payout.
                </span>
              </h1>
              <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)", fontSize: "0.95rem" }}>
                Invoices are collected automatically into a separated intake database. Once allowed, FinGuard scores quality and missing context, validates GSTIN &amp; tax splits, and runs deterministic automated authorization with zero human-approver bottlenecks.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 pt-2">
              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Pillar 1
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Separated Intake DB
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Invoices are automatically collected &amp; updated in an isolated staging database until allowed for verification.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Pillar 2
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Quality &amp; GST Engine
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Scores every invoice 0&ndash;100, lists missing context, segregates into tiers A&ndash;D, and checks GSTIN checksums &amp; CGST/SGST/IGST math.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Pillar 3
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Fully Automated Control
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  No human approvers needed. Verified invoices auto-authorize via SHA-256 digests, atomic spend limits, and universal live status tracking.
                </p>
              </div>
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
              Visible to all operators, users &amp; managers
            </span>
            <span>&bull;</span>
            <span>Separated intake DB</span>
            <span>&bull;</span>
            <span>Automated authorization</span>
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
                Sign in to workspace
              </h2>
              <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)", lineHeight: "1.5" }}>
                Pick an operator, manager, user, auditor, policy owner, or admin persona. Every role sees live invoice statuses.
              </p>
            </div>

            <form onSubmit={signIn} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium uppercase tracking-wider" style={{ color: "var(--muted)" }} htmlFor="persona">
                  Sign in as
                </label>
                <select
                  id="persona"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full text-sm"
                  style={{ background: "var(--surface)" }}
                >
                  {PERSONAS.map((p) => (
                    <option key={p.subject} value={p.subject}>
                      {p.label} &mdash; {p.subject}
                    </option>
                  ))}
                </select>
              </div>

              {selectedDetails && (
                <div className="card p-4 space-y-3" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold" style={{ color: "var(--text)" }}>
                        {selectedDetails.role}
                      </div>
                      <div className="mono text-xs" style={{ color: "var(--muted)", fontSize: "0.72rem" }}>
                        {selectedDetails.roleTag}
                      </div>
                    </div>
                    <span
                      className="text-xs px-2 py-0.5 rounded"
                      style={{
                        background: "var(--surface-hover)",
                        color: "var(--text-secondary)",
                        border: "1px solid var(--border-subtle)",
                        fontSize: "0.7rem",
                      }}
                    >
                      {selectedDetails.tenant}
                    </span>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="text-xs font-medium uppercase tracking-wider" style={{ color: "var(--muted)", fontSize: "0.72rem" }}>
                      Can do
                    </div>
                    <ul className="space-y-1 text-xs" style={{ color: "var(--text-secondary)" }}>
                      {selectedDetails.canDo.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="flex-shrink-0 font-bold" style={{ color: "var(--pass)" }}>
                            &bull;
                          </span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-2 border-t text-xs flex items-start gap-1.5" style={{ borderColor: "var(--border-subtle)", color: "var(--review)" }}>
                    <span className="flex-shrink-0 font-bold">&bull;</span>
                    <span>{selectedDetails.restriction}</span>
                  </div>
                </div>
              )}

              <ErrorNote error={error} />

              <button type="submit" className="btn btn-primary w-full py-2.5 font-medium" disabled={loading}>
                {loading ? "Signing in\u2026" : "Continue to workspace"}
              </button>
            </form>

            <div className="pt-2 space-y-3">
              <Link href="/how-it-works" className="btn btn-secondary w-full block text-center py-2 text-xs" style={{ textDecoration: "none" }}>
                How automated FinGuard works &amp; roles guide &rarr;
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
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading workspace...</div>}>
      <LoginForm />
    </Suspense>
  );
}

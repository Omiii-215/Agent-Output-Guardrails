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
    tenant: string;
    canDo: string[];
    hidden: string;
  }
> = {
  "operator@acme.test": {
    role: "Finance Operator",
    tenant: "Acme Distributors",
    canDo: [
      "Collect, sync, and approve invoices from the Incoming Inbox",
      "Upload new invoice PDFs, fix extracted details, and run checks",
      "Upload bank & ledger CSVs and match transactions",
      "Track All Invoices, Quality & Tax, and the Work List",
    ],
    hidden: "Hidden: Rules & Limits, Activity Log, Team & Safety, and report exports",
  },
  "manager@acme.test": {
    role: "Finance Manager",
    tenant: "Acme Distributors",
    canDo: [
      "Approve or reject invoices in the Incoming Inbox and clear review flags",
      "Confirm bank matches and download matching & activity proof reports",
      "Pause or resume payments and retry failed background tasks",
      "Track All Invoices, Quality & Tax, Work List, and Activity Log",
    ],
    hidden: "Hidden: Add Invoice upload, CSV upload, Rules & Limits, and Team Member edits",
  },
  "user@acme.test": {
    role: "Team Member (View Only)",
    tenant: "Acme Distributors",
    canDo: [
      "Check the live status, quality score, and tax check of every invoice",
      "View Incoming Inbox items and invoice timelines (read-only)",
    ],
    hidden: "View only: Work List, Add Invoice, Bank Matching, Rules, Activity Log, and Admin are hidden",
  },
  "auditor@acme.test": {
    role: "Auditor (View & Export)",
    tenant: "Acme Distributors",
    canDo: [
      "Read the permanent Activity Log and download proof packs",
      "Inspect All Invoices, Work List, Rules, Inbox, and Bank Matching",
      "Download bank-matching CSV reports",
    ],
    hidden: "View only: cannot upload, edit, approve, or change any record",
  },
  "author@acme.test": {
    role: "Rule Writer (Policy Author)",
    tenant: "Acme Distributors",
    canDo: [
      "Write, edit, test, and validate automatic check rules and spend limits",
      "View live invoice scores, tax results, and System Features",
    ],
    hidden: "Hidden: Incoming Inbox, Work List, Add Invoice, Invoice Details, Bank Matching, Activity Log, Admin, and Publishing",
  },
  "publisher@acme.test": {
    role: "Rule Publisher (Policy Publisher)",
    tenant: "Acme Distributors",
    canDo: [
      "Review tested rule drafts and publish them live (two-person safety)",
      "View live invoice scores, tax results, and System Features",
    ],
    hidden: "Hidden: Writing rules, Incoming Inbox, Work List, Add Invoice, Invoice Details, Bank Matching, Activity Log, and Admin",
  },
  "admin@acme.test": {
    role: "Workspace Admin",
    tenant: "Acme Distributors",
    canDo: [
      "Add or remove team members, assign roles, and create app keys",
      "Turn on/off the emergency payment pause and retry failed tasks",
      "View company-wide invoice metrics and System Features",
    ],
    hidden: "Hidden: Incoming Inbox, Work List, Add Invoice, Invoice Details, Bank Matching, Rules, and Activity Log",
  },
  "operator@globex.test": {
    role: "Finance Operator",
    tenant: "Globex Wholesale (Company 2)",
    canDo: [
      "Full operator tools for Globex Wholesale only",
      "Completely separated from Acme Distributors data",
    ],
    hidden: "Cannot see any Acme Distributors invoices, rules, or team data",
  },
  "manager@globex.test": {
    role: "Finance Manager",
    tenant: "Globex Wholesale (Company 2)",
    canDo: [
      "Full manager tools for Globex Wholesale only",
      "Approve Globex inbox invoices and monitor Globex status",
    ],
    hidden: "Cannot see any Acme Distributors data",
  },
  "user@globex.test": {
    role: "Team Member (View Only)",
    tenant: "Globex Wholesale (Company 2)",
    canDo: [
      "Read-only live view of Globex Wholesale invoices and scores",
    ],
    hidden: "View-only and completely separated from Acme Distributors",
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
                New invoices land in a separate Incoming Inbox first. Once approved, FinGuard grades completeness, checks GST numbers and tax math, enforces your spending limits, and prepares safe test payments.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 pt-2">
              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 1
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Incoming Inbox
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Collects invoices into a separate holding area first so bad bills never enter your main books.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 2
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Score &amp; Tax Check
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Gives every invoice a 0–100 grade (A–D), lists missing info, and verifies GST numbers and tax math.
                </p>
              </div>

              <div className="card space-y-2 p-4" style={{ background: "var(--surface)" }}>
                <div className="text-xs uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                  Step 3
                </div>
                <h2 className="section-title" style={{ fontSize: "1.05rem" }}>
                  Role-Based Control
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                  Every role sees only its own tools. Clean invoices auto-approve under your company&rsquo;s rules.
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
                Choose a role to see how each person gets only the screens and actions meant for their job.
              </p>
            </div>

            <form onSubmit={signIn} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium uppercase tracking-wider" style={{ color: "var(--muted)" }} htmlFor="persona">
                  Choose a role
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
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              {selectedDetails ? (
                <div className="card p-4 space-y-3" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold" style={{ color: "var(--text)" }}>
                      {selectedDetails.role}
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
                      Included tools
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
                    <span>{selectedDetails.hidden}</span>
                  </div>
                </div>
              ) : null}

              <ErrorNote error={error} />

              <button type="submit" className="btn btn-primary w-full py-2.5 font-medium" disabled={loading}>
                {loading ? "Signing in\u2026" : "Enter workspace"}
              </button>
            </form>

            <div className="pt-2">
              <Link href="/how-it-works" className="btn btn-secondary w-full block text-center py-2 text-xs" style={{ textDecoration: "none" }}>
                See how it works &amp; role guide &rarr;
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

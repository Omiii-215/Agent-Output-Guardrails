"use client";

import Link from "next/link";
import { useSession } from "@/app/providers";

export default function HowItWorks() {
  const { session } = useSession();

  return (
    <div className="space-y-8">
      {session && (
        <div>
          <Link
            href="/"
            className="btn btn-secondary text-xs inline-flex items-center gap-1.5"
            style={{ textDecoration: "none" }}
          >
            &larr; Back to overview
          </Link>
        </div>
      )}
      <header>
        <h1 className="page-title">How FinGuard works</h1>
        <p className="page-description mt-2">
          FinGuard automatically collects invoices into a physically separated staging database, scores invoice quality and
          missing context, verifies Indian GST and tax math, provides live status visibility to every operator, user, and
          manager, and executes deterministic automated payment authorization with zero human-approver bottlenecks.
        </p>
      </header>

      <section className="space-y-4">
        <h2 className="section-title">The automated workflow, step by step</h2>
        <ol className="space-y-3">
          <Step
            number={1}
            title="Automatic collection into a separated intake database"
            description="Watch folders, vendor portal feeds, and API webhooks automatically collect new invoices and detect updates to existing invoices inside an isolated staging database (finguard_intake.sqlite3) without touching the core ledger."
          />
          <Step
            number={2}
            title="Allowance gate into core verification"
            description="An operator or manager reviews the pre-screened intake records and clicks Allow. Only allowed invoices enter the core database, create versioned evidence records, and kick off verification."
          />
          <Step
            number={3}
            title="Invoice quality scoring & tier segregation (Tiers A–D)"
            description="Every invoice is deterministically scored 0–100 across 5 dimensions (Core Identity, Financial Breakdown, Line Specificity, GST Compliance, Evidence), segregated into EXCELLENT / GOOD / FAIR / POOR, with a detailed list of every missing item."
          />
          <Step
            number={4}
            title="GST & taxation verification"
            description="FinGuard validates 15-character Indian GSTIN syntax, state codes, PAN structure, and mod-36 checksums; checks official GST slabs (0–28%); verifies subtotal + tax = total arithmetic; and enforces intra-state CGST+SGST vs inter-state IGST splits."
          />
          <Step
            number={5}
            title="Fully automated policy authorization (no human approver)"
            description="When an invoice passes all deterministic policy, GST, quality, duplicate, and payee checks, FinGuard freezes a canonical SHA-256 payment payload, runs preflight against daily spend limits and emergency-stop controls, marks it AUTO_APPROVED, and executes automatically."
          />
          <Step
            number={6}
            title="Universal invoice status visibility & audit export"
            description="Every operator, user, manager, admin, and auditor can track live invoice statuses on the Invoice Status Board. All steps are written to an append-only audit trail exportable as a sealed JSON bundle."
          />
        </ol>
      </section>

      <section className="space-y-4">
        <h2 className="section-title">Roles and capabilities</h2>
        <p className="page-description">
          Human approvers have been removed. Every role in an organization has live read access to the Invoice Status Board and Quality/GST analytics.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <RoleCard
            title="Finance Operator"
            tag="finance_operator"
            items={[
              "View live invoice status, quality scores & GST verification",
              "Sync intake sources and allow collected invoices into processing",
              "Upload or correct invoice records and import reconciliation files",
              "Trigger automated verification and execution",
            ]}
          />
          <RoleCard
            title="Finance Manager"
            tag="manager"
            items={[
              "Organization-wide invoice status, quality segregation & GST analytics",
              "Allow or reject invoices from the separated intake database",
              "Resolve review findings, activate emergency stop & export audit packs",
            ]}
          />
          <RoleCard
            title="Standard User"
            tag="user"
            items={[
              "Live visibility into every invoice’s status across Intake DB and Core DB",
              "Inspect quality scores, missing details, and GST verification checks",
              "Read-only access to cases and comments",
            ]}
          />
          <RoleCard
            title="Auditor"
            tag="auditor"
            items={[
              "View live invoice statuses and full case history",
              "Read append-only audit logs and export sealed evidence packs",
              "Read-only: cannot modify records",
            ]}
          />
          <RoleCard
            title="Policy Author & Publisher"
            tag="policy_author / policy_publisher"
            items={[
              "Author, regression-test, and publish deterministic quality, GST, and spend-limit policies",
              "Four-eyes separation between authoring and publishing policy versions",
              "View live invoice statuses",
            ]}
          />
          <RoleCard
            title="Organization Admin"
            tag="org_admin"
            items={[
              "View organization-wide invoice status board",
              "Manage members, roles, service accounts, and job queues",
              "Activate emergency stop on automated executions",
            ]}
          />
        </div>
      </section>
    </div>
  );
}

function Step({ number, title, description }: { number: number; title: string; description: string }) {
  return (
    <li className="card flex gap-4 items-start">
      <span
        className="flex-shrink-0 flex items-center justify-center rounded-full font-semibold text-sm"
        style={{ width: "2rem", height: "2rem", background: "var(--accent-subtle)", color: "var(--accent)" }}
      >
        {number}
      </span>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-sm text-secondary mt-0.5" style={{ lineHeight: "1.6" }}>{description}</p>
      </div>
    </li>
  );
}

function RoleCard({ title, tag, items }: { title: string; tag: string; items: string[] }) {
  return (
    <div className="card space-y-2">
      <div>
        <h3 className="section-title">{title}</h3>
        <span className="mono" style={{ fontSize: "0.7rem" }}>{tag}</span>
      </div>
      <ul className="space-y-1">
        {items.map((item, i) => (
          <li key={i} className="text-sm text-secondary flex gap-2" style={{ lineHeight: "1.55" }}>
            <span className="flex-shrink-0 muted" aria-hidden>&ndash;</span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

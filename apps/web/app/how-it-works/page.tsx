"use client";

import Link from "next/link";
import { useSession } from "@/app/providers";

export default function HowItWorks() {
  const { session } = useSession();

  return (
    <div className="space-y-8">
      {session ? (
        <div>
          <Link
            href="/"
            className="btn btn-secondary text-xs inline-flex items-center gap-1.5"
            style={{ textDecoration: "none" }}
          >
            &larr; Back to Home
          </Link>
        </div>
      ) : null}
      <header>
        <h1 className="page-title">How FinGuard Works</h1>
        <p className="page-description mt-2">
          A simple, step-by-step system that collects incoming invoices safely, checks their quality and tax math, and enforces strict separation between team roles.
        </p>
      </header>

      <section className="space-y-4">
        <h2 className="section-title">The 6 simple steps</h2>
        <ol className="space-y-3">
          <Step
            number={1}
            title="Invoices arrive in a separate Incoming Inbox"
            description="Files from watch folders, vendor feeds, or webhooks land in a separate inbox first. Updates to an existing invoice automatically refresh the inbox record without touching your main books."
          />
          <Step
            number={2}
            title="An Operator or Manager approves them to enter"
            description="Only after someone approves an inbox item does it move into your main invoice list for full checks."
          />
          <Step
            number={3}
            title="Every invoice gets a 0–100 Quality Grade (A–D)"
            description="FinGuard checks basic info, totals, item details, tax fields, and attached files — and lists anything missing in plain English."
          />
          <Step
            number={4}
            title="Automatic GST & tax math checks"
            description="Checks 15-character GST numbers, verifies tax slabs, confirms subtotal + tax = final total, and checks CGST+SGST vs. IGST based on buyer and seller states."
          />
          <Step
            number={5}
            title="Automatic approval under your company rules"
            description="Invoices that pass every check and stay inside your spending limits are approved and sent in test mode automatically — bad or duplicate bills are stopped."
          />
          <Step
            number={6}
            title="Live status & tamper-proof activity log"
            description="Everyone can see live invoice status, while Auditors and Managers can download a sealed proof pack at any time."
          />
        </ol>
      </section>

      <section className="space-y-4">
        <h2 className="section-title">Who sees what (Role Separation)</h2>
        <p className="page-description">
          Every role only sees the menus, pages, and buttons needed for its own work.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <RoleCard
            title="Finance Operator"
            items={[
              "Incoming Inbox (sync, send, approve/reject) & Add Invoice",
              "Work List & Invoice Details (fix fields, run checks, send payments)",
              "Bank Matching (upload CSVs & confirm matches)",
            ]}
          />
          <RoleCard
            title="Finance Manager"
            items={[
              "Approve inbox invoices, clear review flags, and confirm bank matches",
              "View Activity Log & download proof/matching reports",
              "Turn on/off the emergency payment pause and monitor tasks",
            ]}
          />
          <RoleCard
            title="Team Member (View Only)"
            items={[
              "View All Invoices, Quality & Tax, Incoming Inbox, and Invoice Details",
              "Zero edit, upload, or payment buttons",
            ]}
          />
          <RoleCard
            title="Auditor (View & Export)"
            items={[
              "Read the Activity Log and download sealed proof packs",
              "View invoices, rules, and bank matches (plus CSV export) — zero edits",
            ]}
          />
          <RoleCard
            title="Rule Writer (Policy Author)"
            items={[
              "Write, validate, and test automatic rules and spend limits",
              "View live invoice scores, tax checks, and System Features",
              "Cannot publish rules or touch inbox, uploads, cases, or bank matching",
            ]}
          />
          <RoleCard
            title="Rule Publisher (Policy Publisher)"
            items={[
              "Review tested rule drafts and turn them live (two-person safety)",
              "View live invoice scores, tax checks, and System Features",
              "Cannot write rules or touch inbox, uploads, cases, or bank matching",
            ]}
          />
          <RoleCard
            title="Workspace Admin"
            items={[
              "Manage team members, roles, app keys, background tasks & Emergency Pause",
              "View company-wide invoice scores and System Features",
              "Cannot edit invoices, rules, bank matches, or audit records",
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

function RoleCard({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="card space-y-2">
      <h3 className="section-title">{title}</h3>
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

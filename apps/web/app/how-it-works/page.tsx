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
          FinGuard reads vendor bills from email, checks them, and makes sure a different person approves before anything is paid.
        </p>
      </header>

      <section className="space-y-4">
        <h2 className="section-title">4 simple steps</h2>
        <ol className="space-y-3">
          <Step
            number={1}
            title="Bills arrive by email"
            description="Vendors email PDF bills to your FinGuard address. Every detail (vendor, GST number, amounts, items, bank account) is read from the attached PDF automatically."
          />
          <Step
            number={2}
            title="Each bill is checked"
            description="A 0–100 completeness score, a GST and tax-math check, and a bank-details check that flags a vendor whose account changed."
          />
          <Step
            number={3}
            title="A manager approves"
            description="Bills wait in Approvals until the Finance Manager approves or rejects them. The person who receives a bill cannot approve it."
          />
          <Step
            number={4}
            title="Rules decide the payment, and everything is recorded"
            description="Approved bills inside your rules go on to payment; the rest are stopped. Every step is saved in a history the Auditor can export."
          />
        </ol>
      </section>

      <section className="space-y-4">
        <h2 className="section-title">Who sees what</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <RoleCard title="Finance Operator" items={["Inbox: receive bills by email or upload", "Bills and Bank Details (view)"]} />
          <RoleCard title="Finance Manager" items={["Approvals: approve or reject bills", "Bills, Bank Details and History"]} />
          <RoleCard title="Policy Author" items={["Rules: write and test the payment rules", "Cannot publish its own rules"]} />
          <RoleCard title="Auditor" items={["Bills, Bank Details and History", "Read only: changes nothing"]} />
          <RoleCard title="Admin" items={["Settings: team members and the payment pause", "Rules: publishes rules the Policy Author wrote"]} />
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

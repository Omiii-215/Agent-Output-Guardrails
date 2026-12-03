"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ApiError } from "@/lib/api";

// Plain-English labels and color tones for every status badge in the app.
const STATUS_META: Record<string, { label: string; tone: string; icon: string }> = {
  PASS: { label: "Passed", tone: "pass", icon: "\u2713" },
  AUTO_APPROVED: { label: "Auto-Approved", tone: "pass", icon: "\u2713" },
  APPROVED: { label: "Approved", tone: "pass", icon: "\u2713" },
  PUBLISHED: { label: "Active", tone: "pass", icon: "\u2713" },
  SETTLED: { label: "Paid & Done", tone: "pass", icon: "\u2713" },
  MATCHED: { label: "Matched", tone: "pass", icon: "\u2713" },
  RESOLVED: { label: "Done", tone: "pass", icon: "\u2713" },
  CLEAN: { label: "File Safe", tone: "pass", icon: "\u2713" },
  VERIFIED: { label: "Verified", tone: "pass", icon: "\u2713" },
  VERIFIED_PROCESSED: { label: "Checked & Moved", tone: "pass", icon: "\u2713" },
  EXCELLENT: { label: "Grade A · Great", tone: "pass", icon: "A" },
  AUTO_READY: { label: "Ready to Auto-Pay", tone: "pass", icon: "\u2713" },
  READY_FOR_ACTION: { label: "Ready to Pay", tone: "pass", icon: "\u2192" },
  GOOD: { label: "Grade B · Good", tone: "pass", icon: "B" },
  ACCEPTED: { label: "Sent to Bank", tone: "pass", icon: "\u2192" },
  INTENT_CREATED: { label: "Payment Sent", tone: "pass", icon: "\u2192" },
  SUCCEEDED: { label: "Done", tone: "pass", icon: "\u2713" },
  ACTIVE: { label: "Active", tone: "pass", icon: "\u2713" },
  VALIDATED: { label: "Ready to Publish", tone: "pass", icon: "\u2713" },

  STANDARD: { label: "Grade B · Good", tone: "review", icon: "B" },
  REVIEW: { label: "Needs Review", tone: "review", icon: "!" },
  NEEDS_REVIEW: { label: "Needs Review", tone: "review", icon: "!" },
  IN_REVIEW: { label: "Under Review", tone: "review", icon: "!" },
  WARNING: { label: "Warning", tone: "review", icon: "!" },
  WARN: { label: "Warning", tone: "review", icon: "!" },
  FAIR: { label: "Grade C · Fair", tone: "review", icon: "C" },
  NEEDS_ENRICHMENT: { label: "Missing Details", tone: "review", icon: "!" },
  PENDING: { label: "Waiting", tone: "review", icon: "\u2026" },
  DRAFT: { label: "Draft", tone: "review", icon: "\u270e" },
  COLLECTED: { label: "New · Waiting", tone: "review", icon: "\u2193" },
  COLLECTED_AWAITING_ALLOWANCE: { label: "Waiting in Inbox", tone: "review", icon: "\u2193" },
  UPDATED: { label: "Updated · Waiting", tone: "review", icon: "\u21bb" },
  UPDATED_AWAITING_ALLOWANCE: { label: "Updated in Inbox", tone: "review", icon: "\u21bb" },
  ALLOWED: { label: "Approved", tone: "review", icon: "\u2192" },
  PROCESSING: { label: "Processing...", tone: "review", icon: "\u2026" },
  VERIFYING: { label: "Checking...", tone: "review", icon: "\u2026" },
  READY_TO_EVALUATE: { label: "Ready to Check", tone: "review", icon: "\u2192" },
  EVALUATING: { label: "Checking...", tone: "review", icon: "\u2026" },
  ACTION_PENDING: { label: "Paying...", tone: "review", icon: "\u2192" },
  PAYMENT_PROCESSING: { label: "Paying...", tone: "review", icon: "\u2192" },
  EXTRACTING: { label: "Reading PDF...", tone: "review", icon: "\u2026" },
  READY: { label: "Queued", tone: "review", icon: "\u2026" },
  RUNNING: { label: "Running", tone: "review", icon: "\u2026" },

  UNKNOWN: { label: "Checking Bank", tone: "indeterminate", icon: "?" },
  INDETERMINATE: { label: "Needs More Info", tone: "indeterminate", icon: "?" },
  INCOMPLETE: { label: "Missing Tax Info", tone: "indeterminate", icon: "?" },
  NEEDS_INFORMATION: { label: "Missing Info", tone: "indeterminate", icon: "?" },
  UNVERIFIED: { label: "Not Verified Yet", tone: "indeterminate", icon: "?" },
  RETIRED: { label: "Old Version", tone: "neutral", icon: "\u00b7" },
  CLOSED: { label: "Closed", tone: "neutral", icon: "\u00b7" },

  BLOCK: { label: "Stopped", tone: "block", icon: "\u2715" },
  BLOCKED: { label: "Stopped", tone: "block", icon: "\u2715" },
  POOR: { label: "Grade D · Poor", tone: "block", icon: "D" },
  QUARANTINED_LOW_QUALITY: { label: "Held · Low Score", tone: "block", icon: "\u2715" },
  REJECTED: { label: "Rejected", tone: "block", icon: "\u2715" },
  REJECTED_AT_INTAKE: { label: "Rejected in Inbox", tone: "block", icon: "\u2715" },
  FAIL: { label: "Failed", tone: "block", icon: "\u2715" },
  FAILED: { label: "Failed", tone: "block", icon: "\u2715" },
  DEAD: { label: "Failed", tone: "block", icon: "\u2715" },
  REVOKED: { label: "Removed", tone: "block", icon: "\u2715" },
  STALE: { label: "Outdated", tone: "block", icon: "\u21bb" },
  INVALIDATED: { label: "Outdated", tone: "block", icon: "\u21bb" },
  EXPIRED: { label: "Expired", tone: "block", icon: "\u231b" },
};

const TIER_SHORT: Record<string, string> = {
  EXCELLENT: "Grade A",
  GOOD: "Grade B",
  FAIR: "Grade C",
  POOR: "Grade D",
};

export function plainLabel(value: string | null | undefined): string {
  if (!value) return "\u2014";
  return STATUS_META[value]?.label ?? value.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function Status({ value, label }: { value: string | null | undefined; label?: string }) {
  if (!value) return <span className="muted">&mdash;</span>;
  const meta = STATUS_META[value] ?? { label: value.replaceAll("_", " "), tone: "neutral", icon: "\u00b7" };
  return (
    <span className={`status-badge status-${meta.tone}`}>
      <span aria-hidden>{meta.icon}</span>
      {label ?? meta.label}
    </span>
  );
}

export function QualityBadge({ score, tier }: { score: number | null | undefined; tier: string | null | undefined }) {
  if (score === null || score === undefined) return <span className="muted">&mdash;</span>;
  const meta =
    (tier && STATUS_META[tier]) ||
    (score >= 85 ? STATUS_META.EXCELLENT : score >= 65 ? STATUS_META.GOOD : score >= 45 ? STATUS_META.FAIR : STATUS_META.POOR);
  const short = tier ? TIER_SHORT[tier] ?? tier : null;
  return (
    <span className={`status-badge status-${meta.tone}`}>
      <span className="tabular-nums font-bold">{score}/100</span>
      {short ? <span>&middot; {short}</span> : null}
    </span>
  );
}

export function SimulationTag() {
  return (
    <span className="simulation-tag">
      Test Mode &mdash; No Real Money Moves
    </span>
  );
}

export function Section({
  title,
  subtitle,
  step,
  children,
  actions,
}: {
  title: string;
  subtitle?: string;
  step?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="card space-y-4" aria-labelledby={title}>
      <div
        className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            {step ? <span className="step-pill">{step}</span> : null}
            <h2 id={title} className="section-title">
              {title}
            </h2>
          </div>
          {subtitle ? <p className="text-xs text-secondary">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function FieldGroup({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="field-group">
      <div className="field-group-header">
        <h3 className="field-group-title">{title}</h3>
        {hint ? <p className="field-group-hint">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function FeatureCard({
  href,
  tag,
  title,
  description,
  cta = "Open",
}: {
  href: string;
  tag: string;
  title: string;
  description: string;
  cta?: string;
}) {
  return (
    <Link href={href} className="feature-box">
      <div className="flex items-center justify-between gap-2">
        <span className="step-pill">{tag}</span>
        <span className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
          {cta} &rarr;
        </span>
      </div>
      <div className="feature-box-title">{title}</div>
      <p className="text-xs text-secondary leading-relaxed">{description}</p>
    </Link>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div role="alert" className="notice-banner notice-banner--warning">
      <strong>Something went wrong:</strong>
      <span>{e.message ?? String(error)}</span>
    </div>
  );
}

export function Loading() {
  return <p className="loading-spinner">Loading</p>;
}

export function Money({ value }: { value?: { formatted?: string } | null }) {
  return <span className="tabular-nums">{value?.formatted ?? "\u2014"}</span>;
}

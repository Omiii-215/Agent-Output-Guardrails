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
  PAYMENT_FAILED: { label: "Rejected by Bank", tone: "block", icon: "\u2715" },
  PAYMENT_REVERSED: { label: "Reversed by Bank", tone: "block", icon: "\u21bb" },
  REVERSED: { label: "Reversed by Bank", tone: "block", icon: "\u21bb" },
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

export type PaymentProgressInput = {
  origin?: string | null;
  stage?: string | null;
  caseStatus?: string | null;
  evaluationOutcome?: string | null;
  proposalState?: string | null;
  paymentState?: string | null;
  providerReference?: string | null;
};

type StepState = "done" | "active" | "blocked" | "upcoming";

export type PaymentProgress = {
  steps: { key: string; title: string; state: StepState; detail: string }[];
  bankBadge: { label: string; tone: "pass" | "review" | "block" | "indeterminate" | "neutral"; icon: string };
  summary: string;
  stepFraction: string;
};

export function derivePaymentProgress(input: PaymentProgressInput): PaymentProgress {
  const { origin, stage, caseStatus, evaluationOutcome, proposalState, paymentState, providerReference } = input;
  const refText = providerReference ? `Ref ${providerReference}` : null;

  const isInbox =
    origin === "SEPARATED_INTAKE_DB" ||
    stage === "COLLECTED_AWAITING_ALLOWANCE" ||
    stage === "UPDATED_AWAITING_ALLOWANCE" ||
    stage === "REJECTED_AT_INTAKE";

  // Step 1: Inbox / Received
  let s1: StepState = "done";
  let d1 = "In Main Books";
  if (stage === "REJECTED_AT_INTAKE") {
    s1 = "blocked";
    d1 = "Rejected in Inbox";
  } else if (isInbox) {
    s1 = "active";
    d1 = "Waiting for approval";
  }

  // Step 2: Quality, GST & Rule Checks
  let s2: StepState = "upcoming";
  let d2 = "Not started";
  if (!isInbox) {
    if (evaluationOutcome === "PASS" || stage === "AUTO_APPROVED" || stage === "PAYMENT_PROCESSING" || stage === "SETTLED" || stage === "PAYMENT_FAILED" || stage === "PAYMENT_REVERSED") {
      s2 = "done";
      d2 = "All checks passed";
    } else if (evaluationOutcome === "BLOCK" || stage === "BLOCKED") {
      s2 = "blocked";
      d2 = "Stopped by rules/GST";
    } else if (caseStatus === "EXTRACTING" || stage === "EXTRACTING") {
      s2 = "active";
      d2 = "Reading PDF...";
    } else if (caseStatus === "NEEDS_INFORMATION" || stage === "NEEDS_INFORMATION") {
      s2 = "active";
      d2 = "Needs missing info";
    } else if (evaluationOutcome === "REVIEW" || evaluationOutcome === "INDETERMINATE" || stage === "NEEDS_REVIEW") {
      s2 = "active";
      d2 = "Flagged for review";
    } else {
      s2 = "active";
      d2 = "Checking now...";
    }
  }

  // Step 3: Auto-Approved for Payment
  let s3: StepState = "upcoming";
  let d3 = "Waiting on checks";
  if (proposalState === "BLOCKED") {
    s3 = "blocked";
    d3 = "Blocked by limit/pause";
  } else if (
    proposalState === "AUTO_APPROVED" ||
    proposalState === "INTENT_CREATED" ||
    paymentState ||
    stage === "AUTO_APPROVED" ||
    stage === "PAYMENT_PROCESSING" ||
    stage === "SETTLED" ||
    stage === "PAYMENT_FAILED" ||
    stage === "PAYMENT_REVERSED"
  ) {
    s3 = "done";
    d3 = "Auto-approved";
  } else if (s2 === "done" && caseStatus !== "CLOSED") {
    s3 = "active";
    d3 = "Checking spend limit";
  }

  // Step 4: Sent to Bank
  let s4: StepState = "upcoming";
  let d4 = "Not sent yet";
  if (paymentState === "SETTLED" || paymentState === "REVERSED" || stage === "SETTLED") {
    s4 = "done";
    d4 = refText ?? "Sent to bank";
  } else if (paymentState === "ACCEPTED") {
    s4 = "done";
    d4 = refText ? `Accepted · ${refText}` : "Accepted by bank";
  } else if (paymentState === "UNKNOWN") {
    s4 = "done";
    d4 = refText ? `Sent · ${refText}` : "Sent · checking reply";
  } else if (paymentState === "SUBMITTING") {
    s4 = "active";
    d4 = "Sending to bank...";
  } else if (paymentState === "RESERVED" || paymentState === "CREATED") {
    s4 = "active";
    d4 = "Queued for bank";
  } else if (paymentState === "FAILED" || stage === "PAYMENT_FAILED") {
    s4 = "done";
    d4 = refText ?? "Sent to bank";
  } else if (s3 === "done") {
    s4 = "active";
    d4 = "Ready to send";
  }

  // Step 5: Bank Confirmation (Settlement)
  let s5: StepState = "upcoming";
  let d5 = "Waiting on bank";
  if (paymentState === "SETTLED" || stage === "SETTLED" || caseStatus === "RESOLVED") {
    s5 = "done";
    d5 = "Confirmed & paid";
  } else if (paymentState === "FAILED" || stage === "PAYMENT_FAILED") {
    s5 = "blocked";
    d5 = "Rejected by bank";
  } else if (paymentState === "REVERSED" || stage === "PAYMENT_REVERSED") {
    s5 = "blocked";
    d5 = "Reversed by bank";
  } else if (paymentState === "ACCEPTED") {
    s5 = "active";
    d5 = "At bank · processing";
  } else if (paymentState === "UNKNOWN") {
    s5 = "active";
    d5 = "Checking bank status";
  }

  // Plain-English Bank Badge & Summary
  let bankBadge: PaymentProgress["bankBadge"] = {
    label: "Not Sent Yet",
    tone: "neutral",
    icon: "\u00b7",
  };
  let summary = "This invoice has not been sent to the bank yet.";

  if (paymentState === "SETTLED" || stage === "SETTLED" || caseStatus === "RESOLVED") {
    bankBadge = { label: "Paid & Confirmed by Bank", tone: "pass", icon: "\u2713" };
    summary = refText
      ? `Confirmed and paid by the bank (${refText}). This invoice is complete and protected against duplicate payment.`
      : "Confirmed and paid by the bank. This invoice is complete and protected against duplicate payment.";
  } else if (paymentState === "FAILED" || stage === "PAYMENT_FAILED") {
    bankBadge = { label: "Rejected by Bank", tone: "block", icon: "\u2715" };
    summary = "The bank rejected this transfer. Your daily spend limit has been automatically released.";
  } else if (paymentState === "REVERSED" || stage === "PAYMENT_REVERSED") {
    bankBadge = { label: "Reversed by Bank", tone: "block", icon: "\u21bb" };
    summary = "The bank reversed this transfer after settlement. Your spend limit has been released.";
  } else if (paymentState === "INVALIDATED") {
    bankBadge = { label: "Cancelled Before Bank", tone: "neutral", icon: "\u2715" };
    summary = "Cancelled before reaching the bank because invoice details changed or payments were paused.";
  } else if (paymentState === "ACCEPTED") {
    bankBadge = { label: "At Bank · Processing", tone: "review", icon: "\u2026" };
    summary = refText
      ? `Sent to the bank (${refText}) and currently waiting for the bank\u2019s final settlement confirmation.`
      : "Sent to the bank and currently waiting for the bank\u2019s final settlement confirmation.";
  } else if (paymentState === "UNKNOWN") {
    bankBadge = { label: "Checking Bank Status", tone: "indeterminate", icon: "?" };
    summary = "The bank did not reply in time. FinGuard is checking transfer status safely without sending a duplicate payment.";
  } else if (paymentState === "SUBMITTING" || paymentState === "RESERVED" || paymentState === "CREATED") {
    bankBadge = { label: "Queued · Sending to Bank", tone: "review", icon: "\u2192" };
    summary = "Approved and budget reserved. FinGuard is sending this payment to the bank now.";
  } else if (proposalState === "BLOCKED") {
    bankBadge = { label: "Stopped · Limit / Pause", tone: "block", icon: "\u2715" };
    summary = "Passed invoice checks, but payment was stopped by spend limits, vendor bank verification, or an active payment pause.";
  } else if (proposalState === "AUTO_APPROVED" || stage === "AUTO_APPROVED") {
    bankBadge = { label: "Auto-Approved · Ready for Bank", tone: "pass", icon: "\u2192" };
    summary = "Passed all checks and auto-approved. Ready to send to the bank.";
  } else if (stage === "BLOCKED" || evaluationOutcome === "BLOCK") {
    bankBadge = { label: "Stopped · Not Sent to Bank", tone: "block", icon: "\u2715" };
    summary = "Stopped by GST, quality, duplicate, or spending rules — no payment was sent to the bank.";
  } else if (stage === "REJECTED_AT_INTAKE") {
    bankBadge = { label: "Rejected in Inbox", tone: "block", icon: "\u2715" };
    summary = "Rejected in the Incoming Inbox before entering main books or payment checks.";
  } else if (isInbox) {
    bankBadge = { label: "Waiting in Inbox", tone: "neutral", icon: "\u2193" };
    summary = "Still in the holding Incoming Inbox. Approve it there to start checks and payment.";
  } else if (stage === "EXTRACTING" || caseStatus === "EXTRACTING") {
    bankBadge = { label: "Reading PDF", tone: "review", icon: "\u2026" };
    summary = "FinGuard is reading invoice details from the PDF before running GST and rule checks.";
  } else if (stage === "VERIFYING" || caseStatus === "EVALUATING" || caseStatus === "READY_TO_EVALUATE") {
    bankBadge = { label: "Running Checks & GST", tone: "review", icon: "\u2026" };
    summary = "FinGuard is checking GST numbers, quality, duplicates, and company rules before payment.";
  } else if (stage === "NEEDS_REVIEW" || stage === "NEEDS_INFORMATION" || evaluationOutcome === "REVIEW" || evaluationOutcome === "INDETERMINATE") {
    bankBadge = { label: "Held · Needs Fix/Review", tone: "indeterminate", icon: "!" };
    summary = "Paused before payment because missing details, unverified bank info, or a review flag needs attention.";
  } else if (caseStatus === "CLOSED" || stage === "CLOSED") {
    bankBadge = { label: "Closed · Not Paid", tone: "neutral", icon: "\u00b7" };
    summary = "This case was closed without sending a payment.";
  }

  const steps = [
    { key: "inbox", title: "1. Received", state: s1, detail: d1 },
    { key: "checks", title: "2. Checks & GST", state: s2, detail: d2 },
    { key: "approved", title: "3. Approved", state: s3, detail: d3 },
    { key: "bank_sent", title: "4. Sent to Bank", state: s4, detail: d4 },
    { key: "bank_paid", title: "5. Bank Paid", state: s5, detail: d5 },
  ];

  const doneCount = steps.filter((s) => s.state === "done").length;
  const stepFraction = `${doneCount}/5`;

  return { steps, bankBadge, summary, stepFraction };
}

export function BankStatusBadge(input: PaymentProgressInput & { showRef?: boolean }) {
  const { bankBadge } = derivePaymentProgress(input);
  return (
    <div className="space-y-0.5">
      <span className={`status-badge status-${bankBadge.tone}`}>
        <span aria-hidden>{bankBadge.icon}</span>
        {bankBadge.label}
      </span>
      {input.showRef && input.providerReference ? (
        <div className="mono muted text-xs">{input.providerReference}</div>
      ) : null}
    </div>
  );
}

export function PaymentTracker({
  input,
  compact = false,
}: {
  input: PaymentProgressInput;
  compact?: boolean;
}) {
  const { steps, bankBadge, summary, stepFraction } = derivePaymentProgress(input);

  if (compact) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <div className="mini-track" aria-label={`Payment progress ${stepFraction}`}>
            {steps.map((s) => (
              <span
                key={s.key}
                title={`${s.title}: ${s.detail}`}
                className={`mini-seg ${s.state !== "upcoming" ? `mini-seg--${s.state}` : ""}`}
              />
            ))}
          </div>
          <span className="mono muted text-xs">{stepFraction}</span>
        </div>
        <span className={`status-badge status-${bankBadge.tone}`}>
          <span aria-hidden>{bankBadge.icon}</span>
          {bankBadge.label}
        </span>
        {input.providerReference ? (
          <div className="mono muted text-xs">{input.providerReference}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="pipeline-track" role="list" aria-label="Invoice payment and bank progress">
        {steps.map((s, idx) => (
          <div key={s.key} role="listitem" className={`pipeline-step pipeline-step--${s.state}`}>
            <div className="pipeline-step-head">
              <span className="pipeline-dot" aria-hidden>
                {s.state === "done" ? "\u2713" : s.state === "blocked" ? "\u2715" : s.state === "active" ? "\u2022" : idx + 1}
              </span>
              <span>{s.title}</span>
            </div>
            <div className="text-xs text-secondary">{s.detail}</div>
          </div>
        ))}
      </div>
      <div className="notice-banner notice-banner--info">
        <span className={`status-badge status-${bankBadge.tone}`}>
          <span aria-hidden>{bankBadge.icon}</span>
          {bankBadge.label}
        </span>
        <span>{summary}</span>
      </div>
    </div>
  );
}

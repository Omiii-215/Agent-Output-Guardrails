"use client";

import Link from "next/link";
import { QualityBadge, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

const CHANNEL_STYLES: Record<
  string,
  { label: string; short: string; tone: "live" | "webhook" | "demo" | "neutral" }
> = {
  DEMO_MAILBOX: { label: "Live Demo Email", short: "LIVE EMAIL", tone: "live" },
  PUBLIC_MAILBOX: { label: "Public Email Inbox", short: "LIVE EMAIL", tone: "live" },
  GMAIL_IMAP: { label: "Gmail (Live)", short: "GMAIL", tone: "live" },
  GMAIL_API: { label: "Gmail API (Live)", short: "GMAIL", tone: "live" },
  EMAIL_INBOX: { label: "Email Inbox (Live)", short: "EMAIL", tone: "live" },
  STRIPE_WEBHOOK: { label: "Stripe Webhook", short: "STRIPE", tone: "webhook" },
  RAZORPAY_WEBHOOK: { label: "Razorpay Webhook", short: "RAZORPAY", tone: "webhook" },
  EMAIL_WEBHOOK: { label: "Email Webhook", short: "EMAIL HOOK", tone: "webhook" },
  ERP_WEBHOOK: { label: "ERP Webhook", short: "ERP HOOK", tone: "webhook" },
  SLACK_WEBHOOK: { label: "Slack Webhook", short: "SLACK", tone: "webhook" },
  API_WEBHOOK: { label: "API Webhook", short: "WEBHOOK", tone: "webhook" },
  DIRECT_UPLOAD: { label: "PDF / File Upload", short: "PDF UPLOAD", tone: "live" },
  WATCH_FOLDER: { label: "Inbox Folder", short: "FOLDER", tone: "live" },
  PDF_EXTRACT: { label: "PDF Extract", short: "PDF", tone: "live" },
  MANUAL_ENTRY: { label: "Manual Entry", short: "MANUAL", tone: "neutral" },
  DEMO_FEED: { label: "Sample Data", short: "SAMPLE", tone: "demo" },
  DIRECT_API: { label: "Direct API", short: "API", tone: "webhook" },
};

const FIELD_LABELS: Record<string, string> = {
  vendor_name: "Seller Name",
  vendor_gstin: "Seller GST Number",
  buyer_gstin: "Buyer GST Number",
  place_of_supply: "State / Place of Supply",
  vendor_account_number: "Bank Account No.",
  vendor_ifsc: "Bank IFSC Code",
  invoice_number: "Invoice Number",
  invoice_date: "Invoice Date",
  due_date: "Due Date",
  po_number: "Purchase Order (PO)",
  currency: "Currency",
  subtotal: "Before Tax (Subtotal)",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  tax: "Total Tax",
  total: "Final Total",
  lines: "Line Items",
};

export function friendlyField(name: string): string {
  return FIELD_LABELS[name] ?? name.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function channelMeta(channel: string | null | undefined) {
  const key = (channel || "DIRECT_API").toUpperCase();
  return (
    CHANNEL_STYLES[key] ?? {
      label: key.replaceAll("_", " "),
      short: key.replaceAll("_", " "),
      tone: "neutral" as const,
    }
  );
}

export function ChannelBadge({
  channel,
  compact = false,
}: {
  channel: string | null | undefined;
  compact?: boolean;
}) {
  const meta = channelMeta(channel);
  const cls =
    meta.tone === "live"
      ? "channel-badge channel-badge--live"
      : meta.tone === "webhook"
        ? "channel-badge channel-badge--webhook"
        : meta.tone === "demo"
          ? "channel-badge channel-badge--demo"
          : "channel-badge channel-badge--neutral";
  return (
    <span className={cls} title={meta.label}>
      {meta.tone === "live" || meta.tone === "webhook" ? (
        <span className="channel-dot" aria-hidden />
      ) : null}
      {compact ? meta.short : meta.label}
    </span>
  );
}

export function LivePulseBadge({ connected, label }: { connected: boolean; label?: string }) {
  return (
    <span className={`live-pill ${connected ? "live-pill--on" : "live-pill--sync"}`}>
      <span className="live-dot" aria-hidden />
      {label ?? (connected ? "LIVE · AUTO-UPDATING" : "LIVE SYNC · 3s")}
    </span>
  );
}

/**
 * Plain-English, user-friendly Invoice Extraction Breakdown:
 * - Highlights what changed on updated v2 invoices right at the top
 * - Shows a clean summary of extracted fields, line items, and GST/completeness checks
 * - Keeps raw source text and technical pipeline traces neatly inside an expandable drawer
 */
export function LiveExtractionInspector({
  record,
  onApprove,
  approving,
  canApprove,
  canCase,
  onClose,
}: {
  record: any;
  onApprove?: (id: string) => void;
  approving?: boolean;
  canApprove?: boolean;
  canCase?: boolean;
  onClose?: () => void;
}) {
  if (!record) return null;

  const trace = record.extraction_trace ?? {};
  const meta = record.source_metadata ?? {};
  const stages: any[] = trace.stages ?? [];
  const extractedFields: any[] = trace.extracted_fields ?? [];
  const changes: any[] = trace.changes ?? [];
  const injectionFlags: string[] = trace.injection_flags ?? [];
  const rawPreview: string = trace.raw_text_preview ?? "";
  const lines: any[] = record.lines ?? [];
  const gstChecks: any[] = (record.preliminary_gst_report ?? record.gst_report)?.checks ?? [];
  const missingDetails: any[] =
    (record.preliminary_quality_report ?? record.quality_report)?.missing_details ?? [];
  const score = record.preliminary_quality_score ?? record.quality_score;
  const tier = record.preliminary_quality_tier ?? record.quality_tier;
  const gstStatus = record.preliminary_gst_status ?? record.gst_status;
  const recordId = record.id ?? record.intake_id;
  const caseId = record.main_case_id ?? record.case_id;
  const canAllowRow =
    canApprove &&
    recordId &&
    ["COLLECTED", "UPDATED", "FAILED"].includes(record.status ?? record.case_status ?? "");

  const summaryPairs: [string, string | null | undefined][] = [
    ["Vendor", record.vendor_name],
    ["Invoice #", record.invoice_number ?? record.external_id],
    ["Invoice Date", record.invoice_date],
    ["Due Date", record.due_date],
    ["PO Number", record.po_number],
    ["Vendor GST", record.vendor_gstin],
    ["Buyer GST", record.buyer_gstin],
    ["State", record.place_of_supply],
    ["Subtotal", record.subtotal ? `${record.currency ?? "INR"} ${record.subtotal}` : null],
    [
      "GST",
      record.igst && Number(record.igst) > 0
        ? `IGST ${record.currency ?? "INR"} ${record.igst}`
        : record.cgst || record.sgst
          ? `CGST ${record.cgst ?? "0"} + SGST ${record.sgst ?? "0"}`
          : record.tax
            ? `${record.currency ?? "INR"} ${record.tax}`
            : null,
    ],
    [
      "Total",
      record.total
        ? `${record.currency ?? "INR"} ${record.total}`
        : record.amount?.formatted ?? null,
    ],
    [
      "Bank",
      record.vendor_account_masked || record.vendor_ifsc
        ? [record.vendor_bank_name, record.vendor_account_masked, record.vendor_ifsc].filter(Boolean).join(" · ")
        : null,
    ],
  ];

  return (
    <div className="extractor-panel space-y-4">
      {/* Header */}
      <div
        className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ChannelBadge channel={record.source_channel} />
            <strong className="text-base">{record.invoice_number ?? record.external_id}</strong>
            {(record.update_count ?? 0) > 0 || (record.version ?? 1) > 1 ? (
              <span className="step-pill">
                Updated v{(record.update_count ?? 0) > 0 ? record.update_count + 1 : record.version}
              </span>
            ) : (
              <span className="status-badge status-pass">NEW</span>
            )}
            <span className="channel-badge channel-badge--neutral">
              {record.raw_filename?.toLowerCase().endsWith(".pdf") ? "Read from PDF" : "Read from email"}
            </span>
          </div>
          <div className="text-xs text-secondary flex flex-wrap items-center gap-2">
            {meta.from ? (
              <span>
                Email from <strong>{meta.from}</strong>
              </span>
            ) : (
              <span>
                Seller: <strong>{record.vendor_name}</strong>
              </span>
            )}
            {meta.subject ? <span>&middot; &ldquo;{meta.subject}&rdquo;</span> : null}
            {meta.attachment_name || record.raw_filename ? (
              <span className="mono">&middot; File: {meta.attachment_name ?? record.raw_filename}</span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QualityBadge score={score} tier={tier} />
          <Status value={gstStatus} />
          {canAllowRow && onApprove ? (
            <button
              className="btn btn-primary text-xs"
              disabled={approving}
              onClick={() => onApprove(recordId)}
            >
              {approving ? "Approving\u2026" : "Approve & Process"}
            </button>
          ) : null}
          {caseId && canCase ? (
            <Link
              href={`/cases/${caseId}`}
              className="btn btn-secondary text-xs"
              style={{ textDecoration: "none" }}
            >
              Open Full Case &rarr;
            </Link>
          ) : null}
          {onClose ? (
            <button className="btn btn-secondary text-xs" onClick={onClose}>
              Close
            </button>
          ) : null}
        </div>
      </div>

      {/* Security Alert */}
      {injectionFlags.length > 0 ? (
        <div role="alert" className="notice-banner notice-banner--warning">
          <strong>Security Alert — Blocked Tampering Attempt:</strong>{" "}
          <span>
            This email contained hidden instructions trying to trick the AI (
            <code>{injectionFlags[0]}</code>). FinGuard blocked automatic approval to keep your funds safe.
          </span>
        </div>
      ) : null}

      {/* What Changed in Update (v1 -> v2 Diff) */}
      {changes.length > 0 ? (
        <div
          className="field-group"
          style={{
            borderColor: "var(--pass)",
            background: "color-mix(in srgb, var(--pass-bg) 40%, var(--surface))",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="field-group-title" style={{ color: "var(--pass)" }}>
              What Changed in This Update ({changes.length} field{changes.length === 1 ? "" : "s"})
            </span>
            {trace.score_before !== undefined && trace.score_after !== undefined ? (
              <span className="status-badge status-pass">
                Score improved: {trace.score_before}/100 &rarr; {trace.score_after}/100 (
                {trace.score_after - trace.score_before >= 0 ? "+" : ""}
                {trace.score_after - trace.score_before} pts)
              </span>
            ) : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {changes.map((c, idx) => (
              <div
                key={idx}
                className="rounded border px-2.5 py-2"
                style={{ borderColor: "var(--border)", background: "var(--surface)" }}
              >
                <div className="muted font-medium">{friendlyField(String(c.field))}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span className="mono muted line-through">{c.before ?? "Missing"}</span>
                  <span>&rarr;</span>
                  <strong className="mono" style={{ color: "var(--pass)" }}>
                    {c.after ?? "Cleared"}
                  </strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Main Clean 2-Column Overview: Extracted Details + Tax & Missing Checks */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="field-group">
          <div className="field-group-header">
            <span className="field-group-title">Extracted Details</span>
            <span className="field-group-hint">Auto-verified</span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            {summaryPairs.map(([label, val]) => (
              <div key={label} className="border-b pb-1" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="muted">{label}</div>
                <div className="font-semibold mt-0.5">
                  {val ? val : <span className="muted font-normal">&mdash;</span>}
                </div>
              </div>
            ))}
          </div>

          {lines.length > 0 ? (
            <div className="pt-2">
              <div className="text-xs font-semibold muted mb-1">Items on Bill ({lines.length})</div>
              <div className="table-wrap">
                <table className="text-xs">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th>HSN</th>
                      <th>Qty</th>
                      <th>Price</th>
                      <th>GST</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((ln, idx) => (
                      <tr key={idx}>
                        <td>{ln.description}</td>
                        <td className="mono">{ln.hsn_sac ?? "\u2014"}</td>
                        <td className="tabular-nums">{ln.quantity}</td>
                        <td className="tabular-nums">{ln.unit_price}</td>
                        <td className="tabular-nums">{Math.round(Number(ln.tax_rate || 0) * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          <div className="field-group text-xs">
            <span className="field-group-title">Tax Checks</span>
            {gstChecks.length === 0 ? (
              <p className="muted">No tax checks yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {gstChecks.map((c, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Status value={c.status} />
                    <span>
                      <strong>{c.label}:</strong> {c.detail}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {missingDetails.length > 0 ? (
            <div className="field-group text-xs">
              <span className="field-group-title">Missing ({missingDetails.length})</span>
              <ul className="space-y-1.5">
                {missingDetails.slice(0, 5).map((m, idx) => (
                  <li key={idx}>
                    <strong>{friendlyField(String(m.field))}</strong>{" "}
                    <span className="muted">(-{m.points_lost}):</span> {m.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="field-group text-xs" style={{ color: "var(--pass)" }}>
              All required fields and GST checks passed.
            </div>
          )}
        </div>
      </div>

      {/* Expandable Technical Details */}
      <details className="rounded border p-2.5 text-xs" style={{ borderColor: "var(--border)" }}>
        <summary className="cursor-pointer font-medium muted">
          Technical details &amp; source text ({trace.duration_ms ?? "\u2014"} ms)
        </summary>
        <div className="space-y-3 pt-3">
          {stages.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {stages.map((st, idx) => (
                <div
                  key={idx}
                  className={`pipeline-step pipeline-step--${
                    st.status === "BLOCK" ? "blocked" : st.status === "WARN" ? "active" : "done"
                  }`}
                >
                  <div className="pipeline-step-head justify-between">
                    <span>{st.stage.replaceAll("_", " ")}</span>
                    {st.ms !== undefined ? <span className="mono muted">{st.ms}ms</span> : null}
                  </div>
                  <div className="text-xs text-secondary">{st.detail}</div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <div className="font-semibold muted mb-1">Raw Email / PDF Text</div>
              <pre className="raw-source-box">{rawPreview || "Structured payload (no raw text)."}</pre>
            </div>
            <div>
              <div className="font-semibold muted mb-1">
                Verified Field Citations ({extractedFields.length})
              </div>
              <div className="table-wrap max-h-64 overflow-y-auto">
                <table className="text-xs">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Value</th>
                      <th>Source Quote</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extractedFields.map((f, idx) => (
                      <tr key={idx}>
                        <td className="font-medium whitespace-nowrap">{friendlyField(String(f.field))}</td>
                        <td className="mono font-semibold" style={{ color: "var(--text)" }}>
                          {f.value}
                        </td>
                        <td className="muted">&ldquo;{f.excerpt}&rdquo;</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}

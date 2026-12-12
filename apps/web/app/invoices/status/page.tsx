"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, API_URL } from "@/lib/api";
import { canReceiveBills, hasCap } from "@/lib/access";
import { useLiveIntakeStream } from "@/lib/live-stream";
import { useMe } from "@/components/Shell";
import { ChannelBadge, LivePulseBadge } from "@/components/LiveExtractionInspector";
import {
  BankStatusBadge,
  ErrorNote,
  Loading,
  Money,
  PaymentTracker,
  QualityBadge,
  Section,
  Status,
} from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const STAGE_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "PENDING_INBOX", label: "Waiting in Inbox (all)" },
  { value: "COLLECTED_AWAITING_ALLOWANCE", label: "New in Inbox" },
  { value: "UPDATED_AWAITING_ALLOWANCE", label: "Updated in Inbox" },
  { value: "EXTRACTING", label: "Reading PDF" },
  { value: "VERIFYING", label: "Running Checks & GST" },
  { value: "NEEDS_INFORMATION", label: "Missing Info" },
  { value: "NEEDS_REVIEW", label: "Needs Review" },
  { value: "BLOCKED", label: "Stopped by Rules" },
  { value: "NEEDS_ATTENTION", label: "Needs Fix / Stopped / Bank Rejected (all)" },
  { value: "AUTO_APPROVED", label: "Auto-Approved · Ready for Bank" },
  { value: "PAYMENT_PROCESSING", label: "Waiting for Bank" },
  { value: "SETTLED", label: "Approved by Bank" },
  { value: "PAYMENT_FAILED", label: "Rejected by Bank" },
  { value: "PAYMENT_REVERSED", label: "Reversed by Bank" },
  { value: "BANK_REJECTED", label: "Bank Rejected / Reversed (all)" },
  { value: "REJECTED_AT_INTAKE", label: "Rejected in Inbox" },
  { value: "CLOSED", label: "Closed" },
];

const TIER_OPTIONS = [
  { value: "", label: "All grades" },
  { value: "EXCELLENT", label: "Grade A · Great" },
  { value: "GOOD", label: "Grade B · Good" },
  { value: "FAIR", label: "Grade C · Fair" },
  { value: "POOR", label: "Grade D · Poor" },
];

const GST_OPTIONS = [
  { value: "", label: "All tax checks" },
  { value: "VERIFIED", label: "Verified" },
  { value: "WARNING", label: "Warning" },
  { value: "FAILED", label: "Failed" },
  { value: "INCOMPLETE", label: "Missing Tax Info" },
];

function InvoiceStatusInner() {
  const searchParams = useSearchParams();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canCase = hasCap(caps, "case.read");
  const canIntakeRead = hasCap(caps, "intake.read");
  const canIntakeAllow = hasCap(caps, "intake.allow");
  const inboxHref = canIntakeAllow ? "/approvals" : canReceiveBills(caps) ? "/intake" : null;
  const [stage, setStage] = useState(searchParams.get("stage") ?? "");
  const [qualityTier, setQualityTier] = useState(searchParams.get("quality_tier") ?? "");
  const [gstStatus, setGstStatus] = useState(searchParams.get("gst_status") ?? "");
  const [search, setSearch] = useState("");
  const [liveOnly, setLiveOnly] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "segregated">("table");
  const [expanded, setExpanded] = useState<string | null>(null);

  const stream = useLiveIntakeStream(canIntakeRead);

  const toggleStage = (next: string) => setStage((cur) => (cur === next ? "" : next));

  const query = useQuery({
    queryKey: ["invoices-status", stage, qualityTier, gstStatus, search, liveOnly],
    queryFn: () => {
      const params = new URLSearchParams();
      if (stage) params.set("stage", stage);
      if (qualityTier) params.set("quality_tier", qualityTier);
      if (gstStatus) params.set("gst_status", gstStatus);
      if (search.trim()) params.set("search", search.trim());
      if (liveOnly) params.set("live_only", "true");
      return api<any>(`/v1/invoices/status?${params}`);
    },
    refetchInterval: 4000,
  });

  const data = query.data;
  const summary = data?.summary;
  const items: any[] = data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">All Bills</h1>
          {canIntakeRead ? <LivePulseBadge connected={stream.connected} label="LIVE" /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            className={`btn text-xs ${liveOnly ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setLiveOnly(!liveOnly)}
          >
            {liveOnly ? `Live (${summary?.live_channel_count ?? 0})` : "Live Only"}
          </button>
          <button
            className={`btn text-xs ${viewMode === "table" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setViewMode("table")}
          >
            List
          </button>
          <button
            className={`btn text-xs ${viewMode === "segregated" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setViewMode("segregated")}
          >
            By Grade
          </button>
        </div>
      </div>

      {/* Clickable Pipeline Summary Boxes */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <MiniStat
          label="All Invoices"
          value={summary?.total}
          hint={summary ? `Avg score ${summary.average_quality_score}/100` : undefined}
          active={stage === ""}
          onClick={() => setStage("")}
        />
        <MiniStat
          label="Waiting in Inbox"
          value={summary?.pending_intake_count}
          hint="Not checked yet"
          active={stage === "PENDING_INBOX"}
          onClick={() => toggleStage("PENDING_INBOX")}
        />
        <MiniStat
          label="Auto-Approved"
          value={summary?.auto_approved_count}
          hint="Ready for bank"
          active={stage === "AUTO_APPROVED"}
          onClick={() => toggleStage("AUTO_APPROVED")}
        />
        <MiniStat
          label="Waiting for Bank"
          value={summary?.in_bank_processing_count}
          hint="Open the bank portal to approve"
          tone="review"
          active={stage === "PAYMENT_PROCESSING"}
          onClick={() => toggleStage("PAYMENT_PROCESSING")}
        />
        <MiniStat
          label="Approved by Bank"
          value={summary?.bank_settled_count}
          hint="Paid to vendor"
          tone="pass"
          active={stage === "SETTLED"}
          onClick={() => toggleStage("SETTLED")}
        />
        <MiniStat
          label="Stopped / Rejected"
          value={summary?.blocked_or_review_count}
          hint={
            (summary?.bank_failed_count ?? 0) > 0
              ? `${summary.bank_failed_count} bank rejected`
              : "Needs fix or stopped"
          }
          tone="block"
          active={stage === "NEEDS_ATTENTION"}
          onClick={() => toggleStage("NEEDS_ATTENTION")}
        />
      </div>

      {/* Filter Box */}
      <div className="card">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-medium space-y-1">
            <span>Search</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Invoice #, vendor, or GST #"
            />
          </label>
          <label className="text-xs font-medium space-y-1">
            <span>Status</span>
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              {STAGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium space-y-1">
            <span>Grade</span>
            <select value={qualityTier} onChange={(e) => setQualityTier(e.target.value)}>
              {TIER_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium space-y-1">
            <span>Tax Check</span>
            <select value={gstStatus} onChange={(e) => setGstStatus(e.target.value)}>
              {GST_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <ErrorNote error={query.error} />
      {query.isLoading ? <Loading /> : null}

      {!query.isLoading && viewMode === "table" ? (
        <Section title={`Bills (${items.length})`}>
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Invoice</th>
                  <th>Seller</th>
                  <th>Amount</th>
                  <th>Payment &amp; Bank Progress</th>
                  <th>Score</th>
                  <th>Tax Check</th>
                  <th>Location</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const key = row.invoice_id ?? row.intake_id;
                  const isOpen = expanded === key;
                  const flashed = !!(row.intake_id && stream.flashedIds[row.intake_id]);
                  return (
                    <Fragment key={key}>
                      <tr className={flashed ? "live-row-flash" : undefined}>
                        <td>
                          <ChannelBadge channel={row.source_channel} compact />
                        </td>
                        <td className="font-medium">
                          {row.case_id && canCase ? (
                            <Link href={`/cases/${row.case_id}`}>{row.invoice_number}</Link>
                          ) : !row.case_id && inboxHref ? (
                            <Link href={inboxHref}>{row.invoice_number}</Link>
                          ) : (
                            <span>{row.invoice_number}</span>
                          )}
                          <div className="muted text-xs">v{row.version}</div>
                        </td>
                        <td>
                          <div>{row.vendor_name}</div>
                          <div className="mono muted text-xs">{row.vendor_gstin ?? "No GST number"}</div>
                        </td>
                        <td>
                          <Money value={row.amount} />
                        </td>
                        <td>
                          <PaymentTracker
                            compact
                            input={{
                              origin: row.origin,
                              stage: row.stage,
                              caseStatus: row.case_status,
                              evaluationOutcome: row.evaluation_outcome,
                              proposalState: row.proposal_state,
                              paymentState: row.payment_state,
                              providerReference: row.provider_reference,
                            }}
                          />
                        </td>
                        <td>
                          <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                          <div className="muted text-xs mt-0.5">
                            {row.missing_count === 0 ? "Complete" : `${row.missing_count} missing`}
                          </div>
                        </td>
                        <td>
                          <Status value={row.gst_status} />
                          {row.gst_issues?.length ? (
                            <div className="text-xs mt-0.5" style={{ color: "var(--block)" }}>
                              {row.gst_issues.length} issue(s)
                            </div>
                          ) : null}
                        </td>
                        <td className="text-xs muted">
                          {row.origin === "SEPARATED_INTAKE_DB" ? "Incoming Inbox" : "Main Books"}
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              className="btn btn-secondary text-xs"
                              onClick={() => setExpanded(isOpen ? null : key)}
                            >
                              {isOpen ? "Hide" : "Breakdown"}
                            </button>
                            {row.case_id && canCase ? (
                              <Link href={`/cases/${row.case_id}`} className="btn text-xs" style={{ textDecoration: "none" }}>
                                Open &rarr;
                              </Link>
                            ) : !row.case_id && canIntakeAllow ? (
                              <Link href="/approvals" className="btn btn-primary text-xs" style={{ textDecoration: "none" }}>
                                Go to Approvals &rarr;
                              </Link>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                      {isOpen ? (
                        <tr>
                          <td colSpan={9} style={{ background: "var(--bg)" }}>
                            <ExpandedDiagnostics row={row} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="muted py-6 text-center">
                      No invoices match these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      {!query.isLoading && viewMode === "segregated" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {(
            [
              ["EXCELLENT", "Grade A · Ready to Pay"],
              ["GOOD", "Grade B · Good"],
              ["FAIR", "Grade C · Missing Some Info"],
              ["POOR", "Grade D · Needs Fixing"],
            ] as const
          ).map(([tier, heading]) => {
            const bucket: any[] = data?.segregated?.[tier] ?? [];
            return (
              <Section key={tier} title={`${heading} (${bucket.length})`} actions={<Status value={tier} />}>
                {bucket.length === 0 ? (
                  <p className="muted text-sm">No invoices in this group.</p>
                ) : (
                  <ul className="space-y-2">
                    {bucket.map((row) => (
                      <li key={row.invoice_id ?? row.intake_id} className="field-group">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            {row.case_id && canCase ? (
                              <Link href={`/cases/${row.case_id}`} className="font-semibold text-sm">
                                {row.invoice_number}
                              </Link>
                            ) : !row.case_id && inboxHref ? (
                              <Link href={inboxHref} className="font-semibold text-sm">
                                {row.invoice_number}
                              </Link>
                            ) : (
                              <span className="font-semibold text-sm">{row.invoice_number}</span>
                            )}
                            <span className="muted text-xs ml-2">{row.vendor_name}</span>
                          </div>
                          <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <BankStatusBadge
                            origin={row.origin}
                            stage={row.stage}
                            caseStatus={row.case_status}
                            evaluationOutcome={row.evaluation_outcome}
                            proposalState={row.proposal_state}
                            paymentState={row.payment_state}
                            providerReference={row.provider_reference}
                            showRef
                          />
                          <Status value={row.gst_status} />
                          <Money value={row.amount} />
                        </div>
                        {row.missing_details?.length ? (
                          <div className="text-xs muted">
                            Missing:{" "}
                            {row.missing_details
                              .slice(0, 3)
                              .map((m: any) => m.field.replaceAll("_", " "))
                              .join(", ")}
                            {row.missing_details.length > 3 ? ` (+${row.missing_details.length - 3} more)` : ""}
                          </div>
                        ) : (
                          <div className="text-xs" style={{ color: "var(--pass)" }}>
                            No missing details or tax issues.
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function ExpandedDiagnostics({ row }: { row: any }) {
  const dims: any[] = row.quality_report?.dimensions ?? [];
  const missing: any[] = row.missing_details ?? [];
  const gstChecks: any[] = row.gst_report?.checks ?? [];

  return (
    <div className="space-y-4 p-3">
      <div className="field-group space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="field-group-title">Payment &amp; Bank Progress</div>
          {row.provider_reference ? (
            <span className="mono text-xs muted">Bank Ref: {row.provider_reference}</span>
          ) : null}
        </div>
        <PaymentTracker
          input={{
            origin: row.origin,
            stage: row.stage,
            caseStatus: row.case_status,
            evaluationOutcome: row.evaluation_outcome,
            proposalState: row.proposal_state,
            paymentState: row.payment_state,
            providerReference: row.provider_reference,
          }}
        />
        {row.payment_reason ? (
          <p className="text-xs muted">Latest bank/payment note: {row.payment_reason}</p>
        ) : null}
        {row.payment_state === "ACCEPTED" ? (
          <div
            className="flex flex-wrap items-center gap-2 pt-2 border-t text-xs"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span className="live-dot" aria-hidden />
            <span className="muted">Waiting for the bank to approve this payment. This page updates as soon as it does.</span>
            <a href={`${API_URL}/bank`} target="_blank" rel="noreferrer" className="underline">
              Open bank portal &#8599;
            </a>
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="field-group">
          <div className="field-group-title">Score Breakdown ({row.quality_score}/100)</div>
          {dims.map((d) => (
            <div key={d.key} className="space-y-0.5 text-xs">
              <div className="flex justify-between">
                <span>{d.label}</span>
                <span className="mono">
                  {d.earned}/{d.max}
                </span>
              </div>
              <div className="h-1.5 w-full rounded" style={{ background: "var(--border)" }}>
                <div
                  className="h-1.5 rounded"
                  style={{
                    width: `${d.pct}%`,
                    background: d.pct >= 80 ? "var(--pass)" : d.pct >= 50 ? "var(--review)" : "var(--block)",
                  }}
                />
              </div>
            </div>
          ))}
          <div className="pt-2">
            <div className="text-xs font-semibold muted mb-1">Missing Info ({missing.length})</div>
            {missing.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--pass)" }}>
                All required details are present.
              </p>
            ) : (
              <ul className="space-y-1 text-xs">
                {missing.map((m, idx) => (
                  <li key={idx}>
                    <Status value={m.severity === "CRITICAL" ? "BLOCK" : m.severity === "HIGH" ? "REVIEW" : "WARNING"} />{" "}
                    <strong>{m.field.replaceAll("_", " ")}</strong> (-{m.points_lost} pts): {m.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="field-group">
          <div className="field-group-title">Tax &amp; GST Checks</div>
          <div className="text-xs space-y-1">
            <div>
              Seller GST: <span className="mono">{row.gst_report?.supplier_gstin ?? "Not provided"}</span>{" "}
              {row.gst_report?.supplier_state ? `(${row.gst_report.supplier_state})` : ""}
            </div>
            <div>
              Buyer GST: <span className="mono">{row.gst_report?.buyer_gstin ?? "Not provided"}</span>
            </div>
          </div>
          <ul className="space-y-1 text-xs">
            {gstChecks.map((c, idx) => (
              <li key={idx}>
                <Status value={c.status} /> <strong>{c.label}:</strong> {c.detail}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  hint,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number | string | undefined;
  hint?: string;
  tone?: "pass" | "review" | "block";
  active?: boolean;
  onClick?: () => void;
}) {
  const accentColor =
    tone === "pass"
      ? "var(--pass)"
      : tone === "review"
        ? "var(--review)"
        : tone === "block"
          ? "var(--block)"
          : undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      className="stat-card text-left w-full"
      style={
        active
          ? {
              borderColor: "var(--accent)",
              boxShadow: "0 0 0 2px var(--accent-subtle)",
            }
          : undefined
      }
    >
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value" style={accentColor ? { color: accentColor } : undefined}>
        {value ?? "\u2014"}
      </div>
      {hint ? <div className="text-xs muted mt-1">{hint}</div> : null}
    </button>
  );
}

export default function InvoiceStatusPage() {
  return (
    <Suspense fallback={<Loading />}>
      <InvoiceStatusInner />
    </Suspense>
  );
}

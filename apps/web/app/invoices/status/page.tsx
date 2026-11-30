"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe } from "@/components/Shell";
import { ErrorNote, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const STAGES = [
  "",
  "COLLECTED_AWAITING_ALLOWANCE",
  "UPDATED_AWAITING_ALLOWANCE",
  "EXTRACTING",
  "NEEDS_INFORMATION",
  "VERIFYING",
  "NEEDS_REVIEW",
  "BLOCKED",
  "AUTO_APPROVED",
  "PAYMENT_PROCESSING",
  "SETTLED",
  "REJECTED_AT_INTAKE",
  "CLOSED",
];

const TIERS = ["", "EXCELLENT", "GOOD", "FAIR", "POOR"];
const GST_STATES = ["", "VERIFIED", "WARNING", "FAILED", "INCOMPLETE"];

function InvoiceStatusInner() {
  const searchParams = useSearchParams();
  const me = useMe();
  const [stage, setStage] = useState(searchParams.get("stage") ?? "");
  const [qualityTier, setQualityTier] = useState(searchParams.get("quality_tier") ?? "");
  const [gstStatus, setGstStatus] = useState(searchParams.get("gst_status") ?? "");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "segregated">("table");
  const [expanded, setExpanded] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["invoices-status", stage, qualityTier, gstStatus, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (stage) params.set("stage", stage);
      if (qualityTier) params.set("quality_tier", qualityTier);
      if (gstStatus) params.set("gst_status", gstStatus);
      if (search.trim()) params.set("search", search.trim());
      return api<any>(`/v1/invoices/status?${params}`);
    },
    refetchInterval: 5000,
  });

  const data = query.data;
  const summary = data?.summary;
  const items: any[] = data?.items ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Invoice Status Board</h1>
          <p className="page-description mt-1">
            Organization-wide real-time invoice lifecycle visibility for all operators, users, managers, admins and auditors.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="stamp">
            Visible to: {me.data?.roles.join(", ").replaceAll("_", " ") ?? "All roles"}
          </span>
          <button
            className={`btn text-xs ${viewMode === "table" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setViewMode("table")}
          >
            Status Table
          </button>
          <button
            className={`btn text-xs ${viewMode === "segregated" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setViewMode("segregated")}
          >
            Quality-Segregated View
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MiniStat label="Total Invoices" value={summary?.total} />
        <MiniStat label="Auto-Approved / Settled" value={summary?.auto_approved_or_settled_count} />
        <MiniStat label="Blocked / Needs Review" value={summary?.blocked_or_review_count} />
        <MiniStat label="Awaiting Allowance (Intake DB)" value={summary?.pending_intake_count} />
        <MiniStat label="Avg Quality Score" value={summary ? `${summary.average_quality_score}/100` : undefined} />
      </div>

      <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs font-medium">
          Search invoice, vendor, GSTIN
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="e.g. SGM/2026 or 27AABCS..."
          />
        </label>
        <label className="text-xs font-medium">
          Lifecycle Stage
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {s ? s.replaceAll("_", " ") : "All stages"}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          Quality Tier
          <select value={qualityTier} onChange={(e) => setQualityTier(e.target.value)}>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {t || "All quality tiers"}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          GST / Tax Status
          <select value={gstStatus} onChange={(e) => setGstStatus(e.target.value)}>
            {GST_STATES.map((g) => (
              <option key={g} value={g}>
                {g || "All GST states"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ErrorNote error={query.error} />
      {query.isLoading ? <Loading /> : null}

      {!query.isLoading && viewMode === "table" ? (
        <div className="card overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Vendor &amp; GSTIN</th>
                <th>Amount</th>
                <th>Lifecycle Status</th>
                <th>Quality &amp; Missing</th>
                <th>GST Verification</th>
                <th>Origin</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => {
                const key = row.invoice_id ?? row.intake_id;
                const isOpen = expanded === key;
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="font-medium">
                        {row.case_id ? (
                          <Link href={`/cases/${row.case_id}`}>{row.invoice_number}</Link>
                        ) : (
                          <Link href="/intake">{row.invoice_number}</Link>
                        )}
                        <div className="muted text-xs">v{row.version} &middot; {row.source.toLowerCase()}</div>
                      </td>
                      <td>
                        <div>{row.vendor_name}</div>
                        <div className="mono muted text-xs">{row.vendor_gstin ?? "No GSTIN"}</div>
                      </td>
                      <td>
                        <Money value={row.amount} />
                      </td>
                      <td>
                        <Status value={row.stage} />
                        <div className="muted text-xs mt-0.5">{row.stage_label}</div>
                      </td>
                      <td>
                        <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                        <div className="muted text-xs mt-0.5">
                          {row.missing_count === 0
                            ? "Complete context"
                            : `${row.missing_count} missing item(s)`}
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
                      <td className="mono text-xs">
                        {row.origin === "SEPARATED_INTAKE_DB" ? "Separated Intake DB" : "Core Verified DB"}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            className="btn btn-secondary text-xs"
                            onClick={() => setExpanded(isOpen ? null : key)}
                          >
                            {isOpen ? "Hide" : "Inspect"}
                          </button>
                          {row.case_id ? (
                            <Link href={`/cases/${row.case_id}`} className="btn text-xs" style={{ textDecoration: "none" }}>
                              Case &rarr;
                            </Link>
                          ) : (
                            <Link href="/intake" className="btn btn-primary text-xs" style={{ textDecoration: "none" }}>
                              Allow &rarr;
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr>
                        <td colSpan={8} style={{ background: "var(--bg)" }}>
                          <ExpandedDiagnostics row={row} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted py-6 text-center">
                    No invoices match the current filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      {!query.isLoading && viewMode === "segregated" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {(["EXCELLENT", "GOOD", "FAIR", "POOR"] as const).map((tier) => {
            const bucket: any[] = data?.segregated?.[tier] ?? [];
            return (
              <Section
                key={tier}
                title={`${tier} Quality (${bucket.length})`}
                actions={<Status value={tier} />}
              >
                {bucket.length === 0 ? (
                  <p className="muted text-sm">No invoices in this tier.</p>
                ) : (
                  <ul className="space-y-2">
                    {bucket.map((row) => (
                      <li
                        key={row.invoice_id ?? row.intake_id}
                        className="rounded border p-3 space-y-1.5"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            {row.case_id ? (
                              <Link href={`/cases/${row.case_id}`} className="font-semibold text-sm">
                                {row.invoice_number}
                              </Link>
                            ) : (
                              <Link href="/intake" className="font-semibold text-sm">
                                {row.invoice_number}
                              </Link>
                            )}
                            <span className="muted text-xs ml-2">{row.vendor_name}</span>
                          </div>
                          <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Status value={row.stage} />
                          <Status value={row.gst_status} />
                          <Money value={row.amount} />
                          <span className="muted">Specificity: {row.specificity_level}</span>
                        </div>
                        {row.missing_details?.length ? (
                          <div className="text-xs muted">
                            Missing: {row.missing_details.slice(0, 3).map((m: any) => m.field).join(", ")}
                            {row.missing_details.length > 3 ? ` (+${row.missing_details.length - 3} more)` : ""}
                          </div>
                        ) : (
                          <div className="text-xs" style={{ color: "var(--pass)" }}>
                            No missing context or GST discrepancies.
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
    <div className="grid gap-4 p-3 lg:grid-cols-2">
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider muted">
          Quality &amp; Specificity Breakdown ({row.quality_score}/100 &middot; {row.specificity_level})
        </div>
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
          <div className="text-xs font-semibold uppercase tracking-wider muted mb-1">
            Missing / Deficient Details ({missing.length})
          </div>
          {missing.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--pass)" }}>
              All required &amp; contextual fields are complete.
            </p>
          ) : (
            <ul className="space-y-1 text-xs">
              {missing.map((m, idx) => (
                <li key={idx}>
                  <Status value={m.severity === "CRITICAL" ? "BLOCK" : m.severity === "HIGH" ? "REVIEW" : "WARNING"} />{" "}
                  <span className="mono">{m.field}</span> (-{m.points_lost} pts): {m.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider muted">
          GST &amp; Taxation Verification ({row.gst_regime?.replace("_", " ")})
        </div>
        <div className="text-xs space-y-1">
          <div>
            Supplier GSTIN: <span className="mono">{row.gst_report?.supplier_gstin ?? "—"}</span>{" "}
            {row.gst_report?.supplier_state ? `(${row.gst_report.supplier_state})` : ""}
          </div>
          <div>
            Buyer GSTIN: <span className="mono">{row.gst_report?.buyer_gstin ?? "—"}</span>{" "}
            {row.gst_report?.supply_type && row.gst_report.supply_type !== "UNKNOWN"
              ? `· ${row.gst_report.supply_type.replace("_", " ")}`
              : ""}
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
  );
}

function MiniStat({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value">{value ?? "\u2014"}</div>
    </div>
  );
}

export default function InvoiceStatusPage() {
  return (
    <Suspense fallback={<Loading />}>
      <InvoiceStatusInner />
    </Suspense>
  );
}

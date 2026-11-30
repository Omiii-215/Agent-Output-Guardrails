"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe } from "@/components/Shell";
import { ErrorNote, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function Overview() {
  const me = useMe();
  const canCase = me.data?.capabilities.includes("case.read") ?? false;

  const invStatus = useQuery({
    queryKey: ["invoices-status-overview"],
    queryFn: () => api<any>("/v1/invoices/status"),
    refetchInterval: 5000,
  });
  const recon = useQuery({
    queryKey: ["recon-summary"],
    queryFn: () => api<{ open_exceptions: number }>("/v1/reconciliation/summary"),
    enabled: canCase,
  });
  const controls = useQuery({
    queryKey: ["controls"],
    queryFn: () => api<{ halted: boolean; reason: string | null }>("/v1/actions/controls"),
    enabled: canCase,
  });

  const summary = invStatus.data?.summary;
  const items: any[] = invStatus.data?.items ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-description mt-1">
            Live organization-wide invoice status, quality &amp; GST verification, and automated processing (no human approvers).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/invoices/status" className="btn btn-primary text-xs" style={{ textDecoration: "none" }}>
            Open Invoice Status Board &rarr;
          </Link>
          <Link href="/intake" className="btn btn-secondary text-xs" style={{ textDecoration: "none" }}>
            Open Separated Intake DB
          </Link>
        </div>
      </div>

      {controls.data?.halted ? (
        <div role="alert" className="notice-banner notice-banner--warning">
          <strong>Emergency stop active</strong>
          <span>{controls.data.reason}. No new automated payment executions will be claimed.</span>
        </div>
      ) : null}

      <ErrorNote error={invStatus.error} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total Invoices" value={summary?.total} href="/invoices/status" />
        <Stat
          label="Auto-Approved / Settled"
          value={summary?.auto_approved_or_settled_count}
          href="/invoices/status"
        />
        <Stat
          label="Pending Intake Allowance"
          value={summary?.pending_intake_count}
          href="/intake"
        />
        <Stat
          label="Avg Quality Score"
          value={summary ? `${summary.average_quality_score}/100` : undefined}
          href="/invoices/quality"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Quality segregation (Tiers A–D)"
          actions={
            <Link href="/invoices/quality" className="text-xs underline">
              Inspect missing details &rarr;
            </Link>
          }
        >
          {invStatus.isLoading ? (
            <Loading />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["EXCELLENT", "GOOD", "FAIR", "POOR"] as const).map((tier) => (
                <Link
                  key={tier}
                  href={`/invoices/status?quality_tier=${tier}`}
                  className="rounded border p-3 transition-colors"
                  style={{ borderColor: "var(--border)", textDecoration: "none" }}
                >
                  <Status value={tier} />
                  <div className="mt-2 text-2xl font-bold tabular-nums">
                    {summary?.by_quality_tier?.[tier] ?? 0}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Section>

        <Section
          title="GST &amp; taxation compliance"
          actions={
            canCase && recon.data ? (
              <Link href="/reconciliation" className="text-xs underline">
                {recon.data.open_exceptions} recon exception(s)
              </Link>
            ) : null
          }
        >
          {invStatus.isLoading ? (
            <Loading />
          ) : (
            <div className="flex flex-wrap gap-3">
              {Object.entries(summary?.by_gst_status ?? {}).map(([gstState, n]) => (
                <Link
                  key={gstState}
                  href={`/invoices/status?gst_status=${gstState}`}
                  className="flex items-center gap-2 rounded border px-3 py-2"
                  style={{ borderColor: "var(--border)", textDecoration: "none" }}
                >
                  <Status value={gstState} />
                  <span className="tabular-nums text-sm font-semibold">{String(n)}</span>
                </Link>
              ))}
              {!Object.keys(summary?.by_gst_status ?? {}).length ? (
                <span className="muted text-sm">No invoices assessed yet.</span>
              ) : null}
            </div>
          )}
        </Section>
      </div>

      <Section
        title="Recent invoice status (all operators, users &amp; managers)"
        actions={
          <Link href="/invoices/status" className="text-xs underline">
            View all ({items.length}) &rarr;
          </Link>
        }
      >
        {invStatus.isLoading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Vendor</th>
                  <th>Amount</th>
                  <th>Lifecycle Stage</th>
                  <th>Quality</th>
                  <th>GST / Tax</th>
                  <th>Source DB</th>
                </tr>
              </thead>
              <tbody>
                {items.slice(0, 8).map((row) => (
                  <tr key={row.invoice_id ?? row.intake_id}>
                    <td className="font-medium">
                      {row.case_id ? (
                        <Link href={`/cases/${row.case_id}`}>{row.invoice_number}</Link>
                      ) : (
                        <Link href="/intake">{row.invoice_number}</Link>
                      )}
                    </td>
                    <td>{row.vendor_name}</td>
                    <td>
                      <Money value={row.amount} />
                    </td>
                    <td>
                      <Status value={row.stage} />
                    </td>
                    <td>
                      <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                    </td>
                    <td>
                      <Status value={row.gst_status} />
                    </td>
                    <td className="mono text-xs muted">
                      {row.origin === "SEPARATED_INTAKE_DB" ? "Intake DB" : "Core DB"}
                    </td>
                  </tr>
                ))}
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted py-6 text-center">
                      No invoices yet. Sync the Separated Intake DB or create a new invoice.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, value, href }: { label: string; value: number | string | undefined; href: string }) {
  return (
    <Link href={href} className="stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value">{value ?? "\u2014"}</div>
    </Link>
  );
}

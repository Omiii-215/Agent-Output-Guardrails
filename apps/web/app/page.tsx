"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import {
  canReadControls,
  formatRoles,
  groupedNavItems,
  hasAnyCap,
  hasCap,
  primaryWorkspaceFor,
} from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, FeatureCard, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function Overview() {
  const me = useMe();
  const caps = me.data?.capabilities;
  const canCase = hasCap(caps, "case.read");
  const canIntake = hasCap(caps, "intake.read");
  const canRecon = hasCap(caps, "reconciliation.read");
  const canControls = canReadControls(caps);
  const canAdmin = hasAnyCap(caps, ["member.manage", "operations.read", "action.halt"]);
  const primary = primaryWorkspaceFor(caps);
  const toolGroups = groupedNavItems(caps)
    .map((g) => ({ ...g, items: g.items.filter((i) => i.href !== "/") }))
    .filter((g) => g.items.length > 0);

  const invStatus = useQuery({
    queryKey: ["invoices-status-overview"],
    queryFn: () => api<any>("/v1/invoices/status"),
    refetchInterval: 5000,
  });
  const recon = useQuery({
    queryKey: ["recon-summary"],
    queryFn: () => api<{ open_exceptions: number }>("/v1/reconciliation/summary"),
    enabled: canRecon,
  });
  const controls = useQuery({
    queryKey: ["controls"],
    queryFn: () => api<{ halted: boolean; reason: string | null }>("/v1/actions/controls"),
    enabled: canControls,
  });

  const summary = invStatus.data?.summary;
  const items: any[] = invStatus.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Home</h1>
          <p className="page-description mt-1">
            Welcome, <strong>{me.data?.display_name ?? "Team Member"}</strong> ({formatRoles(me.data?.roles)}). Here is a simple snapshot of your invoices and the tools for your role.
          </p>
        </div>
        <Link href={primary.href} className="btn btn-primary text-xs" style={{ textDecoration: "none" }}>
          {primary.label} &rarr;
        </Link>
      </div>

      {controls.data?.halted ? (
        <div role="alert" className="notice-banner notice-banner--warning flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Payments are paused right now</strong> &mdash;{" "}
            <span>{controls.data.reason}. No automatic payments will go out until resumed.</span>
          </div>
          {canAdmin ? (
            <Link href="/admin" className="btn btn-secondary text-xs" style={{ textDecoration: "none" }}>
              Manage Pause &rarr;
            </Link>
          ) : null}
        </div>
      ) : null}

      <ErrorNote error={invStatus.error} />

      {/* 1. Key Numbers */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total Invoices" value={summary?.total} href="/invoices/status" />
        <Stat
          label="Approved or Paid"
          value={summary?.auto_approved_or_settled_count}
          href="/invoices/status"
        />
        {canIntake ? (
          <Stat
            label="Waiting in Inbox"
            value={summary?.pending_intake_count}
            href="/intake"
          />
        ) : (
          <Stat
            label="Needs Attention"
            value={summary?.blocked_or_review_count}
            href="/invoices/status?stage=BLOCKED"
          />
        )}
        <Stat
          label="Average Score"
          value={summary ? `${summary.average_quality_score}/100` : undefined}
          href="/invoices/quality"
        />
      </div>

      {/* 2. Role-Segregated Tools */}
      <Section
        step="Your Workspace"
        title="Tools Available for Your Role"
        subtitle="Only the features that match your role are shown here."
      >
        <div className="space-y-4">
          {toolGroups.map((group) => (
            <div key={group.group} className="space-y-2">
              <div className="field-group-title muted">{group.title}</div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((item) => {
                  const title = item.labelFor ? item.labelFor(caps ?? []) : item.label;
                  const desc = item.shortDescFor ? item.shortDescFor(caps ?? []) : item.shortDesc;
                  return (
                    <FeatureCard
                      key={item.href}
                      href={item.href}
                      tag={group.title}
                      title={title}
                      description={desc}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* 3. Quality & Tax Summary */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Quality Grades (A–D)"
          subtitle="How complete and accurate your invoices are."
          actions={
            <Link href="/invoices/quality" className="text-xs underline">
              See missing info &rarr;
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
          title="Tax Check Results"
          subtitle="Automatic checks on GST numbers and tax math."
          actions={
            canRecon && recon.data ? (
              <Link href="/reconciliation" className="text-xs underline">
                {recon.data.open_exceptions} unmatched bank item(s)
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
                <span className="muted text-sm">No invoices checked yet.</span>
              ) : null}
            </div>
          )}
        </Section>
      </div>

      {/* 4. Latest Invoices */}
      <Section
        title="Latest Invoices"
        subtitle="Most recently updated invoices across your company."
        actions={
          <Link href="/invoices/status" className="text-xs underline">
            See all ({items.length}) &rarr;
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
                  <th>Seller</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Tax Check</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>
                {items.slice(0, 8).map((row) => (
                  <tr key={row.invoice_id ?? row.intake_id}>
                    <td className="font-medium">
                      {row.case_id && canCase ? (
                        <Link href={`/cases/${row.case_id}`}>{row.invoice_number}</Link>
                      ) : !row.case_id && canIntake ? (
                        <Link href="/intake">{row.invoice_number}</Link>
                      ) : (
                        <span>{row.invoice_number}</span>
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
                    <td className="text-xs muted">
                      {row.origin === "SEPARATED_INTAKE_DB" ? "Incoming Inbox" : "Main Books"}
                    </td>
                  </tr>
                ))}
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted py-6 text-center">
                      No invoices yet.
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

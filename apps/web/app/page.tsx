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
import { ErrorNote, FeatureCard, Loading, Money, PaymentTracker, QualityBadge, Section, Status } from "@/components/ui";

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

      {/* 1. Live Payment & Bank Progress Pipeline */}
      <Section
        step="Live Progress"
        title="Where Your Invoices Stand (Inbox → Paid by Bank)"
        subtitle="Click any stage to see the invoices currently at that step."
        actions={
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="muted">
              Total: <strong>{summary?.total ?? "\u2014"}</strong>
            </span>
            <span className="muted">&middot;</span>
            <Link href="/invoices/quality" className="underline">
              Avg Score: <strong>{summary ? `${summary.average_quality_score}/100` : "\u2014"}</strong>
            </Link>
            {(summary?.bank_failed_count ?? 0) > 0 ? (
              <Link
                href="/invoices/status?stage=BANK_REJECTED"
                className="status-badge status-block"
                style={{ textDecoration: "none" }}
              >
                {summary.bank_failed_count} Bank Rejected
              </Link>
            ) : null}
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat
            label="1. Waiting in Inbox"
            value={summary?.pending_intake_count}
            hint="Not checked yet"
            href={canIntake ? "/intake" : "/invoices/status?stage=PENDING_INBOX"}
          />
          <Stat
            label="2. Auto-Approved"
            value={summary?.auto_approved_count}
            hint="Ready to send to bank"
            href="/invoices/status?stage=AUTO_APPROVED"
          />
          <Stat
            label="3. At Bank · Processing"
            value={summary?.in_bank_processing_count}
            hint="Sent · waiting bank reply"
            href="/invoices/status?stage=PAYMENT_PROCESSING"
            tone="review"
          />
          <Stat
            label="4. Paid by Bank"
            value={summary?.bank_settled_count}
            hint="Confirmed & settled"
            href="/invoices/status?stage=SETTLED"
            tone="pass"
          />
          <Stat
            label="5. Stopped / Rejected"
            value={summary?.blocked_or_review_count}
            hint={
              (summary?.bank_failed_count ?? 0) > 0
                ? `${summary.bank_failed_count} bank rejected`
                : "Needs fix or stopped"
            }
            href="/invoices/status?stage=NEEDS_ATTENTION"
            tone="block"
          />
        </div>
      </Section>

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
                  <th>Payment &amp; Bank Progress</th>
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

function Stat({
  label,
  value,
  hint,
  href,
  tone,
}: {
  label: string;
  value: number | string | undefined;
  hint?: string;
  href: string;
  tone?: "pass" | "review" | "block";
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
    <Link href={href} className="stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value" style={accentColor ? { color: accentColor } : undefined}>
        {value ?? "\u2014"}
      </div>
      {hint ? <div className="text-xs muted mt-1">{hint}</div> : null}
    </Link>
  );
}

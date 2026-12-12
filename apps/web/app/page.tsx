"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, uploadIntakeFile } from "@/lib/api";
import { canReadControls, canReceiveBills, hasCap } from "@/lib/access";
import { useLiveIntakeStream } from "@/lib/live-stream";
import { useMe } from "@/components/Shell";
import {
  ChannelBadge,
  LiveExtractionInspector,
  LivePulseBadge,
} from "@/components/LiveExtractionInspector";
import { ErrorNote, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

function stagePill(stage: string | null | undefined): { label: string; tone: string } {
  switch (stage) {
    case "COLLECTED_AWAITING_ALLOWANCE":
      return { label: "Waiting Review", tone: "status-review" };
    case "UPDATED_AWAITING_ALLOWANCE":
      return { label: "Updated · Review", tone: "status-review" };
    case "AUTO_APPROVED":
      return { label: "Approved", tone: "status-pass" };
    case "PAYMENT_PROCESSING":
      return { label: "Waiting for Bank", tone: "status-review" };
    case "SETTLED":
      return { label: "Approved by Bank", tone: "status-pass" };
    case "NEEDS_INFORMATION":
      return { label: "Missing Info", tone: "status-review" };
    case "NEEDS_REVIEW":
      return { label: "Needs Review", tone: "status-review" };
    case "BLOCKED":
    case "PAYMENT_FAILED":
    case "PAYMENT_REVERSED":
    case "REJECTED_AT_INTAKE":
      return { label: "Blocked", tone: "status-block" };
    default:
      return { label: (stage ?? "New").replaceAll("_", " "), tone: "status-neutral" };
  }
}

export default function LiveDashboard() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canCase = hasCap(caps, "case.read");
  const canIntake = hasCap(caps, "intake.read");
  const canReceive = canReceiveBills(caps);
  const canApprove = hasCap(caps, "intake.allow");
  const canControls = canReadControls(caps);
  const canAdmin = hasCap(caps, "member.manage");

  const [inspectedRow, setInspectedRow] = useState<any>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const stream = useLiveIntakeStream(canIntake);

  const invStatus = useQuery({
    queryKey: ["invoices-status-overview"],
    queryFn: () => api<any>("/v1/invoices/status"),
    refetchInterval: 3000,
  });

  const liveFeed = useQuery({
    queryKey: ["intake-live-feed"],
    queryFn: () => api<any>("/v1/intake/live-feed?limit=15"),
    enabled: canIntake,
    refetchInterval: 2500,
  });

  const controls = useQuery({
    queryKey: ["controls"],
    queryFn: () => api<{ halted: boolean; reason: string | null }>("/v1/actions/controls"),
    enabled: canControls,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
    qc.invalidateQueries({ queryKey: ["invoices-status"] });
    qc.invalidateQueries({ queryKey: ["intake-live-feed"] });
    qc.invalidateQueries({ queryKey: ["intake-overview"] });
  };

  const sources: any[] = liveFeed.data?.sources ?? [];
  const activeEmailBox = sources.find((s) => s.config?.email) ?? null;

  const uploadMut = useMutation({
    mutationFn: async (files: File[]) => {
      const results: any[] = [];
      for (const f of files) {
        results.push(await uploadIntakeFile<any>(f));
      }
      return results;
    },
    onSuccess: (results) => {
      const last = results[results.length - 1]?.record;
      if (last) setInspectedRow(last);
      setNotice(
        results.length === 1 && last
          ? `Extracted ${last.invoice_number ?? last.raw_filename} — Score ${last.preliminary_quality_score}/100 · Tax ${last.preliminary_gst_status}`
          : `Extracted ${results.length} PDF files live onto your Dashboard.`,
      );
      refreshAll();
    },
  });

  const samplePdfMut = useMutation({
    mutationFn: async () => {
      const resp = await fetch("/samples/Apex-Precision-Invoice-2026-777.pdf");
      if (!resp.ok) throw new Error("Could not load sample PDF");
      const blob = await resp.blob();
      const file = new File([blob], "Apex-Precision-Invoice-2026-777.pdf", {
        type: "application/pdf",
      });
      return uploadIntakeFile<any>(file);
    },
    onSuccess: (res) => {
      const rec = res.record;
      setInspectedRow(rec);
      setNotice(
        `Extracted ${rec.invoice_number ?? rec.raw_filename} — Score ${rec.preliminary_quality_score}/100 · Tax ${rec.preliminary_gst_status}`,
      );
      refreshAll();
    },
  });

  const summary = invStatus.data?.summary;
  const items: any[] = invStatus.data?.items ?? [];
  const latestRecords: any[] = liveFeed.data?.latest_records ?? [];

  const copyAddr = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1600);
    } catch {
      /* ignore */
    }
  };

  const openInspectorById = (recordId: string | null) => {
    if (!recordId) return;
    const hit =
      latestRecords.find((r) => r.id === recordId) ?? items.find((i) => i.intake_id === recordId);
    if (hit) setInspectedRow(hit);
  };

  return (
    <div className="space-y-5">
      {/* Clean Single-Row Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">Dashboard</h1>
          {canIntake ? (
            <LivePulseBadge
              connected={stream.connected}
              label={
                liveFeed.data?.auto_poll_enabled
                  ? `LIVE · ${liveFeed.data.auto_poll_seconds}s`
                  : "LIVE"
              }
            />
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canReceive ? (
            <>
              <input
                id="dashboard-pdf-upload"
                ref={fileRef}
                type="file"
                multiple
                accept=".pdf,.txt,.eml,.json,.csv"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) uploadMut.mutate(files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="btn btn-primary text-xs"
                disabled={uploadMut.isPending || samplePdfMut.isPending}
                onClick={() => fileRef.current?.click()}
              >
                {uploadMut.isPending ? "Extracting PDF\u2026" : "Upload PDF"}
              </button>
              <button
                type="button"
                className="btn btn-secondary text-xs"
                disabled={uploadMut.isPending || samplePdfMut.isPending}
                onClick={() => samplePdfMut.mutate()}
              >
                {samplePdfMut.isPending ? "Uploading PDF\u2026" : "Try Sample PDF"}
              </button>
            </>
          ) : null}

        </div>
      </div>

      {/* Transient Notices */}
      {stream.lastEvent ? (
        <div
          className="notice-banner flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: "var(--pass)", background: "var(--pass-bg)", color: "var(--pass)" }}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="live-dot" aria-hidden />
            <strong>{stream.lastEvent.title}</strong>
            <span style={{ color: "var(--text)" }}>{stream.lastEvent.summary}</span>
          </div>
          {stream.lastEvent.record_id ? (
            <button
              type="button"
              className="btn btn-secondary text-xs"
              onClick={() => openInspectorById(stream.lastEvent!.record_id)}
            >
              View
            </button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div className="notice-banner notice-banner--info flex items-center justify-between gap-2 text-xs">
          <span>{notice}</span>
          <button className="underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {controls.data?.halted ? (
        <div
          role="alert"
          className="notice-banner notice-banner--warning flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span>
            <strong>Payments paused:</strong> {controls.data.reason}
          </span>
          {canAdmin ? (
            <Link href="/admin" className="btn btn-secondary text-xs" style={{ textDecoration: "none" }}>
              Resume
            </Link>
          ) : null}
        </div>
      ) : null}

      <ErrorNote
        error={
          invStatus.error ??
          uploadMut.error ??
          samplePdfMut.error ??
          null
        }
      />

      {/* 4 Clean KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Billed"
          value={summary?.total_value?.formatted ?? "\u2014"}
          sub={`${summary?.total ?? 0} bills · Avg ${summary?.average_quality_score ?? 0}/100`}
          href="/invoices/status"
        />
        <KpiCard
          label="Waiting Approval"
          value={String(summary?.pending_intake_count ?? 0)}
          sub={summary?.pending_inbox_value?.formatted ?? "Waiting for the manager"}
          href={canApprove ? "/approvals" : canReceive ? "/intake" : "/invoices/status?stage=PENDING_INBOX"}
        />
        <KpiCard
          label="Approved by Bank"
          value={summary?.settled_value?.formatted ?? "\u2014"}
          sub={`${summary?.bank_settled_count ?? 0} paid · ${summary?.in_bank_processing_count ?? 0} waiting for bank`}
          href="/invoices/status?stage=SETTLED"
          tone="pass"
        />
        <KpiCard
          label="Needs Fix / Blocked"
          value={String(summary?.blocked_or_review_count ?? 0)}
          sub={summary?.blocked_risk_value?.formatted ?? "GST or rule issues"}
          href="/invoices/status?stage=NEEDS_ATTENTION"
          tone="block"
        />
      </div>

      {/* Where bills arrive */}
      {canIntake ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
          {activeEmailBox ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="live-dot" aria-hidden />
              <span className="muted">Bills arrive at:</span>
              <span className="mono font-semibold" style={{ color: "var(--text)" }}>
                {activeEmailBox.config?.email}
              </span>
              <button type="button" className="underline muted" onClick={() => copyAddr(activeEmailBox.config?.email ?? "")}>
                {copiedEmail ? "Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <span className="muted">No email inbox connected yet.</span>
          )}
          {canReceive ? (
            <Link href="/intake" className="underline">
              {activeEmailBox ? "Open Inbox" : "Set up in Inbox"} &rarr;
            </Link>
          ) : canApprove ? (
            <Link href="/approvals" className="underline">
              Open Approvals &rarr;
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Inline Clean Breakdown when a PDF is uploaded or View is clicked */}
      {inspectedRow ? (
        <LiveExtractionInspector
          record={inspectedRow}
          canApprove={false}
          canCase={canCase}
          onClose={() => setInspectedRow(null)}
        />
      ) : null}

      {/* Clean Invoices Table */}
      <Section
        title={`Recent bills (${items.length})`}
        actions={
          canIntake ? (
            <Link href="/invoices/status" className="text-xs underline">
              All bills &rarr;
            </Link>
          ) : null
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
                  <th>Status</th>
                  <th>Score &amp; Tax</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.slice(0, 12).map((row) => {
                  const key = row.invoice_id ?? row.intake_id;
                  const flashed = !!(row.intake_id && stream.flashedIds[row.intake_id]);
                  const hasTrace = !!(
                    row.extraction_trace && Object.keys(row.extraction_trace).length > 0
                  );
                  const pill = stagePill(row.stage);
                  return (
                    <tr key={key} className={flashed ? "live-row-flash" : undefined}>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">{row.invoice_number}</span>
                          {(row.version ?? 1) > 1 ? (
                            <span className="step-pill">v{row.version}</span>
                          ) : null}
                        </div>
                        <div className="mt-1">
                          <ChannelBadge channel={row.source_channel} compact />
                        </div>
                      </td>
                      <td>{row.vendor_name}</td>
                      <td className="font-medium">
                        <Money value={row.amount} />
                      </td>
                      <td>
                        <span className={`status-badge ${pill.tone}`}>{pill.label}</span>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <QualityBadge score={row.quality_score} tier={row.quality_tier} />
                          <Status value={row.gst_status} />
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          {hasTrace ? (
                            <button
                              type="button"
                              className="btn btn-secondary text-xs"
                              style={{ padding: "0.22rem 0.55rem", fontSize: "0.72rem" }}
                              onClick={() => {
                                const full = row.intake_id
                                  ? latestRecords.find((r) => r.id === row.intake_id)
                                  : null;
                                setInspectedRow(full ?? row);
                              }}
                            >
                              View
                            </button>
                          ) : null}
                          {row.case_id && canCase ? (
                            <Link
                              href={`/cases/${row.case_id}`}
                              className="btn btn-secondary text-xs"
                              style={{
                                padding: "0.22rem 0.55rem",
                                fontSize: "0.72rem",
                                textDecoration: "none",
                              }}
                            >
                              Open
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="muted py-8 text-center">
                      No bills yet.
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

function KpiCard({
  label,
  value,
  sub,
  href,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  href: string;
  tone?: "pass" | "block";
}) {
  const color =
    tone === "pass" ? "var(--pass)" : tone === "block" ? "var(--block)" : undefined;
  return (
    <Link href={href} className="kpi-card" style={{ textDecoration: "none" }}>
      <div className="stat-card-label">{label}</div>
      <div className="kpi-card-value" style={color ? { color } : undefined}>
        {value}
      </div>
      <div className="text-xs muted">{sub}</div>
    </Link>
  );
}

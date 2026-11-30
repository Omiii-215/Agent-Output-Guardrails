"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe } from "@/components/Shell";
import { ErrorNote, Loading, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function IntakePage() {
  const qc = useQueryClient();
  const me = useMe();
  const canManage = me.data?.capabilities.includes("intake.manage") ?? false;
  const canAllow = me.data?.capabilities.includes("intake.allow") ?? false;

  const [selected, setSelected] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [showPush, setShowPush] = useState(false);
  const [pushForm, setPushForm] = useState({
    external_id: "ERP-INV-2026-881",
    vendor_name: "Shree Ganesh Metals Pvt Ltd",
    vendor_gstin: "27AABCS1429B1ZU",
    vendor_account_number: "501100223344",
    vendor_ifsc: "HDFC0001234",
    buyer_gstin: "27AAACA1234E1ZC",
    place_of_supply: "27-Maharashtra",
    invoice_number: "SGM/2026/0881",
    invoice_date: "2026-11-29",
    due_date: "2026-12-29",
    currency: "INR",
    subtotal: "10000.00",
    cgst: "900.00",
    sgst: "900.00",
    igst: "0.00",
    tax: "1800.00",
    total: "11800.00",
    po_number: "PO-2026-881",
    line_desc: "CNC machined flange couplings 4-inch",
    line_hsn: "730791",
    line_qty: "10",
    line_price: "1000.00",
    line_tax: "0.18",
  });
  const [lastResult, setLastResult] = useState<string | null>(null);

  const overview = useQuery({
    queryKey: ["intake-overview"],
    queryFn: () => api<any>("/v1/intake/overview"),
    refetchInterval: 4000,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["intake-overview"] });
    qc.invalidateQueries({ queryKey: ["invoices-status"] });
    qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
    qc.invalidateQueries({ queryKey: ["quality-segregation"] });
  };

  const syncMut = useMutation({
    mutationFn: (sourceId: string) => api<any>(`/v1/intake/sources/${sourceId}/sync`, { method: "POST" }),
    onSuccess: (run) => {
      setLastResult(
        `Collection run completed: ${run.new_count} new, ${run.updated_count} updated, ${run.skipped_count} unchanged in separated Intake DB.`
      );
      refresh();
    },
  });

  const allowMut = useMutation({
    mutationFn: (recordId: string) =>
      api<any>(`/v1/intake/invoices/${recordId}/allow`, {
        method: "POST",
        json: { note: "Allowed via Intake Console for automated verification & processing" },
      }),
    onSuccess: (res) => {
      setLastResult(
        `Allowed & processed ${res.intake.invoice_number}: Quality ${res.processing.quality_score}/100 (${res.processing.quality_tier}), GST ${res.processing.gst_status}, Outcome ${res.processing.evaluation_outcome ?? res.processing.case_status}, Payment ${res.processing.intent_state ?? res.processing.proposal_state ?? "held"}.`
      );
      setSelected((prev) => prev.filter((id) => id !== res.intake.id));
      refresh();
    },
  });

  const allowBatchMut = useMutation({
    mutationFn: (recordIds: string[]) =>
      api<any>("/v1/intake/invoices/allow-batch", {
        method: "POST",
        json: { record_ids: recordIds, note: "Batch allowed for automated verification & processing" },
      }),
    onSuccess: (res) => {
      setLastResult(
        `Batch allowed ${res.processed.length} invoice(s) into automated verification & processing (${res.errors.length} error(s)).`
      );
      setSelected([]);
      refresh();
    },
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api(`/v1/intake/invoices/${id}/reject`, { method: "POST", json: { reason } }),
    onSuccess: () => {
      setLastResult("Collected invoice rejected at intake gate (never entered core database).");
      refresh();
    },
  });

  const pushMut = useMutation({
    mutationFn: () =>
      api<any>("/v1/intake/collect", {
        method: "POST",
        json: {
          external_id: pushForm.external_id,
          vendor_name: pushForm.vendor_name,
          vendor_gstin: pushForm.vendor_gstin || null,
          vendor_account_number: pushForm.vendor_account_number || null,
          vendor_ifsc: pushForm.vendor_ifsc || null,
          buyer_gstin: pushForm.buyer_gstin || null,
          place_of_supply: pushForm.place_of_supply || null,
          invoice_number: pushForm.invoice_number || null,
          invoice_date: pushForm.invoice_date || null,
          due_date: pushForm.due_date || null,
          currency: pushForm.currency,
          subtotal: pushForm.subtotal || null,
          cgst: pushForm.cgst || null,
          sgst: pushForm.sgst || null,
          igst: pushForm.igst || null,
          tax: pushForm.tax || null,
          total: pushForm.total || null,
          po_number: pushForm.po_number || null,
          lines: [
            {
              description: pushForm.line_desc,
              hsn_sac: pushForm.line_hsn || null,
              quantity: pushForm.line_qty,
              unit_price: pushForm.line_price,
              tax_rate: pushForm.line_tax,
            },
          ],
        },
      }),
    onSuccess: (res) => {
      setLastResult(
        `Webhook collector ${res.action} invoice '${res.record.invoice_number ?? res.record.external_id}' in separated Intake DB (updates: ${res.record.update_count}).`
      );
      refresh();
    },
  });

  const data = overview.data;
  const items: any[] = (data?.items ?? []).filter((r: any) => !statusFilter || r.status === statusFilter);
  const allowableIds = items
    .filter((r) => ["COLLECTED", "UPDATED", "FAILED"].includes(r.status))
    .map((r) => r.id);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Automated Invoice Intake Database</h1>
          <p className="page-description mt-1">
            Automatically collects and updates incoming invoices in a physically separated database. Invoices stay isolated until allowed, then run through full Quality, GST, Policy verification and automated payment processing.
          </p>
        </div>
        {canManage ? (
          <button className="btn btn-secondary text-xs" onClick={() => setShowPush(!showPush)}>
            {showPush ? "Close API Push Form" : "+ Push / Update Invoice via Webhook"}
          </button>
        ) : null}
      </div>

      {data?.database ? (
        <div className="notice-banner notice-banner--info flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Physically Separated Database Active</strong> &mdash; Intake staging DB:{" "}
            <span className="mono">{data.database.location}</span> &middot; Core ledger DB:{" "}
            <span className="mono">{data.database.main_database}</span>
          </div>
          <span className="stamp">Isolated until allowed</span>
        </div>
      ) : null}

      {lastResult ? (
        <div className="notice-banner notice-banner--info">
          <strong>Update:</strong> <span>{lastResult}</span>
        </div>
      ) : null}

      <ErrorNote error={overview.error ?? syncMut.error ?? allowMut.error ?? allowBatchMut.error ?? rejectMut.error ?? pushMut.error} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatBox label="Collected Total" value={data?.summary?.total} />
        <StatBox label="Awaiting Allowance" value={data?.summary?.pending_allowance} />
        <StatBox label="Auto-Updated Records" value={data?.summary?.updated_records} />
        <StatBox label="Allowed &amp; Processed" value={data?.summary?.verified_processed} />
        <StatBox label="Rejected at Gate" value={data?.summary?.rejected} />
      </div>

      {showPush && canManage ? (
        <Section title="Collect or update an invoice in the Separated Intake DB (same external_id triggers an automatic update)">
          <form
            className="grid gap-3 sm:grid-cols-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              pushMut.mutate();
            }}
          >
            {(
              [
                ["external_id", "External ID (dedupe/update key)"],
                ["vendor_name", "Vendor Name"],
                ["vendor_gstin", "Vendor GSTIN"],
                ["vendor_account_number", "Vendor Bank Account"],
                ["vendor_ifsc", "IFSC / BIC"],
                ["buyer_gstin", "Buyer GSTIN"],
                ["place_of_supply", "Place of Supply"],
                ["invoice_number", "Invoice Number"],
                ["invoice_date", "Invoice Date"],
                ["due_date", "Due Date"],
                ["po_number", "PO Number"],
                ["subtotal", "Subtotal"],
                ["cgst", "CGST"],
                ["sgst", "SGST"],
                ["igst", "IGST"],
                ["tax", "Total Tax"],
                ["total", "Grand Total"],
                ["line_desc", "Line Description"],
                ["line_hsn", "HSN / SAC"],
                ["line_qty", "Qty"],
                ["line_price", "Unit Price"],
                ["line_tax", "Tax Rate (0.18)"],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  value={(pushForm as any)[k]}
                  onChange={(e) => setPushForm({ ...pushForm, [k]: e.target.value })}
                />
              </label>
            ))}
            <div className="sm:col-span-3 flex gap-2 pt-2">
              <button className="btn btn-primary" disabled={pushMut.isPending}>
                {pushMut.isPending ? "Collecting\u2026" : "Collect / Update in Separated Intake DB"}
              </button>
            </div>
          </form>
        </Section>
      ) : null}

      <Section title="Automated Collection Sources">
        {overview.isLoading ? (
          <Loading />
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {(data?.sources ?? []).map((src: any) => (
              <div key={src.id} className="rounded border p-3 space-y-2" style={{ borderColor: "var(--border)" }}>
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">{src.name}</strong>
                  <Status value={src.enabled ? "PASS" : "BLOCK"} />
                </div>
                <div className="mono text-xs muted">
                  {src.source_type} &middot; poll every {src.poll_interval_seconds}s
                </div>
                {src.config?.folder ? (
                  <div className="mono text-xs muted">Folder: {src.config.folder}</div>
                ) : null}
                <div className="text-xs muted">
                  Collected: {src.collected_count} &middot; Last sync:{" "}
                  {src.last_collected_at ? new Date(src.last_collected_at).toLocaleTimeString() : "Never"}
                </div>
                {canManage && src.source_type !== "API_WEBHOOK" ? (
                  <button
                    className="btn btn-primary text-xs w-full"
                    disabled={syncMut.isPending}
                    onClick={() => syncMut.mutate(src.id)}
                  >
                    {syncMut.isPending ? "Collecting\u2026" : "Sync / Collect & Update Now"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Staged Invoices in Separated Intake DB"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter intake status"
              className="text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="COLLECTED">Collected (Pending Allowance)</option>
              <option value="UPDATED">Updated (Pending Allowance)</option>
              <option value="VERIFIED_PROCESSED">Allowed &amp; Processed</option>
              <option value="REJECTED">Rejected</option>
              <option value="FAILED">Failed</option>
            </select>
            {canAllow && allowableIds.length > 0 ? (
              <button
                className="btn btn-primary text-xs"
                disabled={allowBatchMut.isPending}
                onClick={() => allowBatchMut.mutate(selected.length ? selected : allowableIds)}
              >
                {allowBatchMut.isPending
                  ? "Verifying & Processing\u2026"
                  : selected.length
                  ? `Allow & Process Selected (${selected.length})`
                  : `Allow & Process All Pending (${allowableIds.length})`}
              </button>
            ) : null}
          </div>
        }
      >
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                {canAllow ? <th scope="col">Sel</th> : null}
                <th>Invoice &amp; External ID</th>
                <th>Vendor &amp; GSTIN</th>
                <th>Total</th>
                <th>Intake Status</th>
                <th>Pre-Screen Quality</th>
                <th>Pre-Screen GST</th>
                <th>Core Verification / Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((rec) => {
                const canAllowRow = canAllow && ["COLLECTED", "UPDATED", "FAILED"].includes(rec.status);
                return (
                  <tr key={rec.id}>
                    {canAllow ? (
                      <td>
                        <input
                          type="checkbox"
                          disabled={!canAllowRow}
                          checked={selected.includes(rec.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, rec.id] : selected.filter((x) => x !== rec.id)
                            )
                          }
                          style={{ width: "auto" }}
                        />
                      </td>
                    ) : null}
                    <td>
                      <div className="font-medium">{rec.invoice_number ?? "—"}</div>
                      <div className="mono text-xs muted">
                        {rec.external_id}
                        {rec.update_count > 0 ? ` · updated x${rec.update_count}` : ""}
                      </div>
                    </td>
                    <td>
                      <div>{rec.vendor_name}</div>
                      <div className="mono text-xs muted">{rec.vendor_gstin ?? "No GSTIN"}</div>
                    </td>
                    <td className="tabular-nums">
                      {rec.currency} {rec.total ?? "—"}
                    </td>
                    <td>
                      <Status value={rec.status} />
                      {rec.main_processing_status ? (
                        <div className="mono text-xs muted mt-0.5">{rec.main_processing_status}</div>
                      ) : null}
                    </td>
                    <td>
                      <QualityBadge
                        score={rec.preliminary_quality_score}
                        tier={rec.preliminary_quality_tier}
                      />
                      <div className="muted text-xs mt-0.5">
                        {rec.preliminary_missing_count} missing item(s)
                      </div>
                    </td>
                    <td>
                      <Status value={rec.preliminary_gst_status} />
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {canAllowRow ? (
                          <>
                            <button
                              className="btn btn-primary text-xs"
                              disabled={allowMut.isPending}
                              onClick={() => allowMut.mutate(rec.id)}
                            >
                              Allow &amp; Verify
                            </button>
                            <button
                              className="btn btn-secondary text-xs"
                              disabled={rejectMut.isPending}
                              onClick={() => {
                                const reason = window.prompt("Reason for rejecting at intake gate", "Duplicate or out-of-scope invoice");
                                if (reason) rejectMut.mutate({ id: rec.id, reason });
                              }}
                            >
                              Reject
                            </button>
                          </>
                        ) : null}
                        {rec.main_case_id ? (
                          <Link href={`/cases/${rec.main_case_id}`} className="btn text-xs" style={{ textDecoration: "none" }}>
                            Open Case &rarr;
                          </Link>
                        ) : null}
                        {rec.last_error ? (
                          <span className="text-xs" style={{ color: "var(--block)" }}>{rec.last_error}</span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {items.length === 0 ? (
                <tr>
                  <td colSpan={canAllow ? 8 : 7} className="muted py-6 text-center">
                    No invoices in the separated intake database yet. Click &ldquo;Sync / Collect &amp; Update Now&rdquo; above or drop a PDF/JSON invoice into the Watch Folder.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Section>

      {(data?.recent_runs ?? []).length > 0 ? (
        <Section title="Recent Collection Runs (Separated Intake DB Audit)">
          <div className="table-wrap">
            <table className="text-xs">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th>New</th>
                  <th>Updated</th>
                  <th>Unchanged</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_runs.slice(0, 10).map((run: any) => (
                  <tr key={run.id}>
                    <td>{new Date(run.started_at).toLocaleString()}</td>
                    <td className="mono">{run.trigger}</td>
                    <td><Status value={run.status === "COMPLETED" ? "PASS" : "FAILED"} /></td>
                    <td className="tabular-nums">{run.new_count}</td>
                    <td className="tabular-nums">{run.updated_count}</td>
                    <td className="tabular-nums">{run.skipped_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value">{value ?? "\u2014"}</div>
    </div>
  );
}

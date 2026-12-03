"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, FieldGroup, Loading, plainLabel, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SOURCE_TYPE_LABELS: Record<string, { label: string; help: string }> = {
  WATCH_FOLDER: {
    label: "Folder Watcher",
    help: "Checks your local inbox folder for new PDF, text, or JSON invoices.",
  },
  VENDOR_PORTAL: {
    label: "Vendor Feed",
    help: "Pulls new and updated bills from the connected vendor feed.",
  },
  API_WEBHOOK: {
    label: "Live API Webhook",
    help: "Receives bills pushed directly to POST /v1/intake/collect.",
  },
  EMAIL_INBOX: {
    label: "Email Feed",
    help: "Collects invoices sent to the connected billing inbox.",
  },
  ERP_FEED: {
    label: "ERP Feed",
    help: "Syncs bills from an external accounting system.",
  },
};

export default function IntakePage() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canManage = hasCap(caps, "intake.manage");
  const canAllow = hasCap(caps, "intake.allow");
  const canCase = hasCap(caps, "case.read");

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
        `Sync finished: ${run.new_count} new, ${run.updated_count} updated, ${run.skipped_count} unchanged.`,
      );
      refresh();
    },
  });

  const allowMut = useMutation({
    mutationFn: (recordId: string) =>
      api<any>(`/v1/intake/invoices/${recordId}/allow`, {
        method: "POST",
        json: { note: "Approved from Incoming Inbox" },
      }),
    onSuccess: (res) => {
      setLastResult(
        `Approved ${res.intake.invoice_number}: Score ${res.processing.quality_score}/100, Tax ${plainLabel(res.processing.gst_status)}, Result ${plainLabel(res.processing.evaluation_outcome ?? res.processing.case_status)}.`,
      );
      setSelected((prev) => prev.filter((id) => id !== res.intake.id));
      refresh();
    },
  });

  const allowBatchMut = useMutation({
    mutationFn: (recordIds: string[]) =>
      api<any>("/v1/intake/invoices/allow-batch", {
        method: "POST",
        json: { record_ids: recordIds, note: "Batch approved from Incoming Inbox" },
      }),
    onSuccess: (res) => {
      setLastResult(
        `Approved ${res.processed.length} invoice(s) into full checks (${res.errors.length} issue(s)).`,
      );
      setSelected([]);
      refresh();
    },
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api(`/v1/intake/invoices/${id}/reject`, { method: "POST", json: { reason } }),
    onSuccess: () => {
      setLastResult("Invoice rejected in inbox — it will never enter your main books.");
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
        `Saved (${res.action}) invoice "${res.record.invoice_number ?? res.record.external_id}" in the Incoming Inbox.`,
      );
      setShowPush(false);
      refresh();
    },
  });

  const field = (key: keyof typeof pushForm, label: string, placeholder = "") => (
    <label key={key} className="text-xs font-medium space-y-1">
      <span>{label}</span>
      <input
        value={pushForm[key]}
        placeholder={placeholder}
        onChange={(e) => setPushForm({ ...pushForm, [key]: e.target.value })}
      />
    </label>
  );

  const data = overview.data;
  const items: any[] = (data?.items ?? []).filter((r: any) => !statusFilter || r.status === statusFilter);
  const allowableIds = items
    .filter((r) => ["COLLECTED", "UPDATED", "FAILED"].includes(r.status))
    .map((r) => r.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Incoming Inbox</h1>
          <p className="page-description mt-1">
            New and updated invoices wait here in a separate holding area first. Nothing enters your main books until approved.
          </p>
        </div>
        {canManage ? (
          <button className="btn btn-secondary text-xs" onClick={() => setShowPush(!showPush)}>
            {showPush ? "Close Form" : "+ Send / Update via API"}
          </button>
        ) : null}
      </div>

      {!canManage && !canAllow ? (
        <div className="notice-banner notice-banner--warning">
          <strong>View-Only Inbox</strong> &mdash;{" "}
          <span>You can inspect waiting invoices and their early scores, but only Finance Operators and Managers can sync or approve them.</span>
        </div>
      ) : null}

      {lastResult ? (
        <div className="notice-banner notice-banner--info">
          <strong>Done:</strong> <span>{lastResult}</span>
        </div>
      ) : null}

      <ErrorNote error={overview.error ?? syncMut.error ?? allowMut.error ?? allowBatchMut.error ?? rejectMut.error ?? pushMut.error} />

      {/* Summary Numbers */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatBox label="Total Received" value={data?.summary?.total} />
        <StatBox label="Waiting to Approve" value={data?.summary?.pending_allowance} />
        <StatBox label="Auto-Updated" value={data?.summary?.updated_records} />
        <StatBox label="Checked & Moved" value={data?.summary?.verified_processed} />
        <StatBox label="Rejected" value={data?.summary?.rejected} />
      </div>

      {/* Collapsible Structured API Form */}
      {showPush && canManage ? (
        <Section
          step="API Input"
          title="Send or Update an Invoice"
          subtitle="Use the same Tracking ID to update an invoice that is already in the inbox."
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              pushMut.mutate();
            }}
          >
            <FieldGroup title="1. Seller & Bank" hint="Who sent the bill and where to pay">
              <div className="grid gap-3 sm:grid-cols-3">
                {field("vendor_name", "Seller Name")}
                {field("vendor_gstin", "Seller GST Number")}
                {field("vendor_account_number", "Bank Account Number")}
                {field("vendor_ifsc", "Bank IFSC Code")}
                {field("buyer_gstin", "Your GST Number")}
                {field("place_of_supply", "State / Place of Supply")}
              </div>
            </FieldGroup>

            <FieldGroup title="2. Invoice Details" hint="Basic bill numbers and dates">
              <div className="grid gap-3 sm:grid-cols-3">
                {field("external_id", "Tracking ID (matches updates)")}
                {field("invoice_number", "Invoice Number")}
                {field("po_number", "Order Number (PO)")}
                {field("invoice_date", "Invoice Date (YYYY-MM-DD)")}
                {field("due_date", "Due Date (YYYY-MM-DD)")}
                {field("currency", "Currency", "INR")}
              </div>
            </FieldGroup>

            <FieldGroup title="3. Amounts & Tax" hint="Before tax, tax split, and final total">
              <div className="grid gap-3 sm:grid-cols-3">
                {field("subtotal", "Amount Before Tax")}
                {field("cgst", "CGST (same state)")}
                {field("sgst", "SGST (same state)")}
                {field("igst", "IGST (other state)")}
                {field("tax", "Total Tax")}
                {field("total", "Final Total")}
              </div>
            </FieldGroup>

            <FieldGroup title="4. Item Details" hint="What was purchased">
              <div className="grid gap-3 sm:grid-cols-5">
                {field("line_desc", "Item Description")}
                {field("line_hsn", "HSN / SAC Code")}
                {field("line_qty", "Quantity")}
                {field("line_price", "Unit Price")}
                {field("line_tax", "Tax Rate (0.18 = 18%)")}
              </div>
            </FieldGroup>

            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={pushMut.isPending}>
                {pushMut.isPending ? "Saving\u2026" : "Save to Incoming Inbox"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowPush(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Section>
      ) : null}

      {/* Step 1: Connected Sources */}
      <Section
        step="Step 1"
        title="Connected Invoice Sources"
        subtitle="Where new invoices come from. Click Check Now to pull the latest updates."
      >
        {overview.isLoading ? (
          <Loading />
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {(data?.sources ?? []).map((src: any) => {
              const info = SOURCE_TYPE_LABELS[src.source_type] ?? {
                label: src.source_type,
                help: "Connected invoice source.",
              };
              return (
                <div key={src.id} className="field-group justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-sm">{src.name}</strong>
                      <Status value={src.enabled ? "ACTIVE" : "BLOCK"} />
                    </div>
                    <div className="text-xs text-secondary">{info.help}</div>
                    <div className="text-xs muted">
                      {info.label} &middot; {src.collected_count} collected &middot; Last checked:{" "}
                      {src.last_collected_at ? new Date(src.last_collected_at).toLocaleTimeString() : "Never"}
                    </div>
                  </div>
                  {canManage && src.source_type !== "API_WEBHOOK" ? (
                    <button
                      className="btn btn-primary text-xs w-full"
                      disabled={syncMut.isPending}
                      onClick={() => syncMut.mutate(src.id)}
                    >
                      {syncMut.isPending ? "Checking\u2026" : "Check for New Invoices"}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* Step 2: Waiting Invoices */}
      <Section
        step="Step 2"
        title="Invoices in the Holding Inbox"
        subtitle="Check the early score and tax check, then approve good bills to move them into your main books."
        actions={
          <>
            <select
              aria-label="Filter inbox status"
              className="text-xs"
              style={{ width: "auto" }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="COLLECTED">New (waiting)</option>
              <option value="UPDATED">Updated (waiting)</option>
              <option value="VERIFIED_PROCESSED">Checked &amp; moved</option>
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
                  ? "Approving\u2026"
                  : selected.length
                  ? `Approve Selected (${selected.length})`
                  : `Approve All Waiting (${allowableIds.length})`}
              </button>
            ) : null}
          </>
        }
      >
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                {canAllow ? <th scope="col">Pick</th> : null}
                <th>Invoice</th>
                <th>Seller</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Early Score</th>
                <th>Tax Check</th>
                <th>Action</th>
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
                              e.target.checked ? [...selected, rec.id] : selected.filter((x) => x !== rec.id),
                            )
                          }
                          style={{ width: "auto" }}
                        />
                      </td>
                    ) : null}
                    <td>
                      <div className="font-medium">{rec.invoice_number ?? "No number"}</div>
                      <div className="text-xs muted">
                        ID: {rec.external_id}
                        {rec.update_count > 0 ? ` · updated ${rec.update_count}x` : ""}
                      </div>
                    </td>
                    <td>
                      <div>{rec.vendor_name}</div>
                      <div className="mono text-xs muted">{rec.vendor_gstin ?? "No GST number"}</div>
                    </td>
                    <td className="tabular-nums">
                      {rec.currency} {rec.total ?? "—"}
                    </td>
                    <td>
                      <Status value={rec.status} />
                    </td>
                    <td>
                      <QualityBadge
                        score={rec.preliminary_quality_score}
                        tier={rec.preliminary_quality_tier}
                      />
                      <div className="muted text-xs mt-0.5">
                        {rec.preliminary_missing_count === 0
                          ? "Complete"
                          : `${rec.preliminary_missing_count} missing`}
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
                              Approve &amp; Check
                            </button>
                            <button
                              className="btn btn-secondary text-xs"
                              disabled={rejectMut.isPending}
                              onClick={() => {
                                const reason = window.prompt("Why are you rejecting this invoice?", "Duplicate or not valid");
                                if (reason) rejectMut.mutate({ id: rec.id, reason });
                              }}
                            >
                              Reject
                            </button>
                          </>
                        ) : null}
                        {rec.main_case_id && canCase ? (
                          <Link href={`/cases/${rec.main_case_id}`} className="btn text-xs" style={{ textDecoration: "none" }}>
                            Open Details &rarr;
                          </Link>
                        ) : null}
                        {!canAllowRow && !(rec.main_case_id && canCase) && !rec.last_error ? (
                          <span className="muted text-xs">View only</span>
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
                    {canManage
                      ? "No invoices in the inbox yet. Click \u201cCheck for New Invoices\u201d above to pull bills."
                      : "No invoices in the inbox yet."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Step 3: Recent Sync History */}
      {(data?.recent_runs ?? []).length > 0 ? (
        <Section
          title="Recent Sync History"
          subtitle="Log of the latest automatic and manual invoice checks."
        >
          <div className="table-wrap">
            <table className="text-xs">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>How It Ran</th>
                  <th>Result</th>
                  <th>New</th>
                  <th>Updated</th>
                  <th>No Change</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_runs.slice(0, 8).map((run: any) => (
                  <tr key={run.id}>
                    <td>{new Date(run.started_at).toLocaleString()}</td>
                    <td>{plainLabel(run.trigger)}</td>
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

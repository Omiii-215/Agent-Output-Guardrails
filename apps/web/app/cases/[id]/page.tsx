"use client";

import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_URL, idempotencyKey } from "@/lib/api";
import { canCommentOnCase } from "@/lib/access";
import { useMe } from "@/components/Shell";
import {
  BankStatusBadge,
  ErrorNote,
  FieldGroup,
  Loading,
  Money,
  PaymentTracker,
  QualityBadge,
  Section,
  SimulationTag,
  Status,
} from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Detail = Record<string, any>;

const FIELD_LIST: readonly { key: string; label: string; placeholder?: string }[] = [
  { key: "invoice_number", label: "Invoice Number", placeholder: "INV-2026-101" },
  { key: "invoice_date", label: "Invoice Date", placeholder: "YYYY-MM-DD" },
  { key: "due_date", label: "Due Date", placeholder: "YYYY-MM-DD" },
  { key: "po_number", label: "Purchase Order (PO)", placeholder: "PO-2026-101" },
  { key: "currency", label: "Currency", placeholder: "INR" },
  { key: "subtotal", label: "Amount Before Tax", placeholder: "5000.00" },
  { key: "cgst", label: "CGST (same state)", placeholder: "450.00" },
  { key: "sgst", label: "SGST (same state)", placeholder: "450.00" },
  { key: "igst", label: "IGST (other state)", placeholder: "0.00" },
  { key: "tax", label: "Total Tax", placeholder: "900.00" },
  { key: "total", label: "Final Total", placeholder: "5900.00" },
  { key: "supplier_gstin", label: "Seller GST Number", placeholder: "27AABCS1429B1ZU" },
  { key: "buyer_gstin", label: "Your GST Number", placeholder: "27AAACA1234E1ZC" },
  { key: "place_of_supply", label: "State / Place of Supply", placeholder: "27-Maharashtra" },
];

const EXCEPTION_REASONS = [
  { code: "BANK_CHARGES", label: "Bank fees" },
  { code: "TIMING_DIFFERENCE", label: "Timing difference (posted on different days)" },
  { code: "PARTIAL_PAYMENT", label: "Partial payment" },
  { code: "REQUIRES_LEDGER_CORRECTION", label: "Needs fix in accounting ledger" },
  { code: "DUPLICATE_ENTRY", label: "Duplicate entry" },
  { code: "FX_DIFFERENCE", label: "Currency exchange difference" },
];

export default function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const me = useMe();
  const can = (cap: string) => me.data?.capabilities.includes(cap) ?? false;
  const detail = useQuery({
    queryKey: ["case", id],
    queryFn: () => api<Detail>(`/v1/cases/${id}`),
    refetchInterval: (q) => {
      const data = q.state.data;
      const s = data?.case?.status;
      const latestIntentState = data?.intents?.[0]?.execution?.state;
      const inFlightBank = ["CREATED", "RESERVED", "SUBMITTING", "ACCEPTED", "UNKNOWN"].includes(
        latestIntentState ?? "",
      );
      return s === "EVALUATING" || s === "EXTRACTING" || s === "ACTION_PENDING" || inFlightBank
        ? 2000
        : false;
    },
    refetchIntervalInBackground: true,
  });
  const history = useQuery({ queryKey: ["history", id], queryFn: () => api<any[]>(`/v1/cases/${id}/history`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["case", id] });
    qc.invalidateQueries({ queryKey: ["history", id] });
    qc.invalidateQueries({ queryKey: ["invoices-status"] });
    qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
  };

  if (detail.isLoading) return <Loading />;
  if (detail.error) return <ErrorNote error={detail.error} />;
  const d = detail.data!;
  const c = d.case;
  const latestProposal = (d.proposals ?? [])[0];
  const latestIntent = (d.intents ?? [])[0];
  const progressInput = {
    origin: "MAIN_DB",
    caseStatus: c.status,
    evaluationOutcome: d.evaluation?.outcome ?? c.outcome,
    proposalState: latestProposal?.state ?? null,
    paymentState: latestIntent?.execution?.state ?? null,
    providerReference: latestIntent?.provider?.reference ?? null,
  };

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="page-title" style={{ fontSize: "2.1rem" }}>{c.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {d.invoice ? <BankStatusBadge {...progressInput} /> : <Status value={c.status} />}
          {c.outcome ? <Status value={c.outcome} /> : null}
          {d.quality ? <QualityBadge score={d.quality.score} tier={d.quality.tier} /> : null}
          {d.gst ? <Status value={d.gst.status} /> : null}
          {latestIntent?.provider?.reference ? (
            <span className="stamp">Bank Ref: {latestIntent.provider.reference}</span>
          ) : null}
          <span className="muted text-xs">Version {c.revision}</span>
        </div>
      </header>

      {d.invoice ? (
        <Section
          step="Live Progress"
          title="Payment & Bank Progress"
          subtitle="See exactly where this invoice is right now — from arrival through bank confirmation."
          actions={
            latestIntent?.provider?.reference ? (
              <span className="mono text-xs muted">Ref: {latestIntent.provider.reference}</span>
            ) : null
          }
        >
          <PaymentTracker input={progressInput} />
        </Section>
      ) : null}

      {d.quality || d.gst ? <QualityAndGstPanel quality={d.quality} gst={d.gst} /> : null}
      {d.invoice ? <InvoicePanel d={d} onChange={refresh} canWrite={can("case.write")} canEvaluate={can("evaluation.run")} /> : null}
      {d.evaluation ? <FindingsPanel d={d} onChange={refresh} canResolve={can("finding.resolve")} /> : null}
      {d.invoice ? <PaymentPanel d={d} onChange={refresh} can={can} /> : null}
      {d.exception ? <ExceptionPanel d={d} onChange={refresh} canResolve={can("reconciliation.match_approve")} /> : null}
      <Comments caseId={id} canComment={canCommentOnCase(me.data?.capabilities)} />

      <Section title="Timeline" subtitle="Every change and check saved permanently in order.">
        <ol className="space-y-1.5 text-sm">
          {(history.data ?? []).map((e) => (
            <li key={e.id}>
              <span className="muted text-xs">{new Date(e.occurred_at).toLocaleString()}</span> &middot;{" "}
              <strong>{e.action.replaceAll(".", " ").replaceAll("_", " ")}</strong> by {e.actor_id}
              {e.reason ? <> &mdash; {e.reason}</> : null}
              {e.simulated ? <> <SimulationTag /></> : null}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

function QualityAndGstPanel({ quality, gst }: { quality: any; gst: any }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {quality ? (
        <Section
          step="Checks"
          title="Quality Score & Missing Info"
          subtitle="How complete and clear this invoice is."
          actions={<QualityBadge score={quality.score} tier={quality.tier} />}
        >
          <div className="space-y-2">
            {(quality.dimensions ?? []).map((dim: any) => (
              <div key={dim.key} className="space-y-0.5 text-xs">
                <div className="flex justify-between">
                  <span>{dim.label}</span>
                  <span className="mono">
                    {dim.earned}/{dim.max}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded" style={{ background: "var(--border)" }}>
                  <div
                    className="h-1.5 rounded"
                    style={{
                      width: `${dim.pct}%`,
                      background: dim.pct >= 80 ? "var(--pass)" : dim.pct >= 50 ? "var(--review)" : "var(--block)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="pt-2 space-y-1">
            <div className="text-xs font-semibold muted">Missing Info ({quality.missing_count})</div>
            {(quality.missing_details ?? []).length === 0 ? (
              <p className="text-xs" style={{ color: "var(--pass)" }}>
                Complete — nothing is missing.
              </p>
            ) : (
              <ul className="space-y-1 text-xs">
                {quality.missing_details.map((m: any, idx: number) => (
                  <li key={idx}>
                    <Status value={m.severity === "CRITICAL" ? "BLOCK" : m.severity === "HIGH" ? "REVIEW" : "WARNING"} />{" "}
                    <strong className="capitalize">{m.field.replaceAll("_", " ")}</strong> (-{m.points_lost} pts): {m.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      ) : null}

      {gst ? (
        <Section
          step="Tax"
          title="GST & Tax Check"
          subtitle="Checks on GST numbers, tax slabs, and same-state vs. other-state tax."
          actions={<Status value={gst.status} />}
        >
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="muted">Seller GST:</span>{" "}
              <span className="mono">{gst.supplier_gstin ?? "Not set"}</span>
              {gst.supplier_state ? <div className="muted">{gst.supplier_state}</div> : null}
            </div>
            <div>
              <span className="muted">Buyer GST:</span>{" "}
              <span className="mono">{gst.buyer_gstin ?? "Not set"}</span>
              {gst.buyer_state ? <div className="muted">{gst.buyer_state}</div> : null}
            </div>
          </div>
          <ul className="space-y-1.5 text-xs pt-1">
            {(gst.checks ?? []).map((chk: any, idx: number) => (
              <li key={idx} className="rounded border p-2" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="flex items-center gap-2">
                  <Status value={chk.status} />
                  <strong>{chk.label}</strong>
                </div>
                <p className="mt-0.5 text-secondary">{chk.detail}</p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function InvoicePanel({ d, onChange, canWrite, canEvaluate }: { d: Detail; onChange: () => void; canWrite: boolean; canEvaluate: boolean }) {
  const inv = d.invoice;
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [verify, setVerify] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api(`/v1/invoices/${inv.id}`, {
        method: "PATCH",
        json: { expected_revision: d.case.revision, fields: edits, verify, reason },
      }),
    onSuccess: () => {
      setEdits({});
      setVerify([]);
      setReason("");
      onChange();
    },
  });
  const evaluate = useMutation({
    mutationFn: () => api(`/v1/cases/${d.case.id}/evaluations`, { method: "POST", json: { expected_revision: d.case.revision } }),
    onSuccess: onChange,
  });
  const download = useMutation({
    mutationFn: () => api<{ download_url: string }>(`/v1/documents/${inv.document_version_id}/download-grants`, { method: "POST" }),
    onSuccess: (g) => window.open(`${API_URL}${g.download_url}`, "_blank", "noopener"),
  });
  const value = (name: string) => {
    if (["subtotal", "tax", "total", "cgst", "sgst", "igst"].includes(name)) return inv[name]?.formatted;
    if (name === "invoice_number") return inv.number;
    return inv[name];
  };
  const editable = canWrite && !["EVALUATING", "ACTION_PENDING", "RESOLVED", "CLOSED"].includes(d.case.status);

  return (
    <Section
      step="Details"
      title="Invoice Fields & Items"
      subtitle={editable ? "Fix or confirm any field below to save a new version." : "Saved invoice details and line items."}
      actions={
        <>
          {inv.document_version_id ? (
            <button className="btn btn-secondary text-xs" onClick={() => download.mutate()}>
              View Original File
            </button>
          ) : null}
          {canEvaluate && d.case.status === "READY_TO_EVALUATE" ? (
            <button className="btn btn-primary text-xs" onClick={() => evaluate.mutate()} disabled={evaluate.isPending}>
              Run Checks Now
            </button>
          ) : null}
        </>
      }
    >
      <div className="field-group">
        <div className="text-sm flex flex-wrap items-center gap-2">
          <span>
            Seller: <strong>{d.vendor.name}</strong> ({d.vendor.tax_id ?? "No GST number"})
          </span>
          <span className="muted">&middot;</span>
          <span>
            Bank Account:{" "}
            {d.beneficiary ? (
              <>
                {d.beneficiary.account_holder} {d.beneficiary.account_masked} ({d.beneficiary.ifsc}){" "}
                <Status value={d.beneficiary.verification_status} />
              </>
            ) : (
              "None on file"
            )}
          </span>
        </div>
      </div>

      <div className="table-wrap">
        <table className="text-sm">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Current Value</th>
              <th scope="col">How Entered</th>
              {editable ? <th scope="col">New Value</th> : null}
              {editable ? <th scope="col">Confirmed</th> : null}
            </tr>
          </thead>
          <tbody>
            {FIELD_LIST.map(({ key, label, placeholder }) => {
              const st = inv.field_status?.[key];
              return (
                <tr key={key}>
                  <th scope="row" className="font-medium">
                    {label}
                  </th>
                  <td>{value(key) ?? <span className="muted">Not set</span>}</td>
                  <td className="text-xs muted">
                    {st ? `${st.status.toLowerCase()}${st.evidence_refs?.length ? " · from PDF" : ""}` : "\u2014"}
                  </td>
                  {editable ? (
                    <td>
                      <input
                        aria-label={`Update ${label}`}
                        value={edits[key] ?? ""}
                        placeholder={placeholder ?? ""}
                        onChange={(e) => setEdits({ ...edits, [key]: e.target.value })}
                      />
                    </td>
                  ) : null}
                  {editable ? (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Confirm ${label}`}
                        checked={verify.includes(key)}
                        onChange={(e) => setVerify(e.target.checked ? [...verify, key] : verify.filter((v) => v !== key))}
                        style={{ width: "auto" }}
                      />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {inv.lines?.length ? (
        <FieldGroup title={`Line Items (${inv.lines.length})`}>
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>HSN / SAC</th>
                  <th>Qty</th>
                  <th>Unit Price</th>
                  <th>Tax Rate</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l: any) => (
                  <tr key={l.line_no}>
                    <td>{l.description}</td>
                    <td className="mono text-xs">{l.hsn_sac ?? "\u2014"}</td>
                    <td>{l.quantity}</td>
                    <td>{l.unit_price}</td>
                    <td>{l.tax_rate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FieldGroup>
      ) : null}

      {editable && (Object.keys(edits).length > 0 || verify.length > 0) ? (
        <form
          className="flex flex-wrap items-end gap-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label className="flex-1 text-xs font-medium space-y-1">
            <span>Reason for this update (saved in timeline)</span>
            <input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Verified against PDF" />
          </label>
          <button className="btn btn-primary text-xs" disabled={save.isPending}>
            Save Changes
          </button>
        </form>
      ) : null}
      <ErrorNote error={save.error ?? evaluate.error ?? download.error} />
    </Section>
  );
}

function FindingsPanel({ d, onChange, canResolve }: { d: Detail; onChange: () => void; canResolve: boolean }) {
  const ev = d.evaluation;
  const resolve = useMutation({
    mutationFn: (v: { id: string; code: string; reason: string }) =>
      api(`/v1/findings/${v.id}/resolutions`, { method: "POST", json: { resolution_code: v.code, reason: v.reason } }),
    onSuccess: onChange,
  });
  return (
    <Section
      step="Rules"
      title="Automatic Rule Results"
      subtitle="Every company rule that ran on this invoice."
      actions={<Status value={ev.outcome} />}
    >
      {ev.explanation ? (
        <div className="notice-banner notice-banner--info">
          <strong>Summary:</strong> <span>{ev.explanation}</span>
        </div>
      ) : null}
      <ul className="space-y-2">
        {d.findings.map((f: any) => {
          const resolved = f.resolutions.length > 0;
          return (
            <li key={f.id} className="field-group">
              <div className="flex flex-wrap items-center gap-2">
                <Status value={f.effect ?? f.result} />
                <strong className="text-sm">{f.title}</strong>
              </div>
              <p className="text-sm text-secondary">{f.message}</p>
              {f.evidence_ids.map((eid: string) => (
                <blockquote key={eid} className="muted border-l-2 pl-2 text-xs" style={{ borderColor: "var(--border)" }}>
                  Page {d.evidence[eid]?.locator?.page}: &ldquo;{d.evidence[eid]?.excerpt}&rdquo;
                </blockquote>
              ))}
              {f.resolutions.map((r: any, i: number) => (
                <p key={i} className="text-xs" style={{ color: "var(--pass)" }}>
                  Cleared by {r.actor_subject}: {r.reason}
                </p>
              ))}
              {canResolve && f.effect === "REVIEW" && !resolved ? (
                <div>
                  <button
                    className="btn btn-secondary text-xs"
                    onClick={() => {
                      const reason = window.prompt("Why is this okay to pass? (saved in timeline)");
                      if (reason) resolve.mutate({ id: f.id, code: "REVIEWED_ACCEPTABLE", reason });
                    }}
                  >
                    Approve This Flag
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <details className="text-xs muted">
        <summary className="cursor-pointer">Technical proof IDs</summary>
        <p className="mono mt-1">
          Policy ID: {ev.policy_version_id} &middot; Snapshot hash: {ev.input_digest}
        </p>
      </details>
      <ErrorNote error={resolve.error} />
    </Section>
  );
}

function PaymentPanel({ d, onChange, can }: { d: Detail; onChange: () => void; can: (c: string) => boolean }) {
  const proposals: any[] = d.proposals ?? [];
  const intents: any[] = d.intents ?? [];
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: onChange });
  const propose = () =>
    api("/v1/action-proposals", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey("proposal") },
      json: {
        case_id: d.case.id,
        expected_case_revision: d.case.revision,
        action_type: "PAYMENT",
        amount: { amount_minor: d.invoice.total.amount_minor, currency: d.invoice.total.currency },
        beneficiary_version_id: d.beneficiary.id,
        purpose: `Payment for invoice ${d.invoice.number}`,
        mode: "SIMULATED",
      },
    });

  return (
    <Section
      step="Payment"
      title="Payment Status"
      subtitle="Clean invoices are approved automatically under your spending limits (test mode only — no real money moves)."
      actions={<SimulationTag />}
    >
      {d.next_actions?.includes("CREATE_PAYMENT_PROPOSAL") && proposals.length === 0 && can("proposal.create") ? (
        <div>
          <button className="btn btn-primary" onClick={() => run.mutate(propose)} disabled={run.isPending}>
            Start Automatic Payment for <Money value={d.invoice.total} />
          </button>
        </div>
      ) : null}

      {proposals.length === 0 && !d.next_actions?.includes("CREATE_PAYMENT_PROPOSAL") ? (
        <p className="text-sm muted">No payment started yet — all checks must pass first.</p>
      ) : null}

      {proposals.map((p) => {
        const intent = intents.find((i) => i.proposal_id === p.id);
        return (
          <div key={p.id} className="field-group">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Status value={p.state} />
              <strong><Money value={p.amount} /></strong>
              <span className="muted text-xs">started by {p.maker_subject}</span>
            </div>
            {p.state_reason ? <p className="muted text-xs">{p.state_reason}</p> : null}
            {p.auto_authorized_at ? (
              <p className="text-xs" style={{ color: "var(--pass)" }}>
                Auto-approved on {new Date(p.auto_authorized_at).toLocaleString()}
              </p>
            ) : null}
            {p.preflight?.findings
              ?.filter((f: any) => f.effect)
              .map((f: any) => (
                <p key={f.rule_code} className="text-sm">
                  <Status value={f.effect} /> {f.message}
                </p>
              ))}
            {p.state === "AUTO_APPROVED" && !intent && can("intent.create") ? (
              <div>
                <button
                  className="btn btn-primary text-xs"
                  onClick={() =>
                    run.mutate(() =>
                      api("/v1/action-intents", {
                        method: "POST",
                        headers: { "Idempotency-Key": idempotencyKey("intent") },
                        json: { proposal_id: p.id },
                      }),
                    )
                  }
                >
                  Send Payment (Test Mode)
                </button>
              </div>
            ) : null}
            {intent ? <IntentView intent={intent} canOperate={can("intent.create")} onChange={onChange} /> : null}
            <details className="text-xs muted">
              <summary className="cursor-pointer">Technical proof hash</summary>
              <p className="mono mt-1">{p.digest}</p>
            </details>
          </div>
        );
      })}
      <ErrorNote error={run.error} />
    </Section>
  );
}

function IntentView({ intent, canOperate, onChange }: { intent: any; canOperate: boolean; onChange: () => void }) {
  const advance = useMutation({
    mutationFn: (state: string) => api(`/v1/simulator/intents/${intent.id}/advance`, { method: "POST", json: { state } }),
    onSuccess: () => setTimeout(onChange, 1200),
  });
  const history: any[] = intent.provider?.history ?? [];
  const resState: string | undefined = intent.reservation?.[0]?.state;
  const budgetLabel =
    resState === "HELD"
      ? "Budget Reserved"
      : resState === "COMMITTED"
        ? "Spend Counted"
        : resState === "RELEASED"
          ? "Limit Released"
          : null;
  const kindLabel = (kind: string) =>
    kind === "SUBMIT"
      ? "Sent to bank"
      : kind === "STATUS"
        ? "Checked bank status"
        : kind === "WEBHOOK"
          ? "Bank update received"
          : kind;

  return (
    <div className="space-y-2.5 text-sm pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="muted text-xs">Bank status:</span>
        <BankStatusBadge
          paymentState={intent.execution.state}
          providerReference={intent.provider?.reference}
        />
        {budgetLabel ? <span className="stamp">{budgetLabel}</span> : null}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span>
          <span className="muted">Bank Reference:</span>{" "}
          <span className="mono">{intent.provider?.reference ?? "Waiting for bank reference..."}</span>
        </span>
        {intent.execution.reason ? (
          <span className="muted">&middot; {intent.execution.reason}</span>
        ) : null}
      </div>

      {history.length > 0 ? (
        <div className="space-y-1 pt-1">
          <div className="text-xs font-semibold muted">Bank Messages ({history.length})</div>
          <ul className="space-y-1 text-xs">
            {history.map((h, idx) => (
              <li key={idx} className="flex flex-wrap items-center gap-1.5">
                <span className="muted">{new Date(h.at).toLocaleTimeString()}</span>
                <span>&middot;</span>
                <strong>{kindLabel(h.kind)}</strong>
                <span className="muted">({h.outcome.replaceAll(".", " ").replaceAll("_", " ")})</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canOperate && intent.execution.state === "ACCEPTED" ? (
        <div
          className="flex flex-wrap items-center gap-2 pt-2 border-t"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="muted text-xs">Test bank reply (simulates real-time bank webhook):</span>
          <button
            className="btn btn-primary text-xs"
            disabled={advance.isPending}
            onClick={() => advance.mutate("SETTLED")}
          >
            Bank Confirms Paid
          </button>
          <button
            className="btn btn-secondary text-xs"
            disabled={advance.isPending}
            onClick={() => advance.mutate("FAILED")}
          >
            Bank Rejects Payment
          </button>
        </div>
      ) : null}
      <ErrorNote error={advance.error} />
    </div>
  );
}

function ExceptionPanel({ d, onChange, canResolve }: { d: Detail; onChange: () => void; canResolve: boolean }) {
  const [code, setCode] = useState("BANK_CHARGES");
  const [note, setNote] = useState("");
  const resolve = useMutation({
    mutationFn: () => api(`/v1/reconciliation/exceptions/${d.exception.id}/resolve`, { method: "POST", json: { resolution_code: code, note } }),
    onSuccess: onChange,
  });
  const row = (r: any) => (
    <tr key={r.id}>
      <td>{r.side === "BANK" ? "Bank" : "Ledger"}</td>
      <td>{r.external_id}</td>
      <td>{r.reference ?? "\u2014"}</td>
      <td>{r.booked_on}</td>
      <td className="tabular-nums">{r.amount.formatted}</td>
      <td className="muted text-xs">Row {r.lineage.row_number}</td>
    </tr>
  );
  return (
    <Section
      step="Bank Match"
      title={`Unmatched Item: ${d.exception.kind.replaceAll("_", " ").toLowerCase()}`}
      subtitle={d.exception.details?.hint ?? "Bank and ledger records did not match automatically."}
    >
      <div className="table-wrap">
        <table className="text-sm">
          <thead>
            <tr>
              <th>Source</th>
              <th>Entry ID</th>
              <th>Reference</th>
              <th>Date</th>
              <th>Amount</th>
              <th>File Row</th>
            </tr>
          </thead>
          <tbody>{[d.transaction, ...d.counterparts].map(row)}</tbody>
        </table>
      </div>
      {d.exception.state === "OPEN" ? (
        canResolve ? (
          <form
            className="grid gap-3 sm:grid-cols-3 pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              resolve.mutate();
            }}
          >
            <label className="text-xs font-medium space-y-1">
              <span>Reason for mismatch</span>
              <select value={code} onChange={(e) => setCode(e.target.value)}>
                {EXCEPTION_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium space-y-1 sm:col-span-2">
              <span>Short explanation</span>
              <input required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Explain how this was resolved" />
            </label>
            <div>
              <button className="btn btn-primary text-xs" disabled={resolve.isPending}>
                Save Resolution
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm muted">Waiting for a Finance Operator or Manager to resolve this mismatch.</p>
        )
      ) : (
        <p className="text-sm">
          Resolved as <strong>{d.exception.resolution_code.replaceAll("_", " ").toLowerCase()}</strong> by{" "}
          {d.exception.resolved_by}: {d.exception.resolution_note}
        </p>
      )}
      <ErrorNote error={resolve.error} />
    </Section>
  );
}

function Comments({ caseId, canComment }: { caseId: string; canComment: boolean }) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const comments = useQuery({ queryKey: ["comments", caseId], queryFn: () => api<any[]>(`/v1/cases/${caseId}/comments`) });
  const add = useMutation({
    mutationFn: () => api(`/v1/cases/${caseId}/comments`, { method: "POST", json: { body } }),
    onSuccess: () => {
      setBody("");
      qc.invalidateQueries({ queryKey: ["comments", caseId] });
    },
  });
  return (
    <Section title="Team Notes" subtitle="Notes shared across the team for this item.">
      <ul className="space-y-1.5 text-sm">
        {(comments.data ?? []).map((c) => (
          <li key={c.id}>
            <strong>{c.author_subject}</strong>: {c.body}
          </li>
        ))}
        {(comments.data ?? []).length === 0 ? <li className="muted">No notes yet.</li> : null}
      </ul>
      {canComment ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <label className="sr-only" htmlFor="comment">
            Add a note
          </label>
          <input id="comment" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a short note..." />
          <button className="btn text-xs" disabled={!body || add.isPending}>
            Add Note
          </button>
        </form>
      ) : null}
      <ErrorNote error={add.error} />
    </Section>
  );
}

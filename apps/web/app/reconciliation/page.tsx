"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_URL, uploadFile } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, Section, Status } from "@/components/ui";
import { loadSession } from "@/lib/session";

/* eslint-disable @typescript-eslint/no-explicit-any */
const DEFAULT_MAPPING = {
  BANK: { external_id: "txn_id", booked_on: "date", amount: "amount", reference: "ref", description: "narration" },
  LEDGER: { external_id: "entry", booked_on: "posted", amount: "amount", reference: "ref", description: "memo" },
};

export default function Reconciliation() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canImport = hasCap(caps, "reconciliation.import");
  const canDecide = hasCap(caps, "reconciliation.match_approve");
  const canExport = hasCap(caps, "audit.export");
  const canCase = hasCap(caps, "case.read");

  const refresh = () => qc.invalidateQueries({ queryKey: ["recon"] });
  const matches = useQuery({ queryKey: ["recon", "matches"], queryFn: () => api<any[]>("/v1/reconciliation/matches") });
  const exceptions = useQuery({ queryKey: ["recon", "exceptions"], queryFn: () => api<any[]>("/v1/reconciliation/exceptions") });
  const imports = useQuery({ queryKey: ["recon", "imports"], queryFn: () => api<any[]>("/v1/reconciliation/imports"), refetchInterval: 3000 });
  const [side, setSide] = useState<"BANK" | "LEDGER">("BANK");
  const [mapping, setMapping] = useState(JSON.stringify(DEFAULT_MAPPING.BANK, null, 2));
  const [file, setFile] = useState<File | null>(null);

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Please select a CSV file first.");
      const doc = await uploadFile(new File([await file.arrayBuffer()], file.name, { type: "text/csv" }));
      if (doc.status !== "CLEAN") throw new Error(`File blocked by safety scan: ${doc.rejection_reason}`);
      return api("/v1/reconciliation/imports", { method: "POST", json: { document_version_id: doc.id, side, mapping: JSON.parse(mapping) } });
    },
    onSuccess: refresh,
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; version: number; approve: boolean }) =>
      api(`/v1/reconciliation/matches/${v.id}/${v.approve ? "approve" : "reject"}`, {
        method: "POST",
        json: { expected_version: v.version, reason: v.approve ? "Reference, amount, and currency match" : "Not the same transaction" },
      }),
    onSuccess: refresh,
  });

  async function downloadExport() {
    const s = loadSession();
    const res = await fetch(`${API_URL}/v1/reconciliation/export`, {
      headers: { "X-Dev-User": s?.subject ?? "", "X-Organization-Id": s?.organizationId ?? "" },
    });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = "bank-matching-report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Bank Matching</h1>
          <p className="page-description mt-1">
            {canImport
              ? "Upload bank and accounting CSV files, confirm suggested matches, and fix any unmatched items."
              : canDecide
              ? "Confirm suggested matches between your bank and books, resolve differences, and download the CSV report."
              : "View bank-to-ledger matches, inspect exceptions, and download the CSV report (read-only)."}
          </p>
        </div>
        {canExport ? (
          <button className="btn btn-secondary text-xs" onClick={downloadExport}>
            Download CSV Report
          </button>
        ) : null}
      </div>

      {/* Box 1: Upload (Operators only) */}
      {canImport ? (
        <Section
          step="Step 1"
          title="Upload Bank or Ledger CSV"
          subtitle="Pick whether the file is from your bank or accounting software, then upload it."
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              upload.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium space-y-1">
                <span>File Source</span>
                <select
                  value={side}
                  onChange={(e) => {
                    const s = e.target.value as "BANK" | "LEDGER";
                    setSide(s);
                    setMapping(JSON.stringify(DEFAULT_MAPPING[s], null, 2));
                  }}
                >
                  <option value="BANK">Bank Statement (CSV)</option>
                  <option value="LEDGER">Accounting Ledger (CSV)</option>
                </select>
              </label>
              <label className="text-xs font-medium space-y-1">
                <span>Choose CSV File</span>
                <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>

            <details className="field-group">
              <summary className="cursor-pointer text-xs font-semibold">
                Advanced: CSV Column Names (already filled with defaults)
              </summary>
              <label className="text-xs font-medium space-y-1 mt-2 block">
                <span>Match your CSV column names (JSON)</span>
                <textarea rows={6} className="mono" value={mapping} onChange={(e) => setMapping(e.target.value)} />
              </label>
            </details>

            <button className="btn btn-primary text-xs" disabled={upload.isPending}>
              {upload.isPending ? "Uploading\u2026" : "Upload & Match"}
            </button>
          </form>
          <ErrorNote error={upload.error} />
        </Section>
      ) : null}

      {/* Box 2: Recent Uploads */}
      <Section
        step={canImport ? "Step 2" : "Uploads"}
        title="Recent File Uploads"
        subtitle="Latest bank statements and ledger files imported."
      >
        <ul className="text-sm space-y-1.5">
          {(imports.data ?? []).slice(0, 6).map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2">
              <strong className="text-xs">{b.side === "BANK" ? "Bank Statement" : "Accounting Ledger"}</strong>
              <Status value={b.state === "IMPORTED" ? "CLEAN" : b.state} />
              <span className="text-xs text-secondary">{b.imported_count} row(s) loaded</span>
              {b.errors.length ? <span className="text-xs muted">({b.errors.length} issue(s))</span> : null}
            </li>
          ))}
          {(imports.data ?? []).length === 0 ? <li className="muted">No files uploaded yet.</li> : null}
        </ul>
      </Section>

      {/* Box 3: Suggested Matches */}
      <Section
        step={canImport ? "Step 3" : "Matches"}
        title="Suggested Matches"
        subtitle="Exact pairs with the same reference, amount, and currency."
      >
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Bank Entry</th>
                <th>Ledger Entry</th>
                <th>Amount</th>
                {canDecide ? <th>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {(matches.data ?? []).map((m) => {
                const bank = m.rows.find((r: any) => r.side === "BANK");
                const ledger = m.rows.find((r: any) => r.side === "LEDGER");
                return (
                  <tr key={m.id}>
                    <td className="mono">{m.basis.reference}</td>
                    <td>
                      {bank?.external_id} &middot; {bank?.description}
                    </td>
                    <td>
                      {ledger?.external_id} &middot; {ledger?.description}
                    </td>
                    <td className="tabular-nums">{bank?.amount.formatted}</td>
                    {canDecide ? (
                      <td>
                        <div className="flex gap-1.5">
                          <button
                            className="btn btn-primary text-xs"
                            onClick={() => decide.mutate({ id: m.id, version: m.version, approve: true })}
                          >
                            Accept
                          </button>
                          <button
                            className="btn btn-secondary text-xs"
                            onClick={() => decide.mutate({ id: m.id, version: m.version, approve: false })}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              {(matches.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={canDecide ? 5 : 4} className="muted py-4 text-center">
                    No suggested matches waiting.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ErrorNote error={decide.error} />
      </Section>

      {/* Box 4: Unmatched Items */}
      <Section
        step={canImport ? "Step 4" : "Unmatched"}
        title="Unmatched Items"
        subtitle="Fees, split payments, or missing entries that need attention."
      >
        <ul className="space-y-2 text-sm">
          {(exceptions.data ?? []).map((e) => (
            <li key={e.id} className="field-group flex-row items-center justify-between">
              <div>
                <strong className="capitalize">{e.kind.replaceAll("_", " ").toLowerCase()}</strong> &middot;{" "}
                <span className="text-secondary">
                  {e.transaction.side === "BANK" ? "Bank" : "Ledger"} {e.transaction.external_id}
                </span>{" "}
                &middot; <span className="tabular-nums font-medium">{e.transaction.amount.formatted}</span>
              </div>
              {canCase ? (
                <Link href={`/cases/${e.case_id}`} className="btn btn-secondary text-xs" style={{ textDecoration: "none" }}>
                  Review &rarr;
                </Link>
              ) : null}
            </li>
          ))}
          {exceptions.data?.length === 0 ? <li className="muted">Everything matched cleanly — zero open issues.</li> : null}
        </ul>
      </Section>
    </div>
  );
}

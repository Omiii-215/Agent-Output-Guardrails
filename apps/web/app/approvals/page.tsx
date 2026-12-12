"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useLiveIntakeStream } from "@/lib/live-stream";
import { useMe } from "@/components/Shell";
import { LiveExtractionInspector, LivePulseBadge } from "@/components/LiveExtractionInspector";
import { BankCheckBadge, BankLine, bankChecks } from "@/components/bank-check";
import { ErrorNote, Loading, plainLabel, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

const WAITING = ["COLLECTED", "UPDATED", "FAILED"];

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canApprove = hasCap(caps, "intake.allow");
  const canCase = hasCap(caps, "case.read");
  const stream = useLiveIntakeStream(true);

  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const overview = useQuery({
    queryKey: ["intake-overview"],
    queryFn: () => api<any>("/v1/intake/overview"),
    refetchInterval: 3000,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["intake-overview"] });
    qc.invalidateQueries({ queryKey: ["intake-live-feed"] });
    qc.invalidateQueries({ queryKey: ["invoices-status"] });
    qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
  };

  const approveMut = useMutation({
    mutationFn: (id: string) =>
      api<any>(`/v1/intake/invoices/${id}/allow`, { method: "POST", json: { note: "Approved in Approvals" } }),
    onSuccess: (res) => {
      setNotice(
        `Approved ${res.intake.invoice_number}: score ${res.processing.quality_score}/100, tax ${plainLabel(res.processing.gst_status)}, result ${plainLabel(res.processing.evaluation_outcome ?? res.processing.case_status)}.`,
      );
      setSelected((prev) => prev.filter((x) => x !== res.intake.id));
      setOpenId(null);
      refresh();
    },
  });

  const approveManyMut = useMutation({
    mutationFn: (ids: string[]) =>
      api<any>("/v1/intake/invoices/allow-batch", {
        method: "POST",
        json: { record_ids: ids, note: "Approved in Approvals" },
      }),
    onSuccess: (res) => {
      setNotice(`Approved ${res.processed.length} bill(s)${res.errors.length ? `, ${res.errors.length} could not be approved` : ""}.`);
      setSelected([]);
      refresh();
    },
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api(`/v1/intake/invoices/${id}/reject`, { method: "POST", json: { reason } }),
    onSuccess: () => {
      setNotice("Bill rejected. It will not be paid.");
      setOpenId(null);
      refresh();
    },
  });

  const items: any[] = useMemo(() => overview.data?.items ?? [], [overview.data]);
  const checks = useMemo(() => bankChecks(items), [items]);
  const waiting = items.filter((r) => WAITING.includes(r.status));
  const decided = items.filter((r) => r.status === "VERIFIED_PROCESSED" || r.status === "REJECTED").slice(0, 10);
  const busy = approveMut.isPending || approveManyMut.isPending || rejectMut.isPending;

  const reject = (id: string) => {
    const reason = window.prompt("Why are you rejecting this bill?", "Duplicate or not valid");
    if (reason) rejectMut.mutate({ id, reason });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="page-title">Approvals</h1>
        <LivePulseBadge connected={stream.connected} label="LIVE" />
      </div>

      {notice ? (
        <div className="notice-banner notice-banner--info flex items-center justify-between gap-2 text-xs">
          <span>{notice}</span>
          <button className="underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      <ErrorNote error={overview.error ?? approveMut.error ?? approveManyMut.error ?? rejectMut.error} />

      <Section
        title={`Waiting for you (${waiting.length})`}
        subtitle="Approved bills go through your rules and on to payment. Check the bank column before approving."
        actions={
          canApprove && waiting.length > 0 ? (
            <button
              className="btn btn-primary text-xs"
              disabled={busy}
              onClick={() => approveManyMut.mutate(selected.length ? selected : waiting.map((r) => r.id))}
            >
              {selected.length ? `Approve selected (${selected.length})` : `Approve all (${waiting.length})`}
            </button>
          ) : null
        }
      >
        {overview.isLoading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th />
                  <th>Bill</th>
                  <th>Vendor</th>
                  <th>Amount</th>
                  <th>Score</th>
                  <th>Tax check</th>
                  <th>Bank</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {waiting.map((rec) => {
                  const isOpen = openId === rec.id;
                  return (
                    <Fragment key={rec.id}>
                      <tr className={stream.flashedIds[rec.id] ? "live-row-flash" : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${rec.invoice_number ?? rec.external_id}`}
                            checked={selected.includes(rec.id)}
                            onChange={(e) =>
                              setSelected(e.target.checked ? [...selected, rec.id] : selected.filter((x) => x !== rec.id))
                            }
                            style={{ width: "auto" }}
                          />
                        </td>
                        <td>
                          <div className="font-medium">{rec.invoice_number ?? "No number"}</div>
                          {rec.update_count > 0 ? <span className="step-pill">updated</span> : null}
                        </td>
                        <td>{rec.vendor_name}</td>
                        <td className="tabular-nums">
                          {rec.currency} {rec.total ?? "—"}
                        </td>
                        <td>
                          <QualityBadge score={rec.preliminary_quality_score} tier={rec.preliminary_quality_tier} />
                        </td>
                        <td>
                          <Status value={rec.preliminary_gst_status} />
                        </td>
                        <td>
                          <div className="space-y-1">
                            <BankLine rec={rec} />
                            <BankCheckBadge check={checks.get(rec.id)} />
                          </div>
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1.5">
                            <button className="btn btn-primary text-xs" disabled={busy} onClick={() => approveMut.mutate(rec.id)}>
                              Approve
                            </button>
                            <button className="btn btn-secondary text-xs" disabled={busy} onClick={() => reject(rec.id)}>
                              Reject
                            </button>
                            <button className="btn btn-secondary text-xs" onClick={() => setOpenId(isOpen ? null : rec.id)}>
                              {isOpen ? "Hide" : "Details"}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isOpen ? (
                        <tr>
                          <td colSpan={8} style={{ background: "var(--bg)" }}>
                            <LiveExtractionInspector
                              record={rec}
                              canApprove={canApprove}
                              canCase={canCase}
                              approving={approveMut.isPending}
                              onApprove={(id) => approveMut.mutate(id)}
                              onClose={() => setOpenId(null)}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {waiting.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted py-6 text-center">
                      Nothing to approve. New bills appear here as soon as they arrive.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {decided.length > 0 ? (
        <Section title="Recently decided">
          <div className="table-wrap">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Vendor</th>
                  <th>Amount</th>
                  <th>Decision</th>
                  <th>By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {decided.map((rec) => (
                  <tr key={rec.id}>
                    <td className="font-medium">{rec.invoice_number ?? rec.external_id}</td>
                    <td>{rec.vendor_name}</td>
                    <td className="tabular-nums">
                      {rec.currency} {rec.total ?? "—"}
                    </td>
                    <td>
                      {rec.status === "REJECTED" ? (
                        <span className="status-badge status-block">Rejected</span>
                      ) : (
                        <span className="status-badge status-pass">Approved</span>
                      )}
                      {rec.rejection_reason ? <div className="text-xs muted">{rec.rejection_reason}</div> : null}
                    </td>
                    <td className="text-xs">{rec.allowed_by ?? rec.rejected_by ?? "—"}</td>
                    <td>
                      {rec.main_case_id && canCase ? (
                        <Link href={`/cases/${rec.main_case_id}`} className="text-xs underline">
                          Open
                        </Link>
                      ) : null}
                    </td>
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

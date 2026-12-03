"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, API_URL } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { loadSession } from "@/lib/session";
import { useMe } from "@/components/Shell";
import { ErrorNote, Section, SimulationTag, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function Audit() {
  const me = useMe();
  const canExport = hasCap(me.data?.capabilities, "audit.export");
  const [action, setAction] = useState("");
  const events = useQuery({
    queryKey: ["audit", action],
    queryFn: () => api<any[]>(`/v1/audit/events?limit=200${action ? `&action=${encodeURIComponent(action)}` : ""}`),
  });
  const [caseIds, setCaseIds] = useState("");
  const [purpose, setPurpose] = useState("");
  const [exportId, setExportId] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ["export", exportId],
    queryFn: () => api<any>(`/v1/audit-exports/${exportId}`),
    enabled: !!exportId,
    refetchInterval: (q) => (q.state.data?.state === "READY" ? false : 1500),
  });
  const request = useMutation({
    mutationFn: () =>
      api<any>("/v1/audit-exports", {
        method: "POST",
        json: { purpose, case_ids: caseIds.split(/[\s,]+/).filter(Boolean) },
      }),
    onSuccess: (r) => setExportId(r.id),
  });

  async function download() {
    const s = loadSession();
    const res = await fetch(`${API_URL}/v1/audit-exports/${exportId}/download`, {
      headers: { "X-Dev-User": s?.subject ?? "", "X-Organization-Id": s?.organizationId ?? "" },
    });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `proof-pack-${exportId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Activity Log</h1>
        <p className="page-description mt-1">
          {canExport
            ? "A permanent, uneditable record of everything that happened — plus sealed proof packs you can download."
            : "Read-only record of every action taken in your company."}
        </p>
      </div>

      {/* Box 1: Proof Pack Export (Auditor & Manager only) */}
      {canExport ? (
        <Section
          step="Export"
          title="Download Sealed Proof Pack"
          subtitle="Bundle invoice timelines and check results into a tamper-proof JSON file for an audit or review."
        >
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              request.mutate();
            }}
          >
            <label className="text-xs font-medium space-y-1 sm:col-span-2">
              <span>Specific Case IDs (leave blank for all cases)</span>
              <input value={caseIds} onChange={(e) => setCaseIds(e.target.value)} placeholder="Optional: paste one or more Case IDs" />
            </label>
            <label className="text-xs font-medium space-y-1">
              <span>Reason for download (required)</span>
              <input required minLength={5} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Monthly tax review" />
            </label>
            <div>
              <button className="btn btn-primary text-xs" disabled={request.isPending}>
                {request.isPending ? "Preparing\u2026" : "Build Proof Pack"}
              </button>
            </div>
          </form>
          {status.data ? (
            <div className="field-group flex-row flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Status value={status.data.state === "READY" ? "CLEAN" : status.data.state} />
                <span className="text-secondary">{status.data.case_count} item(s) included</span>
              </div>
              {status.data.state === "READY" ? (
                <button className="btn btn-primary text-xs" onClick={download}>
                  Download File
                </button>
              ) : null}
            </div>
          ) : null}
          <ErrorNote error={request.error ?? status.error} />
        </Section>
      ) : null}

      {/* Box 2: Activity Table */}
      <Section
        step="History"
        title="Recent Activity"
        subtitle="Permanent log of uploads, approvals, rule changes, and payments."
      >
        <label className="block max-w-sm text-xs font-medium space-y-1">
          <span>Filter by event type</span>
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. intake.allowed or policy.published" />
        </label>
        <ErrorNote error={events.error} />
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Time</th>
                <th>Who</th>
                <th>What Happened</th>
                <th>Record</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {(events.data ?? []).map((e) => (
                <tr key={e.id}>
                  <td className="muted whitespace-nowrap text-xs">{new Date(e.occurred_at).toLocaleString()}</td>
                  <td className="text-secondary text-xs">{e.actor_id}</td>
                  <td>
                    <span className="font-medium capitalize">{e.action.replaceAll(".", " · ").replaceAll("_", " ")}</span>{" "}
                    {e.simulated ? <SimulationTag /> : null}
                  </td>
                  <td className="mono text-xs">
                    {e.object_type} {e.object_id?.slice(0, 8)}
                  </td>
                  <td className="text-secondary text-xs">{e.reason ?? "\u2014"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

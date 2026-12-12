"use client";

import { Fragment, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, uploadIntakeFile } from "@/lib/api";
import { canReceiveBills } from "@/lib/access";
import { useLiveIntakeStream } from "@/lib/live-stream";
import { useMe } from "@/components/Shell";
import { ChannelBadge, LiveExtractionInspector, LivePulseBadge } from "@/components/LiveExtractionInspector";
import { ErrorNote, Loading, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

const WAITING = ["COLLECTED", "UPDATED", "FAILED"];

export default function InboxPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canReceive = canReceiveBills(me.data?.capabilities);
  const stream = useLiveIntakeStream(true);

  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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

  const uploadMut = useMutation({
    mutationFn: async (files: File[]) => {
      const results: any[] = [];
      for (const f of files) results.push(await uploadIntakeFile<any>(f));
      return results;
    },
    onSuccess: (results) => {
      const last = results[results.length - 1]?.record;
      setNotice(
        results.length === 1 && last
          ? `Read "${last.raw_filename}": bill ${last.invoice_number ?? last.external_id}, score ${last.preliminary_quality_score}/100. Sent to the manager for approval.`
          : `Read ${results.length} files. Sent to the manager for approval.`,
      );
      if (last) setOpenId(last.id);
      refresh();
    },
  });

  const setupMut = useMutation({
    mutationFn: (mode: "ethereal" | "public") =>
      api<any>("/v1/intake/demo-mailbox/setup", { method: "POST", json: { mode, auto_approve: false } }),
    onSuccess: (src) => {
      setNotice(`Inbox ready: ${src.config?.email}. Email a PDF bill to it.`);
      refresh();
    },
  });

  const sendMut = useMutation({
    mutationFn: ({ sourceId, scenario }: { sourceId: string; scenario: string }) =>
      api<any>(`/v1/intake/demo-mailbox/${sourceId}/send`, {
        method: "POST",
        json: { scenario, sync_immediately: false },
      }),
    onSuccess: (res) => {
      setNotice(`Test email sent ("${res.subject}"). It will appear below in a few seconds.`);
      setTimeout(refresh, 3000);
      setTimeout(refresh, 6000);
    },
  });

  const checkMut = useMutation({
    mutationFn: () => api<any>("/v1/intake/sources/sync-all", { method: "POST" }),
    onSuccess: (res) => {
      setNotice(
        res.total_new || res.total_updated
          ? `Found ${res.total_new} new and ${res.total_updated} updated bills.`
          : "No new emails.",
      );
      refresh();
    },
  });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      /* clipboard unavailable */
    }
  };

  const data = overview.data;
  const sources: any[] = data?.sources ?? [];
  const mailboxes = sources.filter((s) => s.config?.email);
  const demoMailbox = sources.find((s) => s.source_type === "DEMO_MAILBOX");
  const scenarios: any[] = data?.demo_scenarios ?? [];
  const pollSeconds = data?.capabilities?.auto_poll_enabled ? data.capabilities.auto_poll_seconds : null;
  const items: any[] = data?.items ?? [];
  const waitingCount = items.filter((r) => WAITING.includes(r.status)).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">Inbox</h1>
          <LivePulseBadge connected={stream.connected} label="LIVE" />
        </div>
        {canReceive ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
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
            <button className="btn btn-primary text-xs" disabled={uploadMut.isPending} onClick={() => fileRef.current?.click()}>
              {uploadMut.isPending ? "Reading PDF…" : "Upload PDF"}
            </button>
            {mailboxes.length > 0 ? (
              <button className="btn btn-secondary text-xs" disabled={checkMut.isPending} onClick={() => checkMut.mutate()}>
                {checkMut.isPending ? "Checking…" : "Check email now"}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {notice ? (
        <div className="notice-banner notice-banner--info flex items-center justify-between gap-2 text-xs">
          <span>{notice}</span>
          <button className="underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      <ErrorNote error={overview.error ?? uploadMut.error ?? setupMut.error ?? sendMut.error ?? checkMut.error} />

      <Section
        title="Email inbox"
        subtitle={
          pollSeconds
            ? `Vendors email PDF bills here. FinGuard checks every ${pollSeconds} seconds and reads each attached PDF.`
            : "Vendors email PDF bills here. Press “Check email now” to fetch them; each attached PDF is read automatically."
        }
      >
        {overview.isLoading ? (
          <Loading />
        ) : mailboxes.length > 0 ? (
          <div className="space-y-3">
            {mailboxes.map((src) => (
              <div key={src.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="live-dot" aria-hidden />
                <span className="mono font-semibold">{src.config.email}</span>
                <button className="text-xs underline muted" onClick={() => copy(src.config.email)}>
                  {copied === src.config.email ? "Copied" : "Copy"}
                </button>
                {src.config?.webmail_url ? (
                  <a className="text-xs underline muted" href={src.config.webmail_url} target="_blank" rel="noreferrer">
                    Open mailbox
                  </a>
                ) : null}
              </div>
            ))}
            {canReceive && demoMailbox && scenarios.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs muted">Send a test bill:</span>
                {scenarios.map((sc) => (
                  <button
                    key={sc.key}
                    className="btn btn-secondary text-xs"
                    disabled={sendMut.isPending}
                    title={sc.description}
                    onClick={() => sendMut.mutate({ sourceId: demoMailbox.id, scenario: sc.key })}
                  >
                    {sc.label.replace(/^\d+\.\s*/, "")}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : canReceive ? (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary text-xs" disabled={setupMut.isPending} onClick={() => setupMut.mutate("public")}>
              {setupMut.isPending ? "Setting up…" : "Get an email address"}
            </button>
            <button className="btn btn-secondary text-xs" disabled={setupMut.isPending} onClick={() => setupMut.mutate("ethereal")}>
              Use a demo inbox
            </button>
          </div>
        ) : (
          <p className="text-xs muted">No email inbox connected yet.</p>
        )}
      </Section>

      <Section title={`Bills received (${items.length})`} subtitle={`${waitingCount} waiting for the manager to approve.`}>
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                <th>From</th>
                <th>Bill</th>
                <th>Vendor</th>
                <th>Amount</th>
                <th>Score</th>
                <th>Tax check</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((rec) => {
                const isOpen = openId === rec.id;
                return (
                  <Fragment key={rec.id}>
                    <tr className={stream.flashedIds[rec.id] ? "live-row-flash" : undefined}>
                      <td>
                        <ChannelBadge channel={rec.source_channel} compact />
                      </td>
                      <td>
                        <div className="font-medium">{rec.invoice_number ?? "No number"}</div>
                        {rec.raw_filename ? <div className="text-xs muted">{rec.raw_filename}</div> : null}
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
                        {WAITING.includes(rec.status) ? (
                          <span className="status-badge status-review">Waiting for approval</span>
                        ) : (
                          <Status value={rec.status} />
                        )}
                      </td>
                      <td>
                        <button className="btn btn-secondary text-xs" onClick={() => setOpenId(isOpen ? null : rec.id)}>
                          {isOpen ? "Hide" : "Details"}
                        </button>
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr>
                        <td colSpan={8} style={{ background: "var(--bg)" }}>
                          <LiveExtractionInspector record={rec} canApprove={false} onClose={() => setOpenId(null)} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted py-6 text-center">
                    No bills yet. Email a PDF to the address above or press Upload PDF.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

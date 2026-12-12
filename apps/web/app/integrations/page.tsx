"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, uploadIntakeFile } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useLiveIntakeStream } from "@/lib/live-stream";
import { useMe } from "@/components/Shell";
import {
  ChannelBadge,
  LiveExtractionInspector,
  LivePulseBadge,
} from "@/components/LiveExtractionInspector";
import { ErrorNote, Loading, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

const ADVANCED_WEBHOOKS = [
  { type: "STRIPE_WEBHOOK", name: "Stripe Billing Webhook", desc: "Stripe invoice.created / updated / paid" },
  { type: "RAZORPAY_WEBHOOK", name: "Razorpay INR Webhook", desc: "Razorpay invoice.issued / paid" },
  { type: "EMAIL_WEBHOOK", name: "SendGrid / Postmark Email Hook", desc: "Inbound forwarded email webhooks" },
  { type: "ERP_WEBHOOK", name: "Zoho / QuickBooks / ERP Hook", desc: "Accounting & ERP invoice JSON" },
  { type: "SLACK_WEBHOOK", name: "Slack Channel Webhook", desc: "Finance channel invoice alerts" },
  { type: "API_WEBHOOK", name: "Custom / Zapier / n8n Webhook", desc: "JSON, raw PDF, or plain text" },
] as const;

export default function LiveEmailAndAIPage() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canManage = hasCap(caps, "intake.manage");
  const canAllow = hasCap(caps, "intake.allow");
  const canCase = hasCap(caps, "case.read");

  const stream = useLiveIntakeStream(true);

  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [sendingScenario, setSendingScenario] = useState<string | null>(null);

  // Custom email drawer state
  const [showCustomEmail, setShowCustomEmail] = useState(false);
  const [customEmail, setCustomEmail] = useState({
    sender: "Apex Precision Fasteners <billing@apexfasteners.in>",
    subject: "Tax Invoice APF/2026/808 — M12 Steel Bolts",
    body:
      "Vendor: Apex Precision Fasteners Pvt Ltd\n" +
      "Supplier GSTIN: 07AAACA1234E1ZE\n" +
      "Buyer GSTIN: 27AAACA1234E1ZC\n" +
      "Place of Supply: 27-Maharashtra\n" +
      "Invoice No: APF/2026/808\n" +
      "Invoice Date: 2026-12-11\n" +
      "Due Date: 2027-01-10\n" +
      "PO Number: PO-2026-808\n" +
      "Bank Account No: 911223344556\n" +
      "IFSC: KKBK0000958\n" +
      "Stainless steel M12 hex bolts Grade 304 | 731815 | 15 | 800.00 | 18%\n" +
      "Subtotal: INR 12,000.00\n" +
      "IGST: INR 2,160.00\n" +
      "Total GST: INR 2,160.00\n" +
      "Grand Total: INR 14,160.00\n",
  });

  // Free Gemini API state
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-2.5-flash");
  const [geminiTestResult, setGeminiTestResult] = useState<any>(null);

  // Own Gmail form state (inside collapsible panel)
  const [gmailEmail, setGmailEmail] = useState("");
  const [gmailAppPw, setGmailAppPw] = useState("");
  const [gmailAutoApprove, setGmailAutoApprove] = useState(false);

  // Advanced webhook creation & upload
  const [newWhType, setNewWhType] = useState("STRIPE_WEBHOOK");
  const [newWhName, setNewWhName] = useState("Stripe Billing Webhook");
  const [revealedSecret, setRevealedSecret] = useState<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const overview = useQuery({
    queryKey: ["intake-overview"],
    queryFn: () => api<any>("/v1/intake/overview"),
    refetchInterval: 2500,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["intake-overview"] });
    qc.invalidateQueries({ queryKey: ["intake-live-feed"] });
    qc.invalidateQueries({ queryKey: ["invoices-status-overview"] });
    qc.invalidateQueries({ queryKey: ["invoices-status"] });
  };

  const sources: any[] = overview.data?.sources ?? [];
  const records: any[] = overview.data?.items ?? [];
  const liveRecords = useMemo(() => records.filter((r) => r.is_live), [records]);
  const aiConfig = overview.data?.ai_config;
  const capsInfo = overview.data?.capabilities;
  const scenarios: any[] = overview.data?.demo_scenarios ?? [];

  const demoMailbox = useMemo(
    () => sources.find((s) => s.source_type === "DEMO_MAILBOX") ?? null,
    [sources],
  );
  const publicMailbox = useMemo(
    () => sources.find((s) => s.source_type === "PUBLIC_MAILBOX") ?? null,
    [sources],
  );
  const webhookSources = useMemo(() => sources.filter((s) => !!s.webhook_token), [sources]);

  useEffect(() => {
    if (aiConfig?.model_name && aiConfig.provider === "gemini") {
      setGeminiModel(aiConfig.model_name);
    }
  }, [aiConfig?.model_name, aiConfig?.provider]);

  const inspectedRecord = useMemo(() => {
    if (inspectedId) {
      const hit = records.find((r) => r.id === inspectedId);
      if (hit) return hit;
    }
    return liveRecords[0] ?? records[0] ?? null;
  }, [inspectedId, liveRecords, records]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      /* ignore */
    }
  };

  // Mutations
  const setupMailboxMut = useMutation({
    mutationFn: (mode: "ethereal" | "public") =>
      api<any>("/v1/intake/demo-mailbox/setup", {
        method: "POST",
        json: { mode, auto_approve: false, recreate: false },
      }),
    onSuccess: (src, mode) => {
      setNotice(
        mode === "ethereal"
          ? `Live Demo Email created (${src.config?.email}). Auto-fetching new invoice emails every ${capsInfo?.auto_poll_seconds ?? 4}s!`
          : `Public Email ready (${src.config?.email}). Send ANY invoice from your real Gmail or phone and watch it appear automatically!`,
      );
      refreshAll();
    },
  });

  const sendEmailMut = useMutation({
    mutationFn: async (opts: {
      scenario: string;
      custom_sender?: string;
      custom_subject?: string;
      custom_body?: string;
    }) => {
      if (!demoMailbox) throw new Error("Create the Live Demo Email first.");
      setSendingScenario(opts.scenario);
      return api<any>(`/v1/intake/demo-mailbox/${demoMailbox.id}/send`, {
        method: "POST",
        json: {
          scenario: opts.scenario,
          custom_sender: opts.custom_sender,
          custom_subject: opts.custom_subject,
          custom_body: opts.custom_body,
          sync_immediately: false, // Let the live background automation fetch it automatically!
        },
      });
    },
    onSuccess: (res) => {
      setSendingScenario(null);
      setShowCustomEmail(false);
      setNotice(
        `Real email sent to ${res.to} ("${res.subject}"). Automatic inbox watcher will fetch & extract it within ~4 seconds!`,
      );
      setTimeout(refreshAll, 2500);
      setTimeout(refreshAll, 5000);
    },
    onError: () => setSendingScenario(null),
  });

  const testGeminiMut = useMutation({
    mutationFn: () =>
      api<any>("/v1/intake/ai-config/test", {
        method: "POST",
        json: { api_key: geminiKey.trim() || null, model_name: geminiModel },
      }),
    onSuccess: (res) => {
      setGeminiTestResult(res);
      setNotice(`Gemini API verified! Model ${res.model_name} responded in ${res.latency_ms} ms.`);
    },
  });

  const saveGeminiMut = useMutation({
    mutationFn: () =>
      api<any>("/v1/intake/ai-config", {
        method: "PUT",
        json: {
          provider: "gemini",
          model_name: geminiModel,
          api_key: geminiKey.trim() || undefined,
          enabled: true,
        },
      }),
    onSuccess: (res) => {
      setGeminiKey("");
      setNotice(
        `Saved Free Gemini AI (${res.model_name}). Every new email and PDF will now be extracted by Gemini + verified deterministically!`,
      );
      refreshAll();
    },
  });

  const disableAiMut = useMutation({
    mutationFn: () =>
      api<any>("/v1/intake/ai-config", {
        method: "PUT",
        json: { provider: "deterministic", model_name: "deterministic-v2", enabled: false },
      }),
    onSuccess: () => {
      setNotice("Switched to Built-in Citation Parser.");
      refreshAll();
    },
  });

  const connectGmailMut = useMutation({
    mutationFn: async () => {
      const src = await api<any>("/v1/intake/sources", {
        method: "POST",
        json: {
          name: `Gmail (${gmailEmail.trim()})`,
          source_type: "GMAIL_IMAP",
          auto_approve: gmailAutoApprove,
          poll_interval_seconds: 10,
          config: { email: gmailEmail.trim(), imap_host: "imap.gmail.com", mailbox: "INBOX", auto_poll: true },
          credentials: { email: gmailEmail.trim(), app_password: gmailAppPw.trim() },
        },
      });
      const run = await api<any>(`/v1/intake/sources/${src.id}/sync`, { method: "POST" });
      return { src, run };
    },
    onSuccess: ({ src, run }) => {
      setGmailAppPw("");
      setNotice(
        `Connected ${src.config?.email} — pulled ${run.new_count} new, ${run.updated_count} updated invoice(s). Now auto-fetching every 10s.`,
      );
      refreshAll();
    },
  });

  const createWebhookMut = useMutation({
    mutationFn: () =>
      api<any>("/v1/intake/sources", {
        method: "POST",
        json: { name: newWhName.trim(), source_type: newWhType },
      }),
    onSuccess: (res) => {
      setRevealedSecret({ name: res.name, webhook_url: res.webhook_url, webhook_secret: res.webhook_secret });
      setNotice(`Webhook "${res.name}" is live and ready to receive requests.`);
      refreshAll();
    },
  });

  const revealSecretMut = useMutation({
    mutationFn: async (src: any) => {
      const res = await api<any>(`/v1/intake/sources/${src.id}/secret`);
      return { ...res, name: src.name };
    },
    onSuccess: (res) => setRevealedSecret(res),
  });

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
      setInspectedId(last?.id ?? null);
      setNotice(
        results.length === 1 && last
          ? `Extracted "${last.raw_filename}" → ${last.invoice_number} (${last.preliminary_quality_score}/100).`
          : `Extracted ${results.length} PDF files live.`,
      );
      refreshAll();
    },
  });

  const syncAllMut = useMutation({
    mutationFn: () => api<any>("/v1/intake/sources/sync-all", { method: "POST" }),
    onSuccess: (res) => {
      const skipped = (res.runs ?? []).reduce(
        (acc: number, r: any) => acc + Number(r.skipped_count ?? 0),
        0,
      );
      setNotice(
        `Checked all live mailboxes: ${res.total_new} new, ${res.total_updated} updated` +
        (skipped > 0 ? `, ${skipped} duplicate skipped.` : "."),
      );
      refreshAll();
    },
  });

  const allowMut = useMutation({
    mutationFn: (id: string) =>
      api<any>(`/v1/intake/invoices/${id}/allow`, {
        method: "POST",
        json: { note: "Approved from Live Email & AI" },
      }),
    onSuccess: (res) => {
      setNotice(
        `Approved "${res.intake.invoice_number}" into Main Books (Score ${res.processing.quality_score}/100 · Tax ${res.processing.gst_status}).`,
      );
      refreshAll();
    },
  });

  const toggleAutoApproveMut = useMutation({
    mutationFn: ({ id, auto_approve }: { id: string; auto_approve: boolean }) =>
      api(`/v1/intake/sources/${id}`, { method: "PATCH", json: { auto_approve } }),
    onSuccess: refreshAll,
  });

  const anyError =
    overview.error ??
    setupMailboxMut.error ??
    sendEmailMut.error ??
    testGeminiMut.error ??
    saveGeminiMut.error ??
    disableAiMut.error ??
    connectGmailMut.error ??
    createWebhookMut.error ??
    revealSecretMut.error ??
    uploadMut.error ??
    syncAllMut.error ??
    allowMut.error;

  return (
    <div className="space-y-6">
      {/* Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">Email &amp; AI</h1>
          <LivePulseBadge
            connected={stream.connected}
            label={
              capsInfo?.auto_poll_enabled
                ? `LIVE · ${capsInfo.auto_poll_seconds}s`
                : "LIVE"
            }
          />
          {aiConfig?.enabled && aiConfig?.provider === "gemini" ? (
            <span className="channel-badge channel-badge--live">
              Gemini · {aiConfig.model_name}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage ? (
            <button
              className="btn btn-secondary text-xs"
              disabled={syncAllMut.isPending}
              onClick={() => syncAllMut.mutate()}
            >
              {syncAllMut.isPending ? "Checking\u2026" : "Sync Now"}
            </button>
          ) : null}
          <Link href="/" className="btn btn-primary text-xs" style={{ textDecoration: "none" }}>
            &larr; Dashboard
          </Link>
        </div>
      </div>

      {/* Real-time live event toast */}
      {stream.lastEvent ? (
        <div
          className="notice-banner flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: "var(--pass)", background: "var(--pass-bg)", color: "var(--pass)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="live-dot" aria-hidden />
            <strong>LIVE: {stream.lastEvent.title}</strong>
            <span className="text-xs" style={{ color: "var(--text)" }}>
              {stream.lastEvent.summary}
            </span>
          </div>
          {stream.lastEvent.record_id ? (
            <button
              className="btn btn-secondary text-xs"
              onClick={() => setInspectedId(stream.lastEvent!.record_id)}
            >
              View Invoice Details
            </button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div className="notice-banner notice-banner--info flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button className="text-xs underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      <ErrorNote error={anyError} />

      {/* STEP 1: Live Email Inboxes */}
      <Section title="Live Email Inboxes">
        {overview.isLoading ? (
          <Loading />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Box A: Instant 1-Click Demo Mailbox */}
            <div className="field-group justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="field-group-title">Demo Inbox (1-Click Test)</div>
                  <Status value={demoMailbox ? "ACTIVE" : "PENDING"} label={demoMailbox ? "Live" : "Off"} />
                </div>

                {demoMailbox ? (
                  <div className="space-y-3">
                    <div
                      className="rounded border p-2.5 flex flex-wrap items-center justify-between gap-2"
                      style={{ borderColor: "var(--pass)", background: "var(--bg)" }}
                    >
                      <span className="mono font-bold text-xs" style={{ color: "var(--text)" }}>
                        {demoMailbox.config?.email}
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          className="btn btn-secondary text-xs"
                          onClick={() => copyText("demo-mail", demoMailbox.config?.email ?? "")}
                        >
                          {copiedKey === "demo-mail" ? "Copied" : "Copy"}
                        </button>
                        {demoMailbox.config?.webmail_url ? (
                          <a
                            href={demoMailbox.config.webmail_url}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-secondary text-xs"
                            style={{ textDecoration: "none" }}
                          >
                            Webmail &#8599;
                          </a>
                        ) : null}
                      </div>
                    </div>

                    {canManage ? (
                      <>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {scenarios.map((sc) => (
                            <button
                              key={sc.key}
                              type="button"
                              disabled={sendEmailMut.isPending}
                              onClick={() => sendEmailMut.mutate({ scenario: sc.key })}
                              className="text-left rounded border px-2.5 py-2 transition-colors hover:border-[var(--accent)]"
                              style={{ borderColor: "var(--border)", background: "var(--surface)" }}
                            >
                              <div className="text-xs font-semibold">
                                {sendingScenario === sc.key ? "Sending\u2026" : sc.label}
                              </div>
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs muted">
                            <input
                              type="checkbox"
                              checked={!!demoMailbox.auto_approve}
                              onChange={(e) =>
                                toggleAutoApproveMut.mutate({
                                  id: demoMailbox.id,
                                  auto_approve: e.target.checked,
                                })
                              }
                            />
                            <span>Auto-approve Grade A/B</span>
                          </label>
                          <button
                            type="button"
                            className="text-xs underline muted"
                            onClick={() => setShowCustomEmail(!showCustomEmail)}
                          >
                            {showCustomEmail ? "Hide custom" : "Custom email"}
                          </button>
                        </div>

                        {showCustomEmail ? (
                          <div className="space-y-2 pt-2 border-t text-xs" style={{ borderColor: "var(--border-subtle)" }}>
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                value={customEmail.sender}
                                onChange={(e) => setCustomEmail({ ...customEmail, sender: e.target.value })}
                                placeholder="From (Seller)"
                              />
                              <input
                                value={customEmail.subject}
                                onChange={(e) => setCustomEmail({ ...customEmail, subject: e.target.value })}
                                placeholder="Subject"
                              />
                            </div>
                            <textarea
                              rows={6}
                              className="mono text-xs"
                              value={customEmail.body}
                              onChange={(e) => setCustomEmail({ ...customEmail, body: e.target.value })}
                            />
                            <button
                              type="button"
                              className="btn btn-primary text-xs"
                              disabled={sendEmailMut.isPending}
                              onClick={() =>
                                sendEmailMut.mutate({
                                  scenario: "custom",
                                  custom_sender: customEmail.sender,
                                  custom_subject: customEmail.subject,
                                  custom_body: customEmail.body,
                                })
                              }
                            >
                              {sendingScenario === "custom" ? "Sending\u2026" : "Send Custom Email Now"}
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : (
                  <div className="py-3 space-y-2">
                    <p className="text-xs text-secondary">
                      One click sets up a real SMTP + IMAP inbox so you can demo live email sending and automatic extraction right now.
                    </p>
                    {canManage ? (
                      <button
                        className="btn btn-primary text-xs"
                        disabled={setupMailboxMut.isPending}
                        onClick={() => setupMailboxMut.mutate("ethereal")}
                      >
                        {setupMailboxMut.isPending ? "Setting up inbox\u2026" : "Create Live Demo Email"}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </div>

            {/* Box B: Public Email Address */}
            <div className="field-group justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="field-group-title">Public Inbox (Send from Gmail)</div>
                  <Status
                    value={publicMailbox ? "ACTIVE" : "PENDING"}
                    label={publicMailbox ? "Listening" : "Off"}
                  />
                </div>

                {publicMailbox ? (
                  <div className="space-y-3">
                    <div
                      className="rounded border p-2.5 flex flex-wrap items-center justify-between gap-2"
                      style={{ borderColor: "var(--accent)", background: "var(--bg)" }}
                    >
                      <span className="mono font-bold text-xs" style={{ color: "var(--accent-text)" }}>
                        {publicMailbox.config?.email}
                      </span>
                      <button
                        className="btn btn-primary text-xs"
                        onClick={() => copyText("pub-mail", publicMailbox.config?.email ?? "")}
                      >
                        {copiedKey === "pub-mail" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="text-xs muted">
                      Email any invoice or PDF to this address — it appears automatically in ~4 seconds.
                      {publicMailbox.collected_count > 0 ? (
                        <>
                          {" "}
                          <strong style={{ color: "var(--pass)" }}>
                            {publicMailbox.collected_count} fetched so far.
                          </strong>
                        </>
                      ) : null}
                    </p>
                    {canManage ? (
                      <label className="inline-flex items-center gap-2 text-xs muted">
                        <input
                          type="checkbox"
                          checked={!!publicMailbox.auto_approve}
                          onChange={(e) =>
                            toggleAutoApproveMut.mutate({
                              id: publicMailbox.id,
                              auto_approve: e.target.checked,
                            })
                          }
                        />
                        <span>Auto-approve Grade A/B</span>
                      </label>
                    ) : null}
                  </div>
                ) : (
                  <div className="py-2 space-y-2">
                    <p className="text-xs muted">
                      Creates a real public email address you can email from any Gmail or phone.
                    </p>
                    {canManage ? (
                      <button
                        className="btn btn-primary text-xs"
                        disabled={setupMailboxMut.isPending}
                        onClick={() => setupMailboxMut.mutate("public")}
                      >
                        {setupMailboxMut.isPending ? "Creating\u2026" : "Create Public Email"}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Quick own-Gmail connector collapsible */}
              {canManage ? (
                <details className="rounded border p-2 text-xs" style={{ borderColor: "var(--border)" }}>
                  <summary className="cursor-pointer font-medium muted">
                    Connect your own Gmail (App Password)
                  </summary>
                  <div className="space-y-2 pt-2.5">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="email"
                        placeholder="you@gmail.com"
                        value={gmailEmail}
                        onChange={(e) => setGmailEmail(e.target.value)}
                      />
                      <input
                        type="password"
                        placeholder="16-char Google App Password"
                        value={gmailAppPw}
                        onChange={(e) => setGmailAppPw(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={gmailAutoApprove}
                          onChange={(e) => setGmailAutoApprove(e.target.checked)}
                        />
                        <span>Auto-approve Grade A/B</span>
                      </label>
                      <button
                        type="button"
                        className="btn btn-secondary text-xs"
                        disabled={!gmailEmail || !gmailAppPw || connectGmailMut.isPending}
                        onClick={() => connectGmailMut.mutate()}
                      >
                        {connectGmailMut.isPending ? "Connecting\u2026" : "Connect My Gmail"}
                      </button>
                    </div>
                  </div>
                </details>
              ) : null}
            </div>
          </div>
        )}
      </Section>

      {/* Free Gemini AI */}
      <Section
        title="Free Gemini AI"
        actions={
          <a
            href={aiConfig?.get_free_key_url ?? "https://aistudio.google.com/apikey"}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary text-xs"
            style={{ textDecoration: "none" }}
          >
            Get Free Key &#8599;
          </a>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <Status
              value={aiConfig?.enabled && aiConfig?.has_api_key ? "ACTIVE" : "PENDING"}
              label={
                aiConfig?.enabled && aiConfig?.has_api_key
                  ? `Active · ${aiConfig.model_name}`
                  : "Built-in Parser"
              }
            />
            {aiConfig?.key_hint ? (
              <span className="muted mono">{aiConfig.key_hint}</span>
            ) : null}
          </div>

          {canManage ? (
            <div className="grid gap-3 md:grid-cols-12 items-end">
              <label className="space-y-1 font-medium md:col-span-5">
                <span>Gemini API Key</span>
                <input
                  type="password"
                  name="finguard-gemini-api-key"
                  autoComplete="new-password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={aiConfig?.has_api_key ? "Paste new key to replace" : "AIzaSy..."}
                />
              </label>
              <label className="space-y-1 font-medium md:col-span-3">
                <span>Model</span>
                <select value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)}>
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash (Free)</option>
                  <option value="gemini-2.5-flash-lite">Gemini 2.5 Flash-Lite (Free)</option>
                  <option value="gemini-2.0-flash">Gemini 2.0 Flash (Free)</option>
                </select>
              </label>
              <div className="flex flex-wrap gap-2 md:col-span-4">
                <button
                  type="button"
                  className="btn btn-secondary text-xs"
                  disabled={(!geminiKey.trim() && !aiConfig?.has_api_key) || testGeminiMut.isPending}
                  onClick={() => testGeminiMut.mutate()}
                >
                  {testGeminiMut.isPending ? "Testing\u2026" : "Test"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary text-xs"
                  disabled={(!geminiKey.trim() && !aiConfig?.has_api_key) || saveGeminiMut.isPending}
                  onClick={() => saveGeminiMut.mutate()}
                >
                  {saveGeminiMut.isPending ? "Saving\u2026" : "Save Key"}
                </button>
                {aiConfig?.enabled && aiConfig?.provider === "gemini" ? (
                  <button
                    type="button"
                    className="btn btn-secondary text-xs"
                    disabled={disableAiMut.isPending}
                    onClick={() => disableAiMut.mutate()}
                  >
                    Pause
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {geminiTestResult ? (
            <div
              className="notice-banner"
              style={{ borderColor: "var(--pass)", background: "var(--pass-bg)", color: "var(--pass)" }}
            >
              <strong>Gemini Connected:</strong>{" "}
              <span>
                {geminiTestResult.model_name} verified live in {geminiTestResult.latency_ms} ms.
              </span>
            </div>
          ) : null}
        </div>
      </Section>

      {/* Live Extracted Bills */}
      <Section
        title={`Live Extracted Bills (${liveRecords.length})`}
        actions={
          <div className="flex items-center gap-2">
            {canManage ? (
              <>
                <input
                  id="integrations-pdf-upload"
                  ref={fileInputRef}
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
                  disabled={uploadMut.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadMut.isPending ? "Extracting\u2026" : "Upload PDF"}
                </button>
              </>
            ) : null}
            <Link href="/intake" className="text-xs underline">
              Inbox &rarr;
            </Link>
          </div>
        }
      >
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Vendor</th>
                <th>Total</th>
                <th>Score &amp; Tax</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {liveRecords.map((rec) => {
                const selected = inspectedRecord?.id === rec.id;
                const flashed = !!stream.flashedIds[rec.id];
                const canAllowRow = canAllow && ["COLLECTED", "UPDATED", "FAILED"].includes(rec.status);
                return (
                  <tr
                    key={rec.id}
                    className={`cursor-pointer ${flashed ? "live-row-flash" : ""}`}
                    style={selected ? { background: "var(--surface-hover)" } : undefined}
                    onClick={() => setInspectedId(rec.id)}
                  >
                    <td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold">{rec.invoice_number ?? rec.external_id}</span>
                        {rec.update_count > 0 ? (
                          <span className="step-pill">v{rec.update_count + 1}</span>
                        ) : null}
                      </div>
                      <div className="mt-1">
                        <ChannelBadge channel={rec.source_channel} compact />
                      </div>
                    </td>
                    <td>{rec.vendor_name}</td>
                    <td className="tabular-nums font-medium whitespace-nowrap">
                      {rec.currency} {rec.total ?? "\u2014"}
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <QualityBadge
                          score={rec.preliminary_quality_score}
                          tier={rec.preliminary_quality_tier}
                        />
                        <Status value={rec.preliminary_gst_status} />
                      </div>
                    </td>
                    <td>
                      <Status value={rec.status} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          className="btn btn-secondary text-xs"
                          style={{ padding: "0.22rem 0.55rem", fontSize: "0.72rem" }}
                          onClick={() => setInspectedId(rec.id)}
                        >
                          View
                        </button>
                        {canAllowRow ? (
                          <button
                            className="btn btn-primary text-xs"
                            style={{ padding: "0.22rem 0.55rem", fontSize: "0.72rem" }}
                            disabled={allowMut.isPending}
                            onClick={() => allowMut.mutate(rec.id)}
                          >
                            Approve
                          </button>
                        ) : rec.main_case_id && canCase ? (
                          <Link
                            href={`/cases/${rec.main_case_id}`}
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
              {liveRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted py-6 text-center">
                    No live emails extracted yet. Send an invoice email above to see it appear automatically.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {inspectedRecord ? (
          <div className="pt-2">
            <LiveExtractionInspector
              record={inspectedRecord}
              canApprove={canAllow}
              canCase={canCase}
              approving={allowMut.isPending}
              onApprove={(id) => allowMut.mutate(id)}
            />
          </div>
        ) : null}
      </Section>

      {/* Optional Advanced Webhooks (Cleanly tucked away to keep main UI simple!) */}
      <details className="card space-y-4">
        <summary className="cursor-pointer font-display text-lg uppercase font-extrabold">
          More Integrations: Stripe, Razorpay, Zoho, Slack &amp; Custom Webhooks ({webhookSources.length} active)
        </summary>
        <div className="space-y-4 pt-3 border-t" style={{ borderColor: "var(--border-subtle)" }}>
          {canManage ? (
            <div className="grid gap-3 md:grid-cols-12 items-end text-xs">
              <label className="space-y-1 font-medium md:col-span-4">
                <span>Provider</span>
                <select
                  value={newWhType}
                  onChange={(e) => {
                    const t = e.target.value;
                    setNewWhType(t);
                    const found = ADVANCED_WEBHOOKS.find((w) => w.type === t);
                    if (found) setNewWhName(found.name);
                  }}
                >
                  {ADVANCED_WEBHOOKS.map((w) => (
                    <option key={w.type} value={w.type}>
                      {w.name} — {w.desc}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 font-medium md:col-span-5">
                <span>Webhook Name</span>
                <input value={newWhName} onChange={(e) => setNewWhName(e.target.value)} />
              </label>
              <div className="md:col-span-3">
                <button
                  type="button"
                  className="btn btn-primary text-xs w-full"
                  disabled={createWebhookMut.isPending}
                  onClick={() => createWebhookMut.mutate()}
                >
                  + Create Webhook URL
                </button>
              </div>
            </div>
          ) : null}

          {revealedSecret ? (
            <div className="field-group text-xs space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-sm">{revealedSecret.name}</strong>
                <button className="underline" onClick={() => setRevealedSecret(null)}>
                  Hide
                </button>
              </div>
              <div>
                <span className="muted">Webhook URL: </span>
                <code className="mono">{revealedSecret.webhook_url}</code>{" "}
                <button
                  className="underline ml-2"
                  onClick={() => copyText("wh-url", revealedSecret.webhook_url)}
                >
                  {copiedKey === "wh-url" ? "Copied" : "Copy"}
                </button>
              </div>
              <div>
                <span className="muted">Signing Secret: </span>
                <code className="mono" style={{ color: "var(--accent-text)" }}>
                  {revealedSecret.webhook_secret}
                </code>{" "}
                <button
                  className="underline ml-2"
                  onClick={() => copyText("wh-sec", revealedSecret.webhook_secret)}
                >
                  {copiedKey === "wh-sec" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {webhookSources.map((src) => (
              <div key={src.id} className="field-group text-xs justify-between">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-sm">{src.name}</strong>
                    <ChannelBadge channel={src.source_type} compact />
                  </div>
                  <div className="mono truncate" title={src.webhook_url}>
                    {src.webhook_url}
                  </div>
                  <div className="muted">{src.collected_count} received</div>
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    className="btn btn-secondary text-xs"
                    onClick={() => copyText(src.id, src.webhook_url)}
                  >
                    {copiedKey === src.id ? "Copied" : "Copy URL"}
                  </button>
                  {canManage ? (
                    <button
                      className="btn btn-secondary text-xs"
                      onClick={() => revealSecretMut.mutate(src)}
                    >
                      Show Secret
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}

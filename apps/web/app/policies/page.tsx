"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, FieldGroup, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const POLICY_NAMES: Record<string, string> = {
  "invoice-preflight": "Invoice Check Rules",
  "payment-preflight": "Payment & Spend Limits",
};

export default function Policies() {
  const qc = useQueryClient();
  const me = useMe();
  const caps = me.data?.capabilities;
  const canAuthor = hasCap(caps, "policy.author");
  const canPublish = hasCap(caps, "policy.publish");

  const policies = useQuery({ queryKey: ["policies"], queryFn: () => api<any[]>("/v1/policies") });
  const [selected, setSelected] = useState<any>(null);
  const [draft, setDraft] = useState("");
  const [simInput, setSimInput] = useState('{\n  "total_minor": 590000,\n  "currency": "INR"\n}');
  const [simResult, setSimResult] = useState<any>(null);

  const act = useMutation({
    mutationFn: (fn: () => Promise<any>) => fn(),
    onSuccess: (p) => {
      if (p?.id) {
        setSelected(p);
        if (p.document) setDraft(JSON.stringify(p.document, null, 2));
      }
      qc.invalidateQueries({ queryKey: ["policies"] });
    },
  });

  const simulate = useMutation({
    mutationFn: () =>
      api<any>(`/v1/policies/${selected.id}/simulate`, {
        method: "POST",
        json: { inputs: JSON.parse(simInput) },
      }),
    onSuccess: (res) => setSimResult(res),
  });

  const isOwnDraft = selected && selected.author_subject === me.data?.subject;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Rules &amp; Limits</h1>
          <p className="page-description mt-1">
            {canAuthor
              ? "Write, test, and validate your company\u2019s automatic invoice and spending rules. A separate Rule Publisher turns them live."
              : canPublish
              ? "Review tested rule drafts and turn them live for your company (two-person safety: publishers cannot write drafts)."
              : "View the active and past rule versions used to check invoices (read-only)."}
          </p>
        </div>
        <span className="stamp">
          {canAuthor ? "Rule Writer" : canPublish ? "Rule Publisher" : "View Only"}
        </span>
      </div>

      <ErrorNote error={policies.error} />

      {/* Box 1: All Rule Versions */}
      <Section
        step="Step 1"
        title="Rule Versions"
        subtitle="Click any rule set below to inspect or edit it."
      >
        <div className="table-wrap">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Rule Set</th>
                <th>Version</th>
                <th>Status</th>
                <th>Written By</th>
                <th>Published By</th>
              </tr>
            </thead>
            <tbody>
              {(policies.data ?? []).map((p) => (
                <tr key={p.id}>
                  <td>
                    <button
                      className={`btn text-xs ${selected?.id === p.id ? "btn-primary" : "btn-secondary"}`}
                      onClick={() => {
                        setSelected(p);
                        setDraft(JSON.stringify(p.document, null, 2));
                        setSimResult(null);
                      }}
                    >
                      {POLICY_NAMES[p.policy_code] ?? p.policy_code}
                    </button>
                  </td>
                  <td className="tabular-nums">v{p.version}</td>
                  <td>
                    <Status value={p.lifecycle} />
                  </td>
                  <td className="text-secondary">{p.author_subject}</td>
                  <td className="text-secondary">{p.publisher_subject ?? "\u2014"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Box 2: Selected Rule Summary & Editor */}
      {selected ? (
        <Section
          step="Step 2"
          title={`${POLICY_NAMES[selected.policy_code] ?? selected.policy_code} (v${selected.version})`}
          subtitle={
            canAuthor
              ? "Review the quick summary, edit the settings below to save a new draft, then validate it."
              : canPublish
              ? "Review the tested rule summary and settings below, then publish if approved."
              : "Read-only view of this rule version."
          }
          actions={<Status value={selected.lifecycle} />}
        >
          {/* Plain-English Summary of what is inside the JSON */}
          <FieldGroup title="Quick Summary">
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div>
                <div className="muted">Rules included</div>
                <div className="text-base font-bold tabular-nums">{selected.document?.rules?.length ?? 0}</div>
              </div>
              <div>
                <div className="muted">Built-in test cases</div>
                <div className="text-base font-bold tabular-nums">{selected.document?.scenarios?.length ?? 0}</div>
              </div>
              <div>
                <div className="muted">Spend limits set</div>
                <div className="text-base font-bold tabular-nums">{selected.document?.spend_limits?.length ?? 0}</div>
              </div>
            </div>
            {(selected.document?.rules ?? []).length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {selected.document.rules.map((r: any, idx: number) => (
                  <span
                    key={idx}
                    className="rounded border px-2 py-0.5 text-xs"
                    style={{ borderColor: "var(--border)", background: "var(--surface)" }}
                  >
                    {r.code.replaceAll(".", " · ").replaceAll("_", " ")} ({r.on_fail})
                  </span>
                ))}
              </div>
            ) : null}
          </FieldGroup>

          {selected.validation_errors?.length ? (
            <ErrorNote error={{ message: selected.validation_errors.join("; ") }} />
          ) : null}

          <label className="block text-xs font-medium space-y-1">
            <span>Rule Settings (JSON) {canAuthor ? "— edit to create a new draft" : "— view only"}</span>
            <textarea
              className="mono"
              rows={16}
              value={draft}
              readOnly={!canAuthor}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {canAuthor ? (
              <button
                className="btn btn-secondary text-xs"
                disabled={act.isPending}
                onClick={() => act.mutate(() => api("/v1/policies", { method: "POST", json: { document: JSON.parse(draft) } }))}
              >
                Save New Draft
              </button>
            ) : null}
            {canAuthor && selected.lifecycle === "DRAFT" ? (
              <button
                className="btn btn-primary text-xs"
                disabled={act.isPending}
                onClick={() => act.mutate(() => api(`/v1/policies/${selected.id}/validate`, { method: "POST" }))}
              >
                Test &amp; Validate Draft
              </button>
            ) : null}
            {canPublish && selected.lifecycle === "VALIDATED" ? (
              <button
                className="btn btn-primary text-xs"
                disabled={act.isPending || isOwnDraft}
                title={isOwnDraft ? "Two-person safety: you cannot publish a draft you wrote yourself" : undefined}
                onClick={() => {
                  const reason = window.prompt("Short reason for turning this rule live (saved in log)", "Approved new rule version");
                  if (reason) act.mutate(() => api(`/v1/policies/${selected.id}/publish`, { method: "POST", json: { reason } }));
                }}
              >
                {isOwnDraft ? "Needs Another Publisher (2-Person Rule)" : "Publish Rule Live"}
              </button>
            ) : null}
          </div>
          <ErrorNote error={act.error} />
        </Section>
      ) : null}

      {/* Box 3: Dry-Run Tester (Rule Writer only) */}
      {selected && canAuthor ? (
        <Section
          step="Step 3"
          title="Test This Rule (Dry Run)"
          subtitle="Try sample numbers against this rule version without saving or affecting live invoices."
        >
          <label className="block text-xs font-medium space-y-1">
            <span>Sample Input Data (JSON)</span>
            <textarea
              className="mono"
              rows={5}
              value={simInput}
              onChange={(e) => setSimInput(e.target.value)}
            />
          </label>
          <button className="btn btn-secondary text-xs" disabled={simulate.isPending} onClick={() => simulate.mutate()}>
            {simulate.isPending ? "Running Test\u2026" : "Run Dry Test"}
          </button>
          <ErrorNote error={simulate.error} />
          {simResult ? (
            <div className="field-group text-xs">
              <div className="flex items-center gap-2">
                <strong>Test Result:</strong> <Status value={simResult.outcome} />
              </div>
              <ul className="space-y-1">
                {(simResult.findings ?? []).map((f: any, idx: number) => (
                  <li key={idx}>
                    <Status value={f.effect ?? f.result} /> <strong>{f.rule_code}:</strong> {f.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ErrorNote, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function QualityAndGstPage() {
  const [activeTier, setActiveTier] = useState<string>("ALL");
  const query = useQuery({
    queryKey: ["quality-segregation"],
    queryFn: () => api<any>("/v1/invoices/quality-segregation"),
    refetchInterval: 6000,
  });

  const data = query.data;
  const tiers: any[] = data?.tiers ?? [];
  const visibleTiers = activeTier === "ALL" ? tiers : tiers.filter((t) => t.tier === activeTier);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">Invoice Quality &amp; GST Verification</h1>
        <p className="page-description mt-1">
          Deterministic 0&ndash;100 quality scoring, missing-context diagnostics, tier segregation (A&ndash;D), and Indian GST / taxation verification.
        </p>
      </div>

      <ErrorNote error={query.error} />
      {query.isLoading ? <Loading /> : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiers.map((t) => (
              <button
                key={t.tier}
                type="button"
                onClick={() => setActiveTier(activeTier === t.tier ? "ALL" : t.tier)}
                className="stat-card text-left"
                style={{
                  borderColor: activeTier === t.tier ? "var(--accent)" : undefined,
                  cursor: "pointer",
                }}
              >
                <div className="flex items-center justify-between">
                  <Status value={t.tier} />
                  <span className="mono text-xs muted">avg {t.average_score}/100</span>
                </div>
                <div className="stat-card-value mt-2">{t.count}</div>
                <div className="text-xs muted mt-1">
                  GST Verified: {t.gst_verified_count} &middot; GST Failed: {t.gst_failed_count}
                </div>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Most common missing details across invoices">
              {(data.top_missing_fields ?? []).length === 0 ? (
                <p className="text-sm" style={{ color: "var(--pass)" }}>
                  No missing details detected across your invoices.
                </p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.top_missing_fields.map((m: any) => (
                    <li key={m.field} className="flex items-center justify-between border-b pb-1" style={{ borderColor: "var(--border-subtle)" }}>
                      <span className="mono text-xs">{m.field}</span>
                      <span className="tabular-nums font-semibold">{m.count} invoice(s)</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="GST &amp; taxation discrepancies detected">
              {(data.top_gst_issues ?? []).length === 0 ? (
                <p className="text-sm" style={{ color: "var(--pass)" }}>
                  Zero GST or tax discrepancies detected.
                </p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.top_gst_issues.map((g: any, i: number) => (
                    <li key={i} className="flex items-start justify-between gap-2 border-b pb-1" style={{ borderColor: "var(--border-subtle)" }}>
                      <span className="text-xs" style={{ color: "var(--block)" }}>{g.issue}</span>
                      <span className="mono text-xs shrink-0">&times;{g.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="space-y-4">
            {visibleTiers.map((t) => (
              <Section
                key={t.tier}
                title={`Segregated Bucket: ${t.tier} (${t.count} invoices · avg ${t.average_score}/100)`}
                actions={
                  activeTier !== "ALL" ? (
                    <button className="btn btn-secondary text-xs" onClick={() => setActiveTier("ALL")}>
                      Show all tiers
                    </button>
                  ) : null
                }
              >
                {t.invoices.length === 0 ? (
                  <p className="muted text-sm">No invoices currently segregated into {t.tier}.</p>
                ) : (
                  <div className="space-y-3">
                    {t.invoices.map((inv: any) => (
                      <div
                        key={inv.invoice_id ?? inv.intake_id}
                        className="rounded border p-4 space-y-3"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {inv.case_id ? (
                              <Link href={`/cases/${inv.case_id}`} className="font-semibold text-base">
                                {inv.invoice_number}
                              </Link>
                            ) : (
                              <Link href="/intake" className="font-semibold text-base">
                                {inv.invoice_number}
                              </Link>
                            )}
                            <span className="text-sm text-secondary">{inv.vendor_name}</span>
                            <Money value={inv.amount} />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <QualityBadge score={inv.quality_score} tier={inv.quality_tier} />
                            <Status value={inv.gst_status} />
                            <Status value={inv.stage} />
                          </div>
                        </div>

                        <div className="grid gap-4 lg:grid-cols-3 text-xs">
                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider muted">
                              Score Dimensions (Specificity: {inv.specificity_level})
                            </div>
                            {(inv.quality_report?.dimensions ?? []).map((d: any) => (
                              <div key={d.key} className="space-y-0.5">
                                <div className="flex justify-between">
                                  <span>{d.label}</span>
                                  <span className="mono">{d.earned}/{d.max}</span>
                                </div>
                                <div className="h-1.5 w-full rounded" style={{ background: "var(--border)" }}>
                                  <div
                                    className="h-1.5 rounded"
                                    style={{
                                      width: `${d.pct}%`,
                                      background: d.pct >= 80 ? "var(--pass)" : d.pct >= 50 ? "var(--review)" : "var(--block)",
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider muted">
                              What&rsquo;s Missing ({inv.missing_count})
                            </div>
                            {(inv.missing_details ?? []).length === 0 ? (
                              <p style={{ color: "var(--pass)" }}>Nothing missing — rich specificity &amp; full context.</p>
                            ) : (
                              <ul className="space-y-1">
                                {inv.missing_details.map((m: any, idx: number) => (
                                  <li key={idx}>
                                    <span className="mono font-semibold">{m.field}</span>{" "}
                                    <span className="muted">(-{m.points_lost} pts, {m.severity})</span>: {m.message}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="font-semibold uppercase tracking-wider muted">
                              GST &amp; Tax Checks ({inv.gst_report?.supplier_gstin ?? "No GSTIN"})
                            </div>
                            <ul className="space-y-1">
                              {(inv.gst_report?.checks ?? []).map((c: any, idx: number) => (
                                <li key={idx}>
                                  <Status value={c.status} /> <strong>{c.label}:</strong> {c.detail}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

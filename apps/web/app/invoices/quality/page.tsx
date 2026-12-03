"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { hasCap } from "@/lib/access";
import { useMe } from "@/components/Shell";
import { ErrorNote, Loading, Money, QualityBadge, Section, Status } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
const GRADE_TITLES: Record<string, string> = {
  EXCELLENT: "Grade A · Ready to Pay",
  GOOD: "Grade B · Good",
  FAIR: "Grade C · Missing Some Info",
  POOR: "Grade D · Needs Fixing",
};

export default function QualityAndGstPage() {
  const me = useMe();
  const canCase = hasCap(me.data?.capabilities, "case.read");
  const canIntake = hasCap(me.data?.capabilities, "intake.read");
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
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Quality &amp; Tax</h1>
        <p className="page-description mt-1">
          Every invoice is scored 0–100 and sorted into Grade A through D, showing missing info and GST math checks in plain English.
        </p>
      </div>

      <ErrorNote error={query.error} />
      {query.isLoading ? <Loading /> : null}

      {data ? (
        <>
          {/* Grade Filter Cards */}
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
                <div className="flex items-center justify-between gap-2">
                  <Status value={t.tier} />
                  <span className="text-xs muted">avg {t.average_score}/100</span>
                </div>
                <div className="stat-card-value mt-2">{t.count}</div>
                <div className="text-xs muted mt-1">
                  Tax OK: {t.gst_verified_count} &middot; Tax Failed: {t.gst_failed_count}
                </div>
              </button>
            ))}
          </div>

          {/* Top Issues Summary */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Section
              title="Most Common Missing Info"
              subtitle="Fields that sellers most often leave out."
            >
              {(data.top_missing_fields ?? []).length === 0 ? (
                <p className="text-sm" style={{ color: "var(--pass)" }}>
                  No missing details found across your invoices.
                </p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.top_missing_fields.map((m: any) => (
                    <li
                      key={m.field}
                      className="flex items-center justify-between border-b pb-1"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span className="capitalize">{m.field.replaceAll("_", " ")}</span>
                      <span className="tabular-nums font-semibold">{m.count} invoice(s)</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section
              title="Tax Problems Found"
              subtitle="GST number errors or wrong tax splits caught automatically."
            >
              {(data.top_gst_issues ?? []).length === 0 ? (
                <p className="text-sm" style={{ color: "var(--pass)" }}>
                  Zero tax problems found.
                </p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {data.top_gst_issues.map((g: any, i: number) => (
                    <li
                      key={i}
                      className="flex items-start justify-between gap-2 border-b pb-1"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span className="text-xs" style={{ color: "var(--block)" }}>{g.issue}</span>
                      <span className="mono text-xs shrink-0">&times;{g.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          {/* Grouped Invoices */}
          <div className="space-y-4">
            {visibleTiers.map((t) => (
              <Section
                key={t.tier}
                title={`${GRADE_TITLES[t.tier] ?? t.tier} (${t.count})`}
                subtitle={`Average score: ${t.average_score}/100`}
                actions={
                  activeTier !== "ALL" ? (
                    <button className="btn btn-secondary text-xs" onClick={() => setActiveTier("ALL")}>
                      Show all grades
                    </button>
                  ) : null
                }
              >
                {t.invoices.length === 0 ? (
                  <p className="muted text-sm">No invoices in this group.</p>
                ) : (
                  <div className="space-y-3">
                    {t.invoices.map((inv: any) => (
                      <div key={inv.invoice_id ?? inv.intake_id} className="field-group">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {inv.case_id && canCase ? (
                              <Link href={`/cases/${inv.case_id}`} className="font-semibold text-base">
                                {inv.invoice_number}
                              </Link>
                            ) : !inv.case_id && canIntake ? (
                              <Link href="/intake" className="font-semibold text-base">
                                {inv.invoice_number}
                              </Link>
                            ) : (
                              <span className="font-semibold text-base">{inv.invoice_number}</span>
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

                        <div className="grid gap-4 lg:grid-cols-3 text-xs pt-1">
                          <div className="space-y-1.5">
                            <div className="font-semibold muted">Score Breakdown</div>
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
                            <div className="font-semibold muted">Missing Info ({inv.missing_count})</div>
                            {(inv.missing_details ?? []).length === 0 ? (
                              <p style={{ color: "var(--pass)" }}>Complete — nothing is missing.</p>
                            ) : (
                              <ul className="space-y-1">
                                {inv.missing_details.map((m: any, idx: number) => (
                                  <li key={idx}>
                                    <strong className="capitalize">{m.field.replaceAll("_", " ")}</strong>{" "}
                                    <span className="muted">(-{m.points_lost} pts)</span>: {m.message}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="font-semibold muted">
                              Tax Checks ({inv.gst_report?.supplier_gstin ?? "No GST #"})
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
